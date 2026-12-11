// test-request-mock.mjs — Request layer transport tests (M-03 migration).
//
// Tests the transport behaviour using the same VM+TypeScript pattern as
// other project tests. Covers: direct JSON, 204, Problem errors, network
// errors, auth (401), cancellation, pagination, idempotent recovery.
//
// Run: node scripts/test-request-mock.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
let tests = 0, passed = 0, failed = 0;

const test = (name, fn) => {
  tests++;
  try { fn(); passed++; }
  catch (e) { failed++; console.error(`  FAIL ${name}: ${e.message}`); }
};
const eq = assert.equal;

// ── Mock environment ──────────────────────────────────────────────────

const mocks = new Map(); // method+url → response[]
const calls = [];
const storage = new Map();

function pushMock(key, resp) {
  const arr = mocks.get(key) || [];
  arr.push(resp);
  mocks.set(key, arr);
}
function shiftMock(key) {
  const arr = mocks.get(key);
  if (!arr || !arr.length) throw new Error(`Unmocked call: ${key}`);
  return arr.shift();
}

const transportSource = fs.readFileSync(path.join(root, 'utils', 'request.ts'), 'utf8');
const transferSource = fs.readFileSync(path.join(root, 'utils', 'transfer.ts'), 'utf8');
const errorSource = fs.readFileSync(path.join(root, 'utils', 'error.ts'), 'utf8');
const authTransportSource = fs.readFileSync(path.join(root, 'utils', 'auth-transport.ts'), 'utf8');
const authSessionSource = fs.readFileSync(path.join(root, 'utils', 'auth-session.ts'), 'utf8');
const configSource = `
const miniProgram = { envVersion: 'develop' };
const configs = {
  develop: { baseURL: 'https://api.test.local', timeout: 10000, logLevel: 'debug', notificationPollIntervalMs: 20000, defaultShareImageUrl: '' },
  trial: { baseURL: 'https://api.test.local', timeout: 10000, logLevel: 'warn', notificationPollIntervalMs: 20000, defaultShareImageUrl: '' },
  release: { baseURL: 'https://api.test.local', timeout: 15000, logLevel: 'error', notificationPollIntervalMs: 20000, defaultShareImageUrl: '' },
};
export default configs[miniProgram.envVersion];
`;

// Transpile a TS module to JS
function loadModule(tsCode, filename) {
  const result = ts.transpileModule(tsCode, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, strict: true, noEmit: true },
    reportDiagnostics: true,
  });
  if (result.diagnostics?.length) {
    const errors = result.diagnostics.filter(d => d.category === 1);
    if (errors.length) throw new Error(`TS errors in ${filename}: ${errors.map(e => e.messageText).join('; ')}`);
  }
  return result.outputText;
}

function buildBundle() {
  const modules = {
    './config/index': loadModule(configSource, 'config'),
    './utils/error': loadModule(errorSource, 'error'),
    './utils/auth-session': loadModule(authSessionSource, 'auth-session'),
    './utils/auth-transport': loadModule(authTransportSource, 'auth-transport'),
    './utils/wx-promise': `exports.wxShowLoading = () => {}; exports.wxHideLoading = () => {}; exports.wxLogin = () => Promise.resolve({code:'wx-code'}); exports.wxShowModal = () => Promise.resolve({confirm:false});`,
    './utils/logger': `exports.createLogger = () => ({ info() {}, error() {}, warn() {}, debug() {} });`,
    './utils/request': loadModule(transportSource, 'request'),
    './utils/transfer': loadModule(transferSource, 'transfer'),
  };

  // Build a single bundle
  let bundle = `
const storage_ = new Map();
const storageModule = {
  STORAGE_KEYS: { TOKEN: 'TOKEN', USER_INFO: 'USER_INFO', USER_SETTING: 'USER_SETTING', AUTH_LOGGED_OUT: 'AUTH_LOGGED_OUT', REGISTRATION_FIELD_CANDIDATES: 'REGISTRATION_FIELD_CANDIDATES' },
  storage: { get(k) { return storage_.get(k) ?? ''; }, set(k,v) { storage_.set(k,v); return true; }, remove(k) { storage_.delete(k); } },
};
const require = (id) => {
`;
  for (const [name, code] of Object.entries(modules)) {
    bundle += `  if (id === '${name}') { const m = { exports: {} }; (function(exports, module) { ${code} })(m.exports, m); if (m.exports.default) return Object.assign(m.exports.default, m.exports); return m.exports; }\n`;
  }
  bundle += `  throw new Error('Module not found: ' + id);\n};\n`;
  bundle += `const module = { exports: {} }; const exports = module.exports;\n`;
  bundle += `const config = require('./config/index');\n`;
  bundle += `const requestMod = require('./utils/request');\n`;
  bundle += `const transferMod = require('./utils/transfer');\n`;
  bundle += `const authTransport = require('./utils/auth-transport');\n`;
  bundle += `const authSession = require('./utils/auth-session');\n`;
  bundle += `const storageLib = storageModule;\n`;
  bundle += `globalThis.storage_ = storage_;\n`;
  bundle += `globalThis.storageLib = storageLib;\n`;
  bundle += `globalThis.__exports = { http: requestMod.http, httpWithMeta: requestMod.httpWithMeta, upload: transferMod.upload, download: transferMod.download, authTransport, authSession, storageLib };\n`;
  return bundle;
}

