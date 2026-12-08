import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const at = '2026-12-01T01:00:00Z';
const requests = [], downloads = [], opened = [], removed = [], navigations = [], listeners = new Set();
const clone = v => JSON.parse(JSON.stringify(v));
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const request = (kind, args) => new Promise((resolve, reject) => requests.push({ kind, args, resolve, reject }));
const take = kind => { const index = requests.findIndex(r => r.kind === kind); assert.ok(index >= 0, 'Missing ' + kind); return requests.splice(index, 1)[0]; };
const closeOperations = [];
let metadataFailure = false, metadataForeign = false, metadataVideo = false, closeConfirmed = true;
const submission = { organizationId: 'org', category: 'VOLUNTEERING', kind: 'MISSING_RECORD', target: { kind: 'OFFLINE', title: '线下服务', date: '2026-11-20' }, claimedMinutes: 60, description: '提议说明', fileIds: ['file-1'] };
const proposal = (id, status = 'PENDING') => ({
  proposalId: id, personId: 'person-1', personDisplayName: '申请人', submittedUserId: 'user-1',
  submittedBindingId: 'binding-1', membershipId: 'cycle', submittedAt: at, submission: clone(submission), status,
  ...(status === 'PENDING' ? {} : { resolution: { actorUserId: status === 'CLOSED' ? 'user-1' : 'reviewer-1', decidedAt: '2026-12-01T02:00:00Z', reason: status === 'APPROVED' ? '核对通过' : status === 'REJECTED' ? '证明不足' : '结束提议', ...(status === 'APPROVED' ? { recognizedMinutes: 60, recordId: 'record-1', recordVersion: 'v2' } : {}) } }),
});
const record = { recordId: 'record-1', itemId: 'item-1', itemTitle: '社区志愿服务', sessionId: 'session-1', personId: 'person-1', personDisplayName: '申请人', organizationId: 'org', category: 'VOLUNTEERING', occurrence: { kind: 'DATE', date: '2026-11-20' }, source: 'PARTICIPATION', state: 'EFFECTIVE', minutes: 60, version: 'v2', recognizedAt: at };
const plan = { planId: 'plan-1', organizationId: 'org', name: '综合素质计分', status: 'ACTIVE', version: 'v1' };
const summary = { plan, period: { from: '2026-01-01', through: '2026-12-08' }, personId: 'person-1', evaluatedAt: at, totalPoints: '2.25', projects: [{ project: 'VOLUNTEERING', points: '0.50', count: 3, minutes: 60 }, { project: 'LEARNING_TASK', points: '1.00', count: 1 }, { project: 'COMPETITION', points: '0.75', count: 1 }] };
const entry = { entryId: 'entry-1', personId: 'person-1', organizationId: 'org', plan: { planId: 'plan-1', revisionId: 'rev-1' }, project: 'VOLUNTEERING', scopePeriod: { from: '2026-11-01', through: '2026-11-30' }, source: { kind: 'SERVICE_PARTICIPATION', recordId: 'record-1', sessionId: 'session-1' }, state: 'COUNTED', reasonCode: 'COUNTED', title: '社区志愿服务', statusText: '已确认 60 分钟 · 计 0.50 分', points: '0.50', minutes: 60, postedAt: at, updatedAt: at, version: 'e1' };
const claim = { claimId: 'claim-1', version: 'c1', personId: 'person-1', submittedUserId: 'user-1', submittedBindingId: 'binding-1', membershipId: 'cycle', submittedAt: at, submission: { organizationId: 'org', plan: { planId: 'plan-1', revisionId: 'rev-1' }, eventName: '程序设计竞赛', organizer: '校团委', edition: '2026 第十届', claimedAward: 'SCHOOL', description: '获奖说明', fileIds: ['file-1'] }, status: 'PENDING' };
const wx = {
  navigateTo: o => navigations.push(o), canIUse: () => true,
  getFileSystemManager: () => ({ unlink: o => removed.push(o.filePath) }),
  openDocument: o => { opened.push(o); o.success(); },
  previewMedia: o => { opened.push(o); o.success(); },
  stopPullDownRefresh() {},
};
const api = {
  listMyServiceProposals: q => request('list', q),
  listMyCompetitionClaims: q => request('claims', q),
  getMyServiceProposal: id => request('detail', id),
  getMyServiceAssignment: id => request('assignment', id),
  getMyServiceRecordHistory: id => request('history', id),
  listMyPointsPlans: q => request('plans', q),
  getMyPointsSummary: (planId, q) => request('summary', { planId, ...q }),
  listMyPointsEntries: (planId, q) => request('entries', { planId, ...q }),
  getMyPointsEntry: (planId, entryId) => request('entry', { planId, entryId }),
  listMyServiceRecords: q => request('records', q),
  serviceDate: v => { if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) throw new Error('Bad date'); const d = new Date(v + 'T00:00:00Z'); if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new Error('Bad date'); return v; },
  getMyPointFile: async fileId => {
    if (metadataFailure) throw new Error('No material access');
    return { fileId, fileName: metadataVideo ? '材料.mp4' : '材料.pdf', proposalId: metadataForeign ? 'other' : 'id/1', kind: metadataVideo ? 'VIDEO' : 'PDF', contentType: metadataVideo ? 'video/mp4' : 'application/pdf' };
  },
  getMyPointFileAccess: id => request('access', id),
  pointId: id => { if (typeof id !== 'string' || !id.length) throw new Error('Bad id'); return id; },
  pointsErrorMessage: e => e.message,
};
const errors = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'utils/error.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: errors });
const mocks = {
  '../../../utils/error': errors,
  '../../../services/person-binding': { watchPersonBinding: fn => { listeners.add(fn); return () => listeners.delete(fn); } },
  '../../services/points': api,
  '../../services/points-operation': { serviceProposalCloseOperation: (id, body) => {
    const op = { id, body: clone(body), state: 'READY', async submit() { this.state = 'SUBMITTING'; try { const result = await request('close', { id, body }); this.state = 'CONFIRMED'; return result; } catch (e) { this.state = 'UNKNOWN'; throw e; } } };
    closeOperations.push(op); return op;
  } },
  '../../../utils/wx-promise': {
    wxDownloadFile: o => new Promise((resolve, reject) => downloads.push({ options: o, resolve, reject })),
    wxPreviewImage: async o => opened.push(o),
    wxShowModal: async () => ({ confirm: closeConfirmed }),
  },
};
const state = {}; vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'subpkg_user/services/points-state.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: state });
mocks['../../services/points-state'] = state;
function load(relative) { let definition; const source = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: false } }).outputText;
  vm.runInNewContext(source, { exports: {}, wx, Error, require: name => name === '../../../utils/definePage' ? { default: d => { definition = d; } } : mocks[name] }); return definition; }
