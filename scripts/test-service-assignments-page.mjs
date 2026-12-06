import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const requests = [], navigations = [], listeners = new Set(), attendanceOperations = [];
const clone = v => JSON.parse(JSON.stringify(v));
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const request = (kind, args) => new Promise((resolve, reject) => requests.push({ kind, args, resolve, reject }));
const take = kind => { const index = requests.findIndex(r => r.kind === kind); assert.ok(index >= 0, 'Missing ' + kind); return requests.splice(index, 1)[0]; };
const iso = offsetMs => new Date(Date.now() + offsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
const item = { itemId: 'item-1', organizationId: 'org-1', category: 'VOLUNTEERING', title: '社区志愿服务', status: 'ACTIVE', createdAt: '2026-12-01T01:00:00Z' };
const session = { sessionId: 'session-1', itemId: 'item-1', title: '第一场', occurrence: { kind: 'DATE', date: '2026-11-20' }, attendanceRule: { mode: 'CHECK_IN_OUT', startsAt: iso(-3600000), endsAt: iso(3600000) }, status: 'ACTIVE' };
const participation = { personId: 'person-1', displayName: '申请人', sessionId: 'session-1', source: 'PERSON_SELECTION', state: 'ASSIGNED', version: 'p1' };
const assignment = { item, session, participation };
const api = {
  listMyServiceAssignments: q => request('list', q),
  getMyServiceAssignment: id => request('assignment', id),
  pointId: id => { if (typeof id !== 'string' || !id.length) throw new Error('Bad id'); return id; },
  pointsErrorMessage: e => e.message,
};
const errors = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'utils/error.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: errors });
const mocks = {
  '../../../utils/error': errors,
  '../../../services/person-binding': { watchPersonBinding: fn => { listeners.add(fn); return () => listeners.delete(fn); } },
  '../../services/points': api,
  '../../services/points-operation': { serviceAttendanceOperation: (id, event) => {
    const op = { id, event, state: 'READY', async submit() { this.state = 'SUBMITTING'; try { const result = await request(event, { id }); this.state = 'CONFIRMED'; return result; } catch (e) { this.state = 'UNKNOWN'; throw e; } } };
    attendanceOperations.push(op); return op;
  } },
};
const state = {}; vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'subpkg_user/services/points-state.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: state });
mocks['../../services/points-state'] = state;
const wx = { navigateTo: o => navigations.push(o), stopPullDownRefresh() {} };
function load(relative) { let definition; const source = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: false } }).outputText;
  vm.runInNewContext(source, { exports: {}, wx, Error, require: name => name === '../../../utils/definePage' ? { default: d => { definition = d; } } : mocks[name] }); return definition; }
function page(definition, query = {}) { const p = { ...definition, data: clone(definition.data), _cursor: null, setData(patch) { Object.assign(this.data, patch); } }; p.onLoad(query); p.onShow(); return p; }

// List: cursor pagination and guarded navigation.
const listDefinition = load('subpkg_user/pages/service-assignments/index.ts');
const list = page(listDefinition);
let r = take('list'); assert.deepEqual(clone(r.args), { limit: 20 });
r.resolve({ items: [assignment], nextCursor: 'c1' }); await flush();
assert.equal(list.data.rows[0].stateLabel, '已安排'); assert.equal(list.data.rows[0].ruleLabel, '签到签退'); assert.equal(list.data.hasMore, true);
list.open({ currentTarget: { dataset: { id: 'session-1' } } }); assert.match(navigations.pop().url, /service-assignment\/index\?sessionId=session-1$/);
list.open({ currentTarget: { dataset: { id: 'injected' } } }); assert.equal(navigations.length, 0);
let pending = list.more(); r = take('list'); assert.equal(r.args.cursor, 'c1'); r.reject(new Error('network')); await pending;
assert.equal(list.data.rows.length, 1); assert.equal(list.data.moreError, 'network');
pending = list.more(); r = take('list'); r.resolve({ items: [], nextCursor: null }); await pending; assert.equal(list.data.hasMore, false);
for (const fn of listeners) fn(); assert.equal(list.data.rows.length, 0); r = take('list'); r.resolve({ items: [], nextCursor: null }); await flush();
list.onUnload(); assert.equal(listeners.size, 0);