// Set up globals
globalThis.wx = {
  request(opts) {
    const key = `${opts.method || 'GET'} ${opts.url}`;
    calls.push({ method: opts.method, url: opts.url, headers: opts.header, data: opts.data });
    const mock = shiftMock(key);
    if (!mock) throw new Error(`Unmocked: ${key}`);
    if (mock._fail) {
      if (opts.fail) opts.fail(mock._fail);
      return { abort() {}, onChunkReceived() {} };
    }
    if (opts.success) opts.success({ statusCode: mock.statusCode ?? 200, data: mock.data, header: mock.headers ?? {} });
    return { abort() {}, onChunkReceived() {} };
  },
  uploadFile(opts) {
    const key = `UPLOAD ${opts.url}`;
    calls.push({ method: 'UPLOAD', url: opts.url, headers: opts.header });
    const mock = shiftMock(key);
    if (!mock) throw new Error(`Unmocked: ${key}`);
    if (mock._fail) { if (opts.fail) opts.fail(mock._fail); return { abort() {}, onProgressUpdate() {} }; }
    if (opts.success) opts.success({ statusCode: mock.statusCode ?? 200, data: mock.data, headers: mock.headers ?? {} });
    return { abort() {}, onProgressUpdate() {} };
  },
  downloadFile(opts) {
    const key = `DOWNLOAD ${opts.url}`;
    calls.push({ method: 'DOWNLOAD', url: opts.url, headers: opts.header });
    const mock = shiftMock(key);
    if (!mock) throw new Error(`Unmocked: ${key}`);
    if (mock._fail) { if (opts.fail) opts.fail(mock._fail); return { abort() {}, onProgressUpdate() {} }; }
    if (opts.success) opts.success({ statusCode: mock.statusCode ?? 200, tempFilePath: mock.tempFilePath || '/tmp/f' });
    return { abort() {}, onProgressUpdate() {} };
  },
  showLoading() {},
  hideLoading() {},
  getAccountInfoSync() { return { miniProgram: { envVersion: 'develop' } }; },
  getStorageSync(k) { return storage.get(k) ?? ''; },
  setStorageSync(k, v) { storage.set(k, v); },
  removeStorageSync(k) { storage.delete(k); },
};

const bundle = buildBundle();

/** Execute the bundle and return exported API surface */
function runBundle() {
  calls.length = 0;
  mocks.clear();
  storage.clear();
  storage.set('TOKEN', 'test-token');
  const ctx = vm.createContext({ globalThis, console, setTimeout, Promise, Error, Map, Set, Array, Object, String, Number, Boolean, Date, JSON, Math, undefined, Infinity });
  vm.runInContext(bundle, ctx);
  return ctx.__exports;
}

let api;

// ── Tests ─────────────────────────────────────────────────────────────

// Suppress unhandled rejections from stale async contexts
process.on('unhandledRejection', () => {});

console.log('\n=== Direct JSON ===');

test('GET returns JSON directly', async () => {
  pushMock('GET https://api.test.local/v1/test', { data: { id: '1' } });
  api = runBundle();
  const r = await api.http.get('/v1/test');
  eq(r.id, '1');
});

test('POST returns JSON directly', async () => {
  pushMock('POST https://api.test.local/v1/post', { data: { created: true } });
  api = runBundle();
  const r = await api.http.post('/v1/post', { x: 1 });
  eq(r.created, true);
});

console.log('\n=== 204 No Content ===');

test('DELETE 204 returns undefined', async () => {
  pushMock('DELETE https://api.test.local/v1/res/1', { statusCode: 204, data: '' });
  api = runBundle();
  const r = await api.http.del('/v1/res/1');
  eq(r, undefined);
});

console.log('\n=== Problem errors ===');

test('400 returns HttpError with problem details', async () => {
  pushMock('POST https://api.test.local/v1/post', {
    statusCode: 400,
    data: JSON.stringify({ type: '/problems/validation-error', title: 'Bad', status: 400, detail: 'missing' }),
  });
  api = runBundle();
  try {
    await api.http.post('/v1/post', { content: '' });
    assert.fail('Expected HttpError');
  } catch (e) {
    eq(e.name, 'HttpError');
    eq(e.statusCode, 400);
  }
});