function page(definition, query = {}) { const p = { ...definition, data: clone(definition.data), _cursor: null, setData(patch) { Object.assign(this.data, patch); } }; p.onLoad(query); p.onShow(); return p; }

// Proposal list: cursor pagination, filter races, retry preservation and binding invalidation.
const listDefinition = load('subpkg_user/pages/points-applications/index.ts');
const list = page(listDefinition);
let r = take('list'); assert.deepEqual(clone(r.args), { limit: 20 });
r.resolve({ items: [proposal('id/1'), proposal('b', 'REJECTED')], nextCursor: 'c1' }); await flush();
assert.equal(list.data.rows[1].statusLabel, '已驳回'); assert.equal(list.data.hasMore, true);
assert.equal(list.data.rows[0].kindLabel, '补录服务时长');
list.open({ currentTarget: { dataset: { id: 'id/1' } } }); assert.match(navigations.pop().url, /proposalId=id%2F1$/);
list.open({ currentTarget: { dataset: { id: 'injected' } } }); assert.equal(navigations.length, 0);
let pending = list.more(); const same = list.more(); r = take('list'); assert.equal(r.args.cursor, 'c1'); r.reject(new Error('network')); await Promise.all([pending, same]);
assert.equal(list.data.rows.length, 2); assert.equal(list.data.moreError, 'network');
pending = list.more(); r = take('list'); assert.equal(r.args.cursor, 'c1');
r.resolve({ items: [proposal('b', 'APPROVED'), proposal('c')], nextCursor: null }); await pending;
assert.equal(list.data.rows.length, 3); assert.equal(list.data.rows[1].statusLabel, '已通过'); assert.equal(list.data.hasMore, false);
pending = list.refresh(); const old = take('list'); list.filterChanged({ detail: { value: '2' } }); r = take('list'); assert.equal(r.args.status, 'APPROVED');
r.resolve({ items: [proposal('new', 'APPROVED')], nextCursor: null }); await flush(); old.resolve({ items: [proposal('stale')], nextCursor: null }); await pending;
assert.equal(list.data.rows[0].proposalId, 'new');
for (const fn of listeners) fn(); assert.equal(list.data.rows.length, 0); r = take('list'); r.resolve({ items: [], nextCursor: null }); await flush(); assert.equal(list.data.error, '');
// Competition claims tab: separate cursor list, award labels and claim-detail navigation.
list.switchTab({ currentTarget: { dataset: { tab: 'claims' } } }); r = take('claims'); assert.deepEqual(clone(r.args), { limit: 20 });
r.resolve({ items: [claim], nextCursor: 'cc1' }); await flush();
assert.equal(list.data.claimRows[0].awardLabel, '校级获奖'); assert.equal(list.data.claimRows[0].title, '程序设计竞赛'); assert.equal(list.data.claimsHasMore, true);
list.open({ currentTarget: { dataset: { id: 'claim-1' } } }); assert.match(navigations.pop().url, /competition-claim-detail\/index\?claimId=claim-1$/);
list.open({ currentTarget: { dataset: { id: 'injected' } } }); assert.equal(navigations.length, 0);
pending = list.more(); r = take('claims'); assert.equal(r.args.cursor, 'cc1'); r.resolve({ items: [{ ...claim, claimId: 'claim-2', status: 'REJECTED', decidedAt: '2026-12-02T01:00:00Z', decisionReason: '证明不足' }], nextCursor: null }); await pending;
assert.equal(list.data.claimRows.length, 2); assert.equal(list.data.claimRows[1].statusLabel, '已驳回'); assert.equal(list.data.claimsHasMore, false);
list.switchTab({ currentTarget: { dataset: { tab: 'proposals' } } }); r = take('list'); r.resolve({ items: [], nextCursor: null }); await flush();
const claimsQuery = page(listDefinition, { tab: 'claims' }); r = take('claims'); r.resolve({ items: [], nextCursor: null }); await flush(); assert.equal(claimsQuery.data.tab, 'claims'); claimsQuery.onUnload();
list.onHide(); list.onShow(); r = take('list'); r.reject(new Error('当前人员无权访问')); await flush(); assert.equal(list.data.error, '当前人员无权访问'); assert.equal(list.data.rows.length, 0); list.onUnload(); assert.equal(listeners.size, 0);