// Detail: presentation window gating, server-time facts, UNKNOWN recovery and cancelled sessions.
const detailDefinition = load('subpkg_user/pages/service-assignment/index.ts');
const invalid = page(detailDefinition); assert.match(invalid.data.error, /标识无效/); assert.equal(requests.length, 0); invalid.onUnload();
const detail = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); assert.equal(r.args, 'session-1'); r.resolve(assignment); await flush();
assert.equal(detail.data.canCheckIn, true); assert.equal(detail.data.canCheckOut, false); assert.equal(detail.data.cancelled, false);
pending = detail.checkIn(); const duplicate = detail.checkIn(); await flush();
r = take('check-in'); assert.equal(attendanceOperations.length, 1);
const checkedIn = { ...assignment, participation: { ...participation, checkInAt: iso(-1800000), version: 'p2' } };
r.reject(new Error('timeout')); await Promise.all([pending, duplicate]);
assert.equal(detail.data.unknownIn, true); assert.equal(detail.data.busyIn, false);
// The same handle is reused; a refresh that finds the recorded event confirms from facts.
pending = detail.refresh(); r = take('assignment'); r.resolve(checkedIn); await pending;
assert.equal(detail.data.unknownIn, false); assert.equal(detail.data.canCheckOut, true); assert.equal(detail.data.canCheckIn, false);
assert.equal(attendanceOperations.length, 1);
pending = detail.checkOut(); await flush(); r = take('check-out'); assert.equal(attendanceOperations.length, 2);
const checkedOut = { ...assignment, participation: { ...participation, checkInAt: iso(-1800000), checkOutAt: iso(-600000), candidateMinutes: 20, version: 'p3' } };
r.resolve(checkedOut); await pending;
assert.equal(detail.data.detail.candidateText, '20 分钟'); assert.equal(detail.data.canCheckOut, false);
assert.match(detail.data.feedback, /服务端时间/);
detail.onUnload();
// An UNKNOWN check-out keeps its handle and locks the reason-free retry to the same operation.
const unknownOut = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); r.resolve(checkedIn); await flush();
pending = unknownOut.checkOut(); await flush(); r = take('check-out'); r.reject(new Error('timeout')); await pending;
assert.equal(unknownOut.data.unknownOut, true);
const beforeRetry = attendanceOperations.length;
pending = unknownOut.checkOut(); await flush(); r = take('check-out'); assert.equal(attendanceOperations.length, beforeRetry);
r.resolve(checkedOut); await pending; assert.equal(unknownOut.data.unknownOut, false);
unknownOut.onUnload();
// Before the window: no check-in, explicit hint; after the window: missing events become exceptions.
const early = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); r.resolve({ ...assignment, session: { ...session, attendanceRule: { mode: 'CHECK_IN_OUT', startsAt: iso(3600000), endsAt: iso(7200000) } } }); await flush();
assert.equal(early.data.canCheckIn, false); assert.match(early.data.windowHint, /尚未开始/);
early.onUnload();
const late = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); r.resolve({ ...assignment, session: { ...session, attendanceRule: { mode: 'CHECK_IN_OUT', startsAt: iso(-7200000), endsAt: iso(-3600000) } }, participation: { ...participation, attendanceIssue: 'MISSING_CHECK_IN' } }); await flush();
assert.equal(late.data.canCheckIn, false); assert.match(late.data.windowHint, /已结束/);
assert.equal(late.data.detail.issueLabel, '缺少签到');
late.onUnload();
// Cancelled item/session stop new attendance; FIXED sessions never offer check-in.
const cancelled = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); r.resolve({ ...assignment, session: { ...session, status: 'CANCELLED' } }); await flush();
assert.equal(cancelled.data.cancelled, true); assert.equal(cancelled.data.canCheckIn, false);
cancelled.onUnload();
const fixed = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); r.resolve({ ...assignment, session: { ...session, attendanceRule: { mode: 'FIXED', minutes: 120 } }, participation: { ...participation, state: 'EFFECTIVE', recordId: 'record-1' } }); await flush();
assert.equal(fixed.data.canCheckIn, false); assert.match(fixed.data.recordUrl, /recordId=record-1$/);
fixed.onUnload();
// Binding change discards handles and late results.
const changed = page(detailDefinition, { sessionId: 'session-1' });
r = take('assignment'); r.resolve(assignment); await flush();
pending = changed.checkIn(); await flush(); const oldCheckIn = take('check-in');
for (const fn of listeners) fn(); r = take('assignment'); r.resolve(assignment); await flush();
oldCheckIn.resolve(checkedIn); await pending;
// The late result of the discarded intent never overwrites the refreshed facts.
assert.equal(changed.data.detail.participation.checkInAt, undefined); assert.equal(changed.data.unknownIn, false);
changed.onUnload();
assert.equal(requests.length, 0);
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'))), routes = app.subPackages.find(p => p.root === 'subpkg_user').pages;
for (const route of ['service-assignments', 'service-assignment']) assert.ok(routes.includes('pages/' + route + '/index'));
console.log('PASS service assignments Pages: cursor list, window gating, server-time check-in/out, UNKNOWN handle reuse and fact confirmation, cancelled/FIXED states, issue labels, binding cleanup. Node simulation; Backend/device NOT_RUN.');