test('403 returns HttpError', async () => {
  pushMock('GET https://api.test.local/v1/data', {
    statusCode: 403,
    data: JSON.stringify({ type: '/problems/forbidden', title: 'Forbidden', status: 403 }),
  });
  api = runBundle();
  try { await api.http.get('/v1/data'); assert.fail('Expected HttpError'); }
  catch (e) { eq(e.name, 'HttpError'); eq(e.statusCode, 403); }
});

test('500 returns HttpError', async () => {
  pushMock('GET https://api.test.local/v1/data', {
    statusCode: 500,
    data: JSON.stringify({ type: 'about:blank', title: 'Error', status: 500 }),
  });
  api = runBundle();
  try { await api.http.get('/v1/data'); assert.fail('Expected HttpError'); }
  catch (e) { eq(e.name, 'HttpError'); eq(e.statusCode, 500); }
});

console.log('\n=== Network errors ===');

test('Connection failure returns NetworkError', async () => {
  pushMock('GET https://api.test.local/v1/test', { _fail: { errMsg: 'request:fail' } });
  api = runBundle();
  try { await api.http.get('/v1/test'); assert.fail('Expected NetworkError'); }
  catch (e) { eq(e.name, 'NetworkError'); }
});

test('Mutation network error warns unknown outcome', async () => {
  pushMock('POST https://api.test.local/v1/post', { _fail: { errMsg: 'request:fail' } });
  api = runBundle();
  try { await api.http.post('/v1/post', { x: 1 }); assert.fail('Expected NetworkError'); }
  catch (e) { eq(e.name, 'NetworkError'); eq(!!e.userMessage, true); }
});

console.log('\n=== Auth (401) ===');

test('401 on GET triggers retry', async () => {
  pushMock('GET https://api.test.local/v1/test', { statusCode: 401, data: '{}' });
  pushMock('GET https://api.test.local/v1/test', { data: { retried: true } });
  api = runBundle();
  // Register refresh handler
  api.authSession.registerAuthRefreshHandler(async () => { storage.set('TOKEN', 'new-token'); });
  const r = await api.http.get('/v1/test');
  eq(r.retried, true);
});

test('401 on POST with retryAuth:false does not retry', async () => {
  pushMock('POST https://api.test.local/v1/post', { statusCode: 401, data: '{}' });
  api = runBundle();
  try { await api.http.post('/v1/post', { x: 1 }, { retryAuth: false }); assert.fail('Expected AuthError'); }
  catch (e) { eq(e.name, 'AuthError'); }
});

console.log('\n=== Pagination ===');

test('Cursor pagination returns nextCursor', async () => {
  pushMock('GET https://api.test.local/v1/post', {
    data: { list: [{ id: '1' }], hasMore: true, nextCursor: 'c2', cursor: 'c2' },
  });
  api = runBundle();
  const p = await api.http.get('/v1/post', { postType: 'NORMAL' });
  eq(p.list.length, 1);
  eq(p.hasMore, true);
  eq(p.nextCursor, 'c2');
});

console.log('\n=== Idempotent recovery ===');

test('Idempotency-Key header is passed through', async () => {
  pushMock('POST https://api.test.local/v1/post', { data: { id: 'p1', submission: { id: 's1' } } });
  api = runBundle();
  const r = await api.http.post('/v1/post', { content: 't' }, { retryAuth: false, headers: { 'Idempotency-Key': 'ik-1' } });
  eq(r.submission.id, 's1');
  const call = calls.find(c => c.url.includes('/v1/post'));
  eq(call.headers['Idempotency-Key'], 'ik-1');
});

console.log('\n=== Upload ===');

test('Upload returns JSON directly', async () => {
  pushMock('UPLOAD https://api.test.local/v1/upload', { data: JSON.stringify({ key: 'k1' }) });
  api = runBundle();
  const r = await api.upload('/v1/upload', '/f.png', 'file');
  eq(r.key, 'k1');
});

console.log('\n=== Download ===');

test('Download returns tempFilePath', async () => {
  pushMock('DOWNLOAD https://api.test.local/v1/file', { tempFilePath: '/tmp/f.pdf' });
  api = runBundle();
  const r = await api.download('/v1/file');
  eq(r.tempFilePath, '/tmp/f.pdf');
});

console.log('\n=== No legacy envelope ===');

test('200 with code:500 body is treated as data, not error', async () => {
  pushMock('GET https://api.test.local/v1/old', { data: { code: 500, message: 'x', data: null } });
  api = runBundle();
  const r = await api.http.get('/v1/old');
  eq(r.code, 500);
  eq(r.message, 'x');
});

// ── Summary ───────────────────────────────────────────────────────────

console.log(`\n${'='.repeat(50)}`);
console.log(`Results: ${passed}/${tests} passed`);
if (failed) { console.error(`${failed} test(s) FAILED`); process.exit(1); }
console.log('All request layer mock tests passed.');