// Proposal detail: private materials, close intent lifecycle and record-history link.
const detailDefinition = load('subpkg_user/pages/points-application/index.ts');
const invalid = page(detailDefinition); assert.match(invalid.data.error, /标识无效/); assert.equal(requests.length, 0); invalid.onUnload();
const detail = page(detailDefinition, { proposalId: 'id/1' }); r = take('detail'); assert.equal(r.args, 'id/1');
r.resolve(proposal('id/1', 'APPROVED')); await flush();
assert.equal(detail.data.statusLabel, '已通过'); assert.equal(detail.data.materials[0].available, true); assert.equal(detail.data.materials[0].fileType, 'pdf');
assert.match(detail.data.recordUrl, /recordId=record-1$/);
assert.equal(detail.data.targetTitle, '线下服务'); assert.equal(detail.data.targetMeta, '2026-11-20');
pending = detail.preview({ currentTarget: { dataset: { id: 'file-1' } } }); r = take('access'); r.resolve({ url: 'https://private.invalid/object?signed-secret', expiresAt: '2099-01-01T00:00:00Z' }); await flush();
let download = downloads.shift(); assert.equal(download.options.header.Authorization, undefined); assert.equal(download.options.header['Cache-Control'], 'no-store');
assert.ok(!JSON.stringify(detail.data).includes('signed-secret')); download.resolve({ statusCode: 200, tempFilePath: '/tmp/private-proof' }); await pending;
assert.equal(opened.at(-1).fileType, 'pdf'); assert.equal(opened.at(-1).showMenu, false);
detail.onHide(); assert.ok(detail.data.detail); detail.onShow(); assert.ok(removed.includes('/tmp/private-proof')); r = take('detail'); r.resolve(proposal('id/1')); await flush();
// A denied access signature cannot become a public download.
pending = detail.preview({ currentTarget: { dataset: { id: 'file-1' } } }); r = take('access'); r.reject(new Error('403')); await pending; assert.equal(downloads.length, 0); assert.ok(detail.data.feedback);
// A stale private download is deleted instead of opened after binding/account change.
pending = detail.preview({ currentTarget: { dataset: { id: 'file-1' } } }); r = take('access'); r.resolve({ url: 'https://private.invalid/short', expiresAt: '2099-01-01T00:00:00Z' }); await flush(); download = downloads.shift();
for (const fn of listeners) fn(); assert.equal(detail.data.detail, null); r = take('detail'); r.resolve(proposal('id/1')); await flush();
const before = opened.length; download.resolve({ statusCode: 200, tempFilePath: '/tmp/stale-proof' }); await pending; assert.equal(opened.length, before); assert.ok(removed.includes('/tmp/stale-proof'));
metadataFailure = true; pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending; assert.ok(detail.data.detail); assert.equal(detail.data.materials[0].available, false); metadataFailure = false;
metadataForeign = true; pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending; assert.equal(detail.data.materials[0].available, false); metadataForeign = false;
metadataVideo = true; pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending; assert.equal(detail.data.materials[0].kind, 'VIDEO'); assert.equal(detail.data.materials[0].fileType, undefined);
pending = detail.preview({ currentTarget: { dataset: { id: 'file-1' } } }); r = take('access'); r.resolve({ url: 'https://private.invalid/video?video-signed-secret', expiresAt: '2099-01-01T00:00:00Z' }); await flush(); download = downloads.shift(); assert.equal(download.options.header.Authorization, undefined); download.resolve({ statusCode: 200, tempFilePath: '/tmp/private-video' }); await pending; assert.equal(opened.at(-1).sources[0].type, 'video'); assert.equal(opened.at(-1).sources[0].url, '/tmp/private-video'); assert.equal(opened.at(-1).showmenu, false); assert.ok(!JSON.stringify(detail.data).includes('video-signed-secret')); detail.onHide(); detail.onShow(); assert.ok(removed.includes('/tmp/private-video')); r = take('detail'); r.resolve(proposal('id/1')); await flush(); metadataVideo = false;
// Closing is available for PENDING without a current acceptance candidate/eligibility read.
assert.equal(detail.data.canClose, true);
await detail.closeProposal(); assert.match(detail.data.closeFeedback, /理由/); assert.equal(closeOperations.length, 0);
detail.inputCloseReason({ detail: { value: '原周期失效' } });
closeConfirmed = false; await detail.closeProposal(); assert.equal(closeOperations.length, 0); assert.equal(detail.data.closeReason, '原周期失效'); assert.equal(detail.data.closing, false);
closeConfirmed = true; pending = detail.closeProposal(); const duplicate = detail.closeProposal(); await flush(); r = take('close'); assert.equal(r.args.body.reason, '原周期失效');
r.reject(new Error('timeout')); await Promise.all([pending, duplicate]); assert.equal(detail.data.closeUnknown, true);
detail.inputCloseReason({ detail: { value: '不能改' } }); assert.equal(detail.data.closeReason, '原周期失效');
pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending; assert.equal(detail.data.closeUnknown, true);
pending = detail.closeProposal(); r = take('close'); assert.equal(closeOperations.length, 1); r.resolve(proposal('id/1', 'APPROVED')); await pending;
assert.equal(detail.data.statusLabel, '已通过'); assert.match(detail.data.closeFeedback, /未结束/); assert.equal(detail.data.canClose, false);
pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending;
detail.inputCloseReason({ detail: { value: '结束提议' } }); pending = detail.closeProposal(); await flush(); r = take('close'); r.resolve(proposal('id/1', 'CLOSED')); await pending;
assert.equal(detail.data.statusLabel, '本人已结束'); assert.equal(detail.data.closeUnknown, false);
// A temporary background hide preserves the same unresolved close intent.
pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending;
detail.inputCloseReason({ detail: { value: '保留原结束操作' } }); pending = detail.closeProposal(); await flush(); r = take('close');
const beforeHide = closeOperations.length; detail.onHide(); r.reject(new Error('timeout while hidden')); await pending;
detail.onShow(); r = take('detail'); r.resolve(proposal('id/1')); await flush(); assert.equal(detail.data.closeUnknown, true); assert.equal(detail.data.closing, false);
pending = detail.closeProposal(); r = take('close'); assert.equal(closeOperations.length, beforeHide); r.resolve(proposal('id/1', 'CLOSED')); await pending;
// Binding change discards the intent and a late mutation result.
pending = detail.refresh(); r = take('detail'); r.resolve(proposal('id/1')); await pending;
detail.inputCloseReason({ detail: { value: '旧人员理由' } }); pending = detail.closeProposal(); await flush(); const oldClose = take('close');
for (const fn of listeners) fn(); r = take('detail'); r.resolve(proposal('id/1')); await flush();
oldClose.resolve(proposal('id/1', 'CLOSED')); await pending; assert.equal(detail.data.detail.status, 'PENDING'); assert.equal(detail.data.closeReason, ''); assert.equal(detail.data.closing, false);
pending = detail.refresh(); r = take('detail'); r.reject(new errors.HttpError(403, '提议不存在或无权访问')); await pending; assert.equal(detail.data.detail, null); assert.match(detail.data.error, /无权访问/);
pending = detail.refresh(); r = take('detail'); detail.onUnload(); r.resolve(proposal('id/1')); await pending; assert.equal(detail.data.detail, null); assert.equal(listeners.size, 0);
// A SESSION target resolves its title from the personal assignment read, best effort.
const sessionDetail = page(detailDefinition, { proposalId: 'id/2' }); r = take('detail');
r.resolve({ ...proposal('id/2'), submission: { ...clone(submission), target: { kind: 'SESSION', sessionId: 'session-1' } } }); await flush();
r = take('assignment'); assert.equal(r.args, 'session-1');
r.resolve({ item: { itemId: 'item-1', organizationId: 'org', category: 'VOLUNTEERING', title: '社区志愿服务', status: 'ACTIVE', createdAt: at }, session: { sessionId: 'session-1', itemId: 'item-1', title: '第一场', occurrence: { kind: 'DATE', date: '2026-11-20' }, attendanceRule: { mode: 'MANUAL' }, status: 'ACTIVE' }, participation: { personId: 'person-1', displayName: '申请人', sessionId: 'session-1', source: 'PERSON_SELECTION', state: 'ASSIGNED', version: 'p1' } }); await flush();
assert.match(sessionDetail.data.targetTitle, /社区志愿服务/); assert.match(sessionDetail.data.targetMeta, /2026-11-20/);
sessionDetail.onUnload();

// The points Page is plan+period scoped: summary and entries come from the unified program;
// the records tab keeps the recognized service ledger; recordId/entryId scope to immutable histories.
mocks['../../../actions/current-user'] = { getCurrentIdentity: () => ({ id: 'user-1' }), watchCurrentIdentity: () => () => {} };
mocks['../../../services/person-binding'].getMyPersonBinding = async () => ({ state: 'BOUND', personStatus: 'ACTIVE' });
const ledgerDefinition = load('subpkg_user/pages/person-points/index.ts');
const book = page(ledgerDefinition); await flush();
r = take('plans'); assert.deepEqual(clone(r.args), { limit: 100 });
r.resolve({ items: [plan], nextCursor: null }); await flush();
let summaryRequest = take('summary'); let entriesRequest = take('entries');
assert.equal(summaryRequest.args.planId, 'plan-1'); assert.equal(entriesRequest.args.planId, 'plan-1');
assert.match(summaryRequest.args.from, /^\d{4}-\d\d-\d\d$/); assert.ok(summaryRequest.args.from <= summaryRequest.args.through);
assert.equal(entriesRequest.args.limit, 20); assert.equal(entriesRequest.args.from, summaryRequest.args.from);
summaryRequest.resolve(summary); entriesRequest.resolve({ items: [entry], nextCursor: 'e-c1' }); await flush();
assert.equal(book.data.state, 'bound'); assert.equal(book.data.summary.totalPoints, '2.25');
assert.equal(book.data.summary.projects[0].projectLabel, '志愿服务'); assert.equal(book.data.summary.projects[1].metaText, '1 次');
assert.equal(book.data.entries[0].pointsText, '0.50'); assert.equal(book.data.entries[0].stateTone, 'success'); assert.equal(book.data.hasMore, true);
pending = book.more(); await flush(); entriesRequest = take('entries'); assert.equal(entriesRequest.args.cursor, 'e-c1');
entriesRequest.resolve({ items: [{ ...entry, entryId: 'entry-2', state: 'PENDING', reasonCode: 'AWAITING_CALCULATION', points: undefined, statusText: '计分待更新' }], nextCursor: null }); await pending;
assert.equal(book.data.entries.length, 2); assert.equal(book.data.entries[1].pointsText, '—'); assert.equal(book.data.entries[1].stateTone, 'warning'); assert.equal(book.data.hasMore, false);
// Project filter reloads only the entries list with the same plan/period.
book.selectEntryFilter({ currentTarget: { dataset: { index: 1 } } }); await flush();
entriesRequest = take('entries'); assert.equal(entriesRequest.args.project, 'VOLUNTEERING'); assert.equal(entriesRequest.args.cursor, undefined);
entriesRequest.resolve({ items: [entry], nextCursor: null }); await flush();
book.openEntry({ currentTarget: { dataset: { id: 'entry-1' } } }); assert.match(navigations.pop().url, /person-points\/index\?planId=plan-1&entryId=entry-1$/);
book.openEntry({ currentTarget: { dataset: { id: 'injected' } } }); assert.equal(navigations.length, 0);
// Records tab keeps the service ledger with its own category filter and period.
book.switchTab({ currentTarget: { dataset: { tab: 'records' } } }); await flush();
let recordsRequest = take('records'); assert.equal(recordsRequest.args.limit, 20); assert.equal(recordsRequest.args.from, book.data.periodFrom);
recordsRequest.resolve({ items: [record], nextCursor: 'c1' }); await flush();
assert.equal(book.data.records[0].minutesText, '60'); assert.equal(book.data.hasMore, true);
pending = book.more(); await flush(); recordsRequest = take('records'); assert.equal(recordsRequest.args.cursor, 'c1');
recordsRequest.resolve({ items: [{ ...record, recordId: 'record-2', state: 'REVOKED', minutes: undefined }], nextCursor: null }); await pending;
assert.equal(book.data.records.length, 2); assert.equal(book.data.records[1].stateLabel, '已撤销'); assert.equal(book.data.hasMore, false);
book.selectRecordFilter({ currentTarget: { dataset: { index: 3 } } }); await flush();
recordsRequest = take('records'); assert.equal(recordsRequest.args.category, 'SOCIAL_PRACTICE');
recordsRequest.resolve({ items: [{ ...record, category: 'SOCIAL_PRACTICE', minutes: undefined }], nextCursor: null }); await flush();
assert.equal(book.data.records[0].categoryLabel, '社会实践'); assert.equal(book.data.records[0].minutesText, '—');
book.openRecord({ currentTarget: { dataset: { id: 'record-1' } } }); assert.match(navigations.pop().url, /person-points\/index\?recordId=record-1$/);
// Plan change refreshes the summary; period change reloads both lists.
book.switchTab({ currentTarget: { dataset: { tab: 'entries' } } }); await flush();
entriesRequest = take('entries'); entriesRequest.resolve({ items: [entry], nextCursor: null }); await flush();
book.choosePeriodFrom({ detail: { value: '2026-02-01' } }); await flush();
summaryRequest = take('summary'); entriesRequest = take('entries'); assert.equal(summaryRequest.args.from, '2026-02-01');
summaryRequest.resolve(summary); entriesRequest.resolve({ items: [], nextCursor: null }); await flush();
book.choosePeriodFrom({ detail: { value: '2026-13-40' } }); assert.match(book.data.periodError, /有效日期/); assert.equal(requests.length, 0);
book.choosePeriodThrough({ detail: { value: '2026-01-01' } }); assert.match(book.data.periodError, /不能晚于/);
for (const fn of listeners) fn(); assert.equal(book.data.entries.length, 0); assert.equal(book.data.summary, null); await flush();
r = take('plans'); r.resolve({ items: [plan], nextCursor: null }); await flush();
take('summary').resolve(summary); take('entries').resolve({ items: [], nextCursor: null }); await flush();
book.onUnload();
// Entry detail scope: source navigation and immutable correction history.
const entryScoped = page(ledgerDefinition, { planId: 'plan-1', entryId: 'entry-1' }); await flush();
r = take('entry'); assert.deepEqual(clone(r.args), { planId: 'plan-1', entryId: 'entry-1' });
r.resolve({ ...entry, previousPoints: '0.25', changeReason: '更正认定分钟', changes: [{ changedAt: '2026-12-02T01:00:00Z', previousPoints: '0.25', currentPoints: '0.50', reason: '更正认定分钟' }] }); await flush();
assert.equal(entryScoped.data.entry.sourceKindLabel, '服务参与'); assert.match(entryScoped.data.entry.sourceUrl, /recordId=record-1$/);
assert.equal(entryScoped.data.entry.changes.length, 1); assert.equal(entryScoped.data.entry.changes[0].previousText, '0.25');
entryScoped.openEntrySource(); assert.match(navigations.pop().url, /recordId=record-1$/);
entryScoped.onUnload();
const scoped = page(ledgerDefinition, { recordId: 'record-1' }); await flush();
r = take('history'); assert.equal(r.args, 'record-1');
r.resolve({ record, revisions: [
  { version: 'v1', action: 'RECOGNIZE', minutes: 90, actorUserId: 'reviewer-1', actedAt: at },
  { version: 'v2', action: 'CORRECT', minutes: 60, actorUserId: 'reviewer-1', actedAt: '2026-12-02T01:00:00Z', reason: '核对原始签到' },
] }); await flush();
assert.equal(scoped.data.summary, null); assert.equal(scoped.data.history.revisions.length, 2);
assert.equal(scoped.data.history.revisions[1].actionLabel, '时长更正'); assert.equal(scoped.data.history.record.minutesText, '60');
for (const fn of listeners) fn(); assert.equal(scoped.data.history, null); await flush(); r = take('history'); r.reject(new Error('当前绑定无权读取')); await flush(); assert.equal(scoped.data.history, null); scoped.onUnload();
// No plans is an honest empty state, not an error; the records tab still works.
api.listMyPointsPlans = () => request('plans-empty');
const planless = page(ledgerDefinition); await flush();
take('plans-empty').resolve({ items: [], nextCursor: null }); await flush();
assert.equal(planless.data.state, 'bound'); assert.equal(planless.data.summary, null); assert.equal(planless.data.entries.length, 0); assert.equal(planless.data.planIndex, -1);
planless.switchTab({ currentTarget: { dataset: { tab: 'records' } } }); await flush();
recordsRequest = take('records'); recordsRequest.resolve({ items: [record], nextCursor: null }); await flush();
assert.equal(planless.data.records.length, 1); planless.onUnload();
api.listMyPointsPlans = q => request('plans', q);
mocks['../../../services/person-binding'].getMyPersonBinding = async () => ({ state: 'UNBOUND', personStatus: 'ACTIVE' });
const unbound = page(ledgerDefinition); await flush(); assert.equal(unbound.data.state, 'unbound'); assert.equal(requests.length, 0); unbound.onUnload();
assert.equal(requests.length, 0); assert.equal(downloads.length, 0);
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'))), routes = app.subPackages.find(p => p.root === 'subpkg_user').pages;
for (const route of ['points-application', 'points-applications', 'person-points', 'competition-claim', 'competition-claim-detail', 'service-assignments', 'service-assignment']) assert.ok(routes.includes('pages/' + route + '/index'));
assert.match(fs.readFileSync(path.join(root, 'subpkg_user/pages/points-apply/index.wxml'), 'utf8'), /bindtap="openResult"/);
console.log('PASS points Pages: close/recovery/review race/background preservation, record history scoping, plan+period summary/entries, claims tab, cursor pagination/filter races/retry, binding cleanup, authorized private preview and temporary-file cleanup. Node simulation; Backend/device NOT_RUN.');
