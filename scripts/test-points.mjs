import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { readContractInput } from './contract-input.mjs';

const root = path.resolve(import.meta.dirname, '..');
// The pinned Contracts lock is the input authority; the integer-points r6 handoff is historical.
const pointsPaths = JSON.parse(readContractInput('api/paths/points.yaml'));
const servicePathsRaw = readContractInput('api/paths/service-hours.yaml');
const programPathsRaw = readContractInput('api/paths/points-program.yaml');
const programSchemaRaw = readContractInput('api/schemas/points-program.yaml');
const myPointsOperations = Object.entries(pointsPaths)
  .filter(([p]) => p.startsWith('/v1/users/me/points'))
  .flatMap(([, ops]) => Object.values(ops).map(o => o.operationId).filter(Boolean)).sort();
assert.deepEqual(myPointsOperations, ['createPointFileUploadCredentials', 'getMyPointFile', 'getMyPointFileAccess', 'getMyPointsEligibility', 'listMyPointAcceptingOrganizations', 'registerPointFile'].sort());
const serviceOperations = [...servicePathsRaw.matchAll(/operationId:\s*"?([A-Za-z]+)"?/g)].map(m => m[1]);
for (const operation of ['listMyServiceAssignments', 'getMyServiceAssignment', 'checkInMyService', 'checkOutMyService', 'listMyServiceRecords', 'getMyServiceRecordHistory', 'listMyServiceProposals', 'createServiceProposal', 'getMyServiceProposal', 'closeMyServiceProposal', 'getMyActivityRegistrationEligibility'])
  assert.ok(serviceOperations.includes(operation), 'Missing contract operation ' + operation);
// The personal service-summary surface is retired; unified plan-scoped queries replace it.
assert.ok(!serviceOperations.includes('getMyServicePointsSummary'), 'Retired service summary still canonical');
assert.ok(!readContractInput('api/schemas/service-hours.yaml').includes('ServiceMySummary'), 'Retired ServiceMySummary still canonical');
const programOperations = [...programPathsRaw.matchAll(/"?operationId"?:\s*"?([A-Za-z]+)"?/g)].map(m => m[1]);
for (const operation of ['listMyPointsIntakeOptions', 'listMyPointsPlans', 'getMyPointsSummary', 'listMyPointsEntries', 'getMyPointsEntry', 'listClaimableCompetitionEditions', 'listMyCompetitionClaims', 'createCompetitionClaim', 'getMyCompetitionClaim', 'closeMyCompetitionClaim'])
  assert.ok(programOperations.includes(operation), 'Missing points-program operation ' + operation);
for (const project of ['VOLUNTEERING', 'DUTY_SERVICE', 'LEARNING_TASK', 'SOCIAL_PRACTICE', 'COMPETITION'])
  assert.ok(programSchemaRaw.includes(project), 'Missing points project ' + project);
for (const retired of ['createPointApplication', 'listMyPointApplications', 'getMyPointApplication', 'closeMyPointApplication', 'getMyPointSummary', 'listMyPointLedger'])
  assert.ok(!JSON.stringify(pointsPaths).includes(retired), 'Retired operation still canonical: ' + retired);

const requests = [], uploads = [], watchers = [], logs = [], authCalls = [];
let identity = { id: 'user-1' }, recoveries = 0;
const clone = v => JSON.parse(JSON.stringify(v));
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const mocks = new Map([
  ['config/index.ts', { baseURL: 'https://test.invalid', timeout: 5000 }],
  ['utils/logger.ts', { createLogger: () => Object.fromEntries(['info', 'warn', 'error'].map(k => [k, (...args) => logs.push(args)])) }],
  ['utils/auth-transport.ts', { getAuthToken: async (...args) => { authCalls.push(args); return 'test-token'; }, recoverAuthToken: async () => { recoveries++; } }],
  ['utils/wx-promise.ts', { wxShowLoading() { /* no UI in adapter test */ }, wxHideLoading() { /* no UI in adapter test */ } }],
  ['utils/transfer.ts', {}], ['utils/stream.ts', {}],
  ['services/person-binding.ts', { requireCurrentPerson: async () => ({ personId: 'person-1', bindingId: 'binding-1' }), assertCurrentPerson: async () => {}, personBindingEpoch: () => 0 }],
  ['actions/current-user.ts', { getCurrentIdentity: () => identity, watchCurrentIdentity: fn => watchers.push(fn) }],
  ['miniprogram_npm/cos-wx-sdk-v5/index.js', class { uploadFile(opts, cb) { uploads.push({ opts, cb, method: 'default' }); } putObject(opts, cb) { uploads.push({ opts, cb, method: 'PUT' }); } }],
]);
const cache = new Map();
function load(relative) {
  relative = relative.replaceAll('\\', '/');
  if (mocks.has(relative)) return mocks.get(relative);
  if (cache.has(relative)) return cache.get(relative);
  const filename = path.join(root, relative), exports = {};
  cache.set(relative, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { exports, require: name => load(path.relative(root, path.resolve(path.dirname(filename), /\.js$/.test(name) ? name : name + '.ts'))), wx: { request: opts => requests.push(opts), getFileSystemManager: () => ({ readFile: opts => opts.success({ data: new ArrayBuffer(100) }) }) }, Date, Math, Error, Set, Map }, { filename });
  return exports;
}
const api = load('subpkg_user/services/points.ts');
const operations = load('subpkg_user/services/points-operation.ts');
const state = load('subpkg_user/services/points-state.ts');
const { HttpError, AuthError, NetworkError } = load('utils/error.ts');

const at = '2026-12-01T01:00:00Z';
const submission = { organizationId: 'org-a', category: 'VOLUNTEERING', kind: 'MISSING_RECORD', target: { kind: 'SESSION', sessionId: 'session-1' }, claimedMinutes: 60, description: '服务说明', fileIds: ['file-1'] };
const proposal = { proposalId: 'prop-1', personId: 'person-1', personDisplayName: '申请人', submittedUserId: 'user-1', submittedBindingId: 'binding-1', membershipId: 'cycle-a', submittedAt: at, submission, status: 'PENDING' };
const resolution = { actorUserId: 'reviewer-1', decidedAt: '2026-12-01T02:00:00Z', reason: '核对通过' };
const approved = { ...proposal, status: 'APPROVED', resolution: { ...resolution, recognizedMinutes: 60, recordId: 'record-1', recordVersion: 'v2' } };
const rejected = { ...proposal, status: 'REJECTED', resolution: { ...resolution, reason: '证明不足' } };
const closed = { ...proposal, status: 'CLOSED', resolution: { ...resolution, actorUserId: 'user-1', reason: '退出原组织，结束后重申' } };
const item = { itemId: 'item-1', organizationId: 'org-a', category: 'VOLUNTEERING', title: '社区志愿服务', status: 'ACTIVE', createdAt: at };
const session = { sessionId: 'session-1', itemId: 'item-1', title: '第一场', occurrence: { kind: 'DATE', date: '2026-11-20' }, attendanceRule: { mode: 'CHECK_IN_OUT', startsAt: '2026-11-20T01:00:00Z', endsAt: '2026-11-20T03:00:00Z' }, status: 'ACTIVE' };
const participation = { personId: 'person-1', displayName: '申请人', sessionId: 'session-1', source: 'PERSON_SELECTION', state: 'ASSIGNED', version: 'p1' };
const assignment = { item, session, participation };
const record = { recordId: 'record-1', itemId: 'item-1', itemTitle: '社区志愿服务', sessionId: 'session-1', personId: 'person-1', personDisplayName: '申请人', organizationId: 'org-a', category: 'VOLUNTEERING', occurrence: { kind: 'DATE', date: '2026-11-20' }, source: 'PARTICIPATION', state: 'EFFECTIVE', minutes: 60, version: 'v2', recognizedAt: at };
const plan = { planId: 'plan-1', organizationId: 'org-a', name: '综合素质计分', status: 'ACTIVE', version: 'v1', latestRevisionId: 'rev-1' };
const planRef = { planId: 'plan-1', revisionId: 'rev-1' };
const pointsSummary = { plan, period: { from: '2026-01-01', through: '2026-12-08' }, personId: 'person-1', evaluatedAt: at, totalPoints: '2.25', projects: [{ project: 'VOLUNTEERING', points: '0.50', count: 3, minutes: 60 }, { project: 'LEARNING_TASK', points: '1.00', count: 1 }, { project: 'COMPETITION', points: '0.75', count: 1 }] };
const entry = { entryId: 'entry-1', personId: 'person-1', organizationId: 'org-a', plan: planRef, project: 'VOLUNTEERING', scopePeriod: { from: '2026-11-01', through: '2026-11-30' }, source: { kind: 'SERVICE_PARTICIPATION', recordId: 'record-1', sessionId: 'session-1' }, state: 'COUNTED', reasonCode: 'COUNTED', title: '社区志愿服务', statusText: '已确认 60 分钟 · 计 0.50 分', points: '0.50', minutes: 60, postedAt: at, updatedAt: at, version: 'e1' };
const claimSubmission = { organizationId: 'org-a', plan: planRef, eventName: '程序设计竞赛', organizer: '校团委', edition: '2026 第十届', claimedAward: 'SCHOOL', description: '获奖说明', fileIds: ['file-1'] };
const claim = { claimId: 'claim-1', version: 'c1', personId: 'person-1', submittedUserId: 'user-1', submittedBindingId: 'binding-1', membershipId: 'cycle-a', submittedAt: at, submission: claimSubmission, status: 'PENDING' };
const edition = { editionId: 'edition-1', organizationId: 'org-a', name: '程序设计竞赛', organizer: '校团委', edition: '2026 第十届' };
const intakeOption = { project: 'COMPETITION', organizationId: 'org-a', plan: planRef, title: '竞赛申报', intake: 'COMPETITION_CLAIM', evidenceRequirements: '获奖证书', acceptedEventTypes: ['学科竞赛'] };
const declaration = { fileName: '证明.pdf', kind: 'PDF', contentType: 'application/pdf', sizeBytes: 100 };
const file = { ...declaration, fileId: 'file-1', ownerUserId: 'user-1', createdAt: at, unboundExpiresAt: '2099-10-19T01:00:00Z' };
const expiry = Math.floor(Date.now() / 1000) + 600;
const credentials = { uploadId: 'upload-1', uploadExpiresAt: new Date(expiry * 1000).toISOString(), bucket: 'private-test', region: 'test-region', objectKeys: ['points/temp/object'], tmpSecretId: 'test-sts-id', tmpSecretKey: 'test-sts-secret', sessionToken: 'test-sts-token', expiredTime: expiry };
function take(method, url) {
  const r = requests.shift(); assert.ok(r, `Missing ${method} ${url}`);
  assert.equal(r.method, method); assert.equal(r.url, 'https://test.invalid' + url);
  assert.equal(r.header.Authorization, 'Bearer test-token'); return r;
}
const takePoints = (method, suffix) => take(method, '/v1/users/me/points' + suffix);
const takeAssignments = (method, suffix) => take(method, '/v1/users/me/service-assignments' + suffix);
function respond(r, data, statusCode = 200, header = {}) { r.success({ statusCode, data: clone(data), header }); }
async function read(call, method, url, data) { const p = call(); await flush(); const r = take(method, url); respond(r, data); return p; }
async function badRead(call, method, url, data) { const p = call(); await flush(); const r = take(method, url); respond(r, data); await assert.rejects(p, e => e instanceof HttpError && e.statusCode === 502); }
const cursorPage = (items, nextCursor = null) => ({ items, nextCursor });

assert.equal((await read(api.getMyPointsEligibility, 'GET', '/v1/users/me/points/eligibility', { eligible: false, reason: 'BUSINESS_STAGE_INELIGIBLE', evaluatedAt: at })).eligible, false);
await badRead(api.getMyPointsEligibility, 'GET', '/v1/users/me/points/eligibility', { eligible: true, reason: 'BUSINESS_STAGE_INELIGIBLE', evaluatedAt: at });
for (const reason of ['ACCOUNT_UNAVAILABLE', 'NO_ACCEPTING_ORGANIZATION', 'NO_BINDING', 'PERSON_UNAVAILABLE']) {
  assert.equal((await read(api.getMyPointsEligibility, 'GET', '/v1/users/me/points/eligibility', { eligible: false, reason, evaluatedAt: at })).reason, reason);
}
const organizations = { evaluatedAt: at, items: [{ organizationId: 'org-a', name: '组织A', membershipId: 'cycle-a' }] };
assert.equal((await read(api.listMyPointAcceptingOrganizations, 'GET', '/v1/users/me/points/accepting-organizations', organizations)).items.length, 1);
for (const items of [[organizations.items[0], organizations.items[0]], [{ ...organizations.items[0], membershipId: '' }], null]) {
  await badRead(api.listMyPointAcceptingOrganizations, 'GET', '/v1/users/me/points/accepting-organizations', { ...organizations, items });
}
const qualified = { eligible: true, evaluatedAt: at };
assert.equal(state.pointSubmissionView(qualified, organizations).selectedId, 'org-a');
const multiple = { ...organizations, items: [...organizations.items, { organizationId: 'org-b', name: '组织B', membershipId: 'cycle-b' }] };
assert.equal(state.pointSubmissionView(qualified, multiple).selectedId, '');
assert.equal(state.pointSubmissionView(qualified, multiple, 'org-b').selectedId, 'org-b');
assert.equal(state.pointSubmissionView(qualified, multiple, 'org-gone').selectedId, '');
assert.equal(state.pointSubmissionView(qualified, { ...organizations, items: [] }).showApply, false);
assert.equal(state.pointSubmissionView().qualificationKnown, false);
assert.equal(state.pointSubmissionView(qualified, organizations).canSubmit, true);
assert.equal(state.serviceProposalView(proposal, organizations).canClose, true);
assert.equal(state.serviceProposalView(proposal, { ...organizations, items: [] }).cannotContinueReview, true);
assert.equal(state.serviceProposalView(proposal).acceptanceUnknown, true);
assert.equal(state.serviceProposalView(approved, organizations).canClose, false);
assert.equal(state.serviceCategoryLabel('DUTY_SERVICE'), '办公室值班');
assert.equal(state.serviceCategoryLabel('SOCIAL_PRACTICE'), '社会实践');
assert.equal(state.pointsProjectLabel('LEARNING_TASK'), '学习任务');
assert.equal(state.competitionAwardLabel('NATIONAL_OR_ABOVE'), '国家级及以上获奖');
assert.equal(state.pointsEntryTone({ state: 'COUNTED', reasonCode: 'COUNTED' }), 'success');
assert.equal(state.pointsEntryTone({ state: 'NOT_COUNTED', reasonCode: 'REJECTED' }), 'danger');
assert.equal(state.competitionClaimView(claim, organizations).canClose, true);
assert.equal(state.competitionClaimView(claim, { ...organizations, items: [] }).cannotContinueReview, true);
assert.equal(state.competitionClaimView(claim).acceptanceUnknown, true);
assert.equal(state.serviceOccurrenceText({ kind: 'PERIOD', period: { from: '2026-11-01', through: '2026-11-30' }, sourceOrdinal: '第3次值班' }), '2026-11-01 ~ 2026-11-30（第3次值班）');

// Proposal bodies are validated before any request; injected or malformed fields never reach the wire.
for (const bad of [
  { ...submission, claimedMinutes: 0 }, { ...submission, claimedMinutes: 1.5 },
  { ...submission, description: ' ' }, { ...submission, description: '长'.repeat(2001) },
  { ...submission, kind: 'FUTURE' }, { ...submission, category: 'OTHER' },
  { ...submission, target: { kind: 'SESSION' } }, { ...submission, target: { kind: 'RECORD', recordId: 'record-1' } },
  { ...submission, target: { kind: 'OFFLINE', title: '线下', date: '2026-13-40' } },
  { ...submission, fileIds: ['x', 'x'] }, { ...submission, userId: 'other' },
  { ...submission, membershipId: 'injected-cycle' },
]) assert.throws(() => api.createServiceProposal(bad, 'key'));
// Unified points program: plan-scoped summary/entries replace the retired service summary.
assert.equal((await read(() => api.listMyPointsPlans(), 'GET', '/v1/users/me/points/plans', cursorPage([plan]))).items[0].planId, 'plan-1');
await badRead(() => api.listMyPointsPlans(), 'GET', '/v1/users/me/points/plans', cursorPage([{ ...plan, status: 'DRAFT' }]));
assert.equal((await read(() => api.getMyPointsSummary('plan-1', { from: '2026-01-01', through: '2026-12-08' }), 'GET', '/v1/users/me/points/plans/plan-1/summary', pointsSummary)).totalPoints, '2.25');
for (const bad of [
  { ...pointsSummary, totalPoints: '2.2' },
  { ...pointsSummary, personId: 'other' },
  { ...pointsSummary, plan: { ...plan, planId: 'other-plan' } },
  { ...pointsSummary, projects: [{ project: 'VOLUNTEERING', points: '0.5', count: 3 }] },
  { ...pointsSummary, projects: [{ project: 'FUTURE', points: '0.50', count: 3 }] },
  { ...pointsSummary, period: { from: '2026-12-08', through: '2026-01-01' } },
]) await badRead(() => api.getMyPointsSummary('plan-1', { from: '2026-01-01', through: '2026-12-08' }), 'GET', '/v1/users/me/points/plans/plan-1/summary', bad);
assert.throws(() => api.getMyPointsSummary('plan-1', { from: '2026-12-01', through: '2026-11-01' }));
assert.throws(() => api.getMyPointsSummary('plan-1', { from: '2026-01-01' }));
assert.throws(() => api.getMyPointsSummary('plan-1', { from: '2026-01-01', through: '2026-12-08', page: 1 }));
let p = api.listMyPointsEntries('plan-1', { from: '2026-11-01', through: '2026-11-30', limit: 1, project: 'VOLUNTEERING', cursor: 'opaque' }); await flush();
let r = takePoints('GET', '/plans/plan-1/entries'); assert.deepEqual(clone(r.data), { limit: 1, cursor: 'opaque', from: '2026-11-01', through: '2026-11-30', project: 'VOLUNTEERING' });
respond(r, cursorPage([entry], 'next')); assert.equal((await p).nextCursor, 'next');
await badRead(() => api.listMyPointsEntries('plan-1', { from: '2026-11-01', through: '2026-11-30' }), 'GET', '/v1/users/me/points/plans/plan-1/entries', cursorPage([{ ...entry, personId: 'other' }]));
await badRead(() => api.listMyPointsEntries('plan-1', { from: '2026-11-01', through: '2026-11-30' }), 'GET', '/v1/users/me/points/plans/plan-1/entries', cursorPage([{ ...entry, plan: { planId: 'other', revisionId: 'rev-1' } }]));
await badRead(() => api.listMyPointsEntries('plan-1', { from: '2026-11-01', through: '2026-11-30' }), 'GET', '/v1/users/me/points/plans/plan-1/entries', cursorPage([{ ...entry, reasonCode: 'FUTURE' }]));
await badRead(() => api.listMyPointsEntries('plan-1', { from: '2026-11-01', through: '2026-11-30' }), 'GET', '/v1/users/me/points/plans/plan-1/entries', cursorPage([{ ...entry, source: { kind: 'SERVICE_PARTICIPATION', recordId: 'record-1' } }]));
for (const invalid of [{ from: '2026-11-01', through: '2026-11-30', project: 'OTHER' }, { from: '2026-11-01', through: '2026-11-30', limit: 0 }]) assert.throws(() => api.listMyPointsEntries('plan-1', invalid));
const learningEntry = { ...entry, entryId: 'entry-2', project: 'LEARNING_TASK', source: { kind: 'LEARNING_TASK', taskId: 'task-1', assignmentId: 'assignment-1', submissionId: 'submission-1' }, minutes: undefined, state: 'PENDING', reasonCode: 'AWAITING_CALCULATION', statusText: '计分待更新', points: undefined };
assert.equal((await read(() => api.getMyPointsEntry('plan-1', 'entry-2'), 'GET', '/v1/users/me/points/plans/plan-1/entries/entry-2', learningEntry)).source.kind, 'LEARNING_TASK');
const correctedEntry = { ...entry, previousPoints: '0.25', changeReason: '更正认定分钟', changes: [{ changedAt: '2026-12-02T01:00:00Z', previousPoints: '0.25', currentPoints: '0.50', reason: '更正认定分钟' }] };
assert.equal((await read(() => api.getMyPointsEntry('plan-1', 'entry-1'), 'GET', '/v1/users/me/points/plans/plan-1/entries/entry-1', correctedEntry)).changes.length, 1);
await badRead(() => api.getMyPointsEntry('plan-1', 'entry-1'), 'GET', '/v1/users/me/points/plans/plan-1/entries/entry-1', { ...entry, entryId: 'other' });
// Intake options and claimable editions are organization-scoped reads.
assert.equal((await read(() => api.listMyPointsIntakeOptions('org-a'), 'GET', '/v1/users/me/points/intake-options', cursorPage([intakeOption]))).items[0].intake, 'COMPETITION_CLAIM');
await badRead(() => api.listMyPointsIntakeOptions('org-a'), 'GET', '/v1/users/me/points/intake-options', cursorPage([{ ...intakeOption, organizationId: 'other' }]));
await badRead(() => api.listMyPointsIntakeOptions('org-a'), 'GET', '/v1/users/me/points/intake-options', cursorPage([{ ...intakeOption, intake: 'LEARNING_TASK' }]));
assert.equal((await read(() => api.listClaimableCompetitionEditions('org-a'), 'GET', '/v1/users/me/points/competition-editions', cursorPage([edition]))).items[0].editionId, 'edition-1');
await badRead(() => api.listClaimableCompetitionEditions('org-a'), 'GET', '/v1/users/me/points/competition-editions', cursorPage([{ ...edition, organizationId: 'other' }]));

// Cursor pages replace the retired 1-based ledger pagination.
p = api.listMyServiceRecords({ limit: 1, category: 'VOLUNTEERING', cursor: 'opaque' }); await flush();
r = takePoints('GET', '/service-records'); assert.deepEqual(clone(r.data), { limit: 1, cursor: 'opaque', category: 'VOLUNTEERING' });
respond(r, cursorPage([record], 'next')); assert.equal((await p).nextCursor, 'next');
assert.equal((await read(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([]))).items.length, 0);
await badRead(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([record], 5));
await badRead(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([{ ...record, personId: 'other' }]));
await badRead(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([{ ...record, category: 'OTHER' }]));
await badRead(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([{ ...record, minutes: 0 }]));
// SOCIAL_PRACTICE attendance-only facts omit minutes; the category filter accepts the new project.
const practiceRecord = { ...record, recordId: 'record-3', category: 'SOCIAL_PRACTICE', minutes: undefined };
assert.equal((await read(() => api.listMyServiceRecords({ category: 'SOCIAL_PRACTICE' }), 'GET', '/v1/users/me/points/service-records', cursorPage([practiceRecord]))).items[0].minutes, undefined);
await badRead(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([{ ...record, occurrence: { kind: 'DATE', date: '2026-11-20', sourceOrdinal: 'x' } }]));
for (const invalid of [{ limit: 0 }, { limit: 101 }, { cursor: '' }, { category: 'OTHER' }, { from: '2026-11-31' }, { userId: 'other' }]) assert.throws(() => api.listMyServiceRecords(invalid));
const periodRecord = { ...record, recordId: 'record-2', occurrence: { kind: 'PERIOD', period: { from: '2026-11-01', through: '2026-11-30' }, sourceOrdinal: '第2次值班' }, source: 'IMPORT' };
assert.equal((await read(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([periodRecord]))).items[0].occurrence.kind, 'PERIOD');
const revoked = { ...record, state: 'REVOKED', minutes: undefined, version: 'v3' };
assert.equal((await read(() => api.listMyServiceRecords(), 'GET', '/v1/users/me/points/service-records', cursorPage([revoked]))).items[0].state, 'REVOKED');
const history = { record, revisions: [
  { version: 'v1', action: 'RECOGNIZE', minutes: 90, actorUserId: 'reviewer-1', actedAt: at },
  { version: 'v2', action: 'CORRECT', minutes: 60, actorUserId: 'reviewer-1', actedAt: '2026-12-02T01:00:00Z', reason: '核对原始签到', proposalId: 'prop-1' },
] };
assert.equal((await read(() => api.getMyServiceRecordHistory('record-1'), 'GET', '/v1/users/me/points/service-records/record-1', history)).revisions.length, 2);
await badRead(() => api.getMyServiceRecordHistory('record-1'), 'GET', '/v1/users/me/points/service-records/record-1', { record, revisions: [] });
await badRead(() => api.getMyServiceRecordHistory('record-1'), 'GET', '/v1/users/me/points/service-records/record-1', { record: { ...record, personId: 'other' }, revisions: history.revisions });

p = api.listMyServiceProposals({ limit: 1, status: 'PENDING' }); await flush(); r = takePoints('GET', '/service-proposals');
assert.deepEqual(clone(r.data), { limit: 1, status: 'PENDING' }); respond(r, cursorPage([proposal], 'next')); assert.equal((await p).items[0].status, 'PENDING');
await badRead(() => api.listMyServiceProposals(), 'GET', '/v1/users/me/points/service-proposals', cursorPage([{ ...proposal, personId: 'other' }]));
await badRead(() => api.listMyServiceProposals(), 'GET', '/v1/users/me/points/service-proposals', cursorPage([{ ...proposal, resolution }]));
for (const invalid of [{ status: 'UNKNOWN' }, { page: 1 }]) assert.throws(() => api.listMyServiceProposals(invalid));
assert.equal((await read(() => api.getMyServiceProposal('prop-1'), 'GET', '/v1/users/me/points/service-proposals/prop-1', approved)).resolution.recognizedMinutes, 60);
for (const bad of [
  { ...approved, resolution: { ...resolution } },
  { ...approved, resolution: { ...approved.resolution, recognizedMinutes: 0 } },
  { ...rejected, resolution: { ...rejected.resolution, recordId: 'record-1' } },
  { ...closed, resolution: { ...closed.resolution, recognizedMinutes: 60 } },
  { ...proposal, personDisplayName: '' }, { ...proposal, membershipId: '' },
  { ...proposal, submission: { ...submission, claimedMinutes: '60' } },
]) await badRead(() => api.getMyServiceProposal('prop-1'), 'GET', '/v1/users/me/points/service-proposals/prop-1', bad);
await badRead(() => api.getMyServiceProposal('prop-1'), 'GET', '/v1/users/me/points/service-proposals/prop-1', { ...proposal, proposalId: 'other' });

// Close keeps the original intent: query before replay, review race returns the real terminal state.
const closing = operations.serviceProposalCloseOperation('prop-1', { reason: closed.resolution.reason });
p = closing.submit(); assert.equal(p, closing.submit()); await flush(); r = takePoints('POST', '/service-proposals/prop-1:close');
const closeKey = r.header['Idempotency-Key']; assert.deepEqual(clone(r.data), { reason: closed.resolution.reason });
r.fail({ errMsg: 'request:fail timeout' }); await assert.rejects(p, NetworkError); assert.equal(closing.state, 'UNKNOWN');
p = closing.submit(); await flush(); r = takePoints('GET', '/service-proposals/prop-1'); respond(r, proposal); await flush();
r = takePoints('POST', '/service-proposals/prop-1:close'); assert.equal(r.header['Idempotency-Key'], closeKey); respond(r, closed); assert.equal((await p).status, 'CLOSED');
p = closing.submit(); await flush(); r = takePoints('GET', '/service-proposals/prop-1'); respond(r, closed); assert.equal((await p).status, 'CLOSED'); assert.equal(requests.length, 0);
const race = operations.serviceProposalCloseOperation('prop-1', { reason: '主动结束' });
p = race.submit(); await flush(); r = takePoints('POST', '/service-proposals/prop-1:close'); respond(r, { status: 409, type: '/problems/service-state-conflict' }, 409); await assert.rejects(p);
p = race.submit(); await flush(); r = takePoints('GET', '/service-proposals/prop-1'); respond(r, approved); assert.equal((await p).status, 'APPROVED'); assert.equal(requests.length, 0);
assert.throws(() => operations.serviceProposalCloseOperation('prop-1', { reason: ' ' }));
assert.throws(() => operations.serviceProposalCloseOperation('prop-1', { reason: '结束', userId: 'other' }));

// Create echoes must preserve the submitted intent; a different organization/target is not success.
p = api.createServiceProposal(submission, 'echo-org'); await flush(); r = takePoints('POST', '/service-proposals');
respond(r, { ...proposal, submission: { ...submission, organizationId: 'other-org' } }, 201); await assert.rejects(p, HttpError);
p = api.createServiceProposal(submission, 'echo-minutes'); await flush(); r = takePoints('POST', '/service-proposals');
respond(r, { ...proposal, submission: { ...submission, claimedMinutes: 30 } }, 201); await assert.rejects(p, HttpError);
const mutable = clone(submission), op = operations.serviceProposalOperation(mutable);
mutable.description = 'changed'; mutable.fileIds.push('injected');
p = op.submit(); assert.equal(op.submit(), p); await flush(); r = takePoints('POST', '/service-proposals');
assert.deepEqual(clone(r.data), submission); const key = r.header['Idempotency-Key']; assert.match(key, /^[A-Za-z0-9_-]{1,128}$/);
r.fail({ errMsg: 'request:fail timeout' }); await assert.rejects(p, NetworkError); assert.equal(op.state, 'UNKNOWN');
p = op.submit(); await flush(); r = takePoints('POST', '/service-proposals'); assert.equal(r.header['Idempotency-Key'], key); assert.deepEqual(clone(r.data), submission);
respond(r, { type: '/problems/service-operation-in-progress', status: 409 }, 409); await assert.rejects(p, e => e.problemType === '/problems/service-operation-in-progress'); assert.equal(op.state, 'UNKNOWN');
p = op.submit(); await flush(); r = takePoints('POST', '/service-proposals'); assert.equal(r.header['Idempotency-Key'], key); respond(r, proposal, 202); await assert.rejects(p, HttpError); assert.equal(op.state, 'UNKNOWN');
p = op.submit(); await flush(); r = takePoints('POST', '/service-proposals'); respond(r, proposal, 201); assert.equal((await p).status, 'PENDING'); assert.equal(op.state, 'CONFIRMED');
p = op.submit(); await flush(); r = takePoints('GET', '/service-proposals/prop-1'); respond(r, approved); assert.equal((await p).status, 'APPROVED');
const fresh = operations.serviceProposalOperation(submission); p = fresh.submit(); await flush(); r = takePoints('POST', '/service-proposals'); assert.notEqual(r.header['Idempotency-Key'], key); respond(r, { type: '/problems/points-ineligible', status: 403 }, 403); await assert.rejects(p, e => e.statusCode === 403); assert.equal(fresh.state, 'REJECTED'); await assert.rejects(fresh.submit());
for (const [status, type] of [[400, 'points-file-unavailable'], [403, 'forbidden'], [404, 'not-found'], [409, 'service-duplicate-record'], [409, 'service-stale-version'], [429, 'rate-limited'], [503, 'points-dependency-unavailable']]) {
  p = api.createServiceProposal(submission, 'stable-key'); await flush(); r = takePoints('POST', '/service-proposals'); respond(r, { type: '/problems/' + type, status }, status, { 'Retry-After': '2' });
  await assert.rejects(p, e => e instanceof HttpError && e.statusCode === status && e.problemType === '/problems/' + type && e.retryAfterMs === 2000 && e.raw === undefined && api.pointsErrorMessage(e).length > 0);
}
p = api.createServiceProposal(submission, 'stable-key'); await flush(); r = takePoints('POST', '/service-proposals'); respond(r, {}, 401); await assert.rejects(p, AuthError); assert.equal(recoveries, 0); assert.equal(requests.length, 0);

// SOCIAL_PRACTICE proposals may claim confirmed attendance without minutes.
const practiceSubmission = { organizationId: 'org-a', category: 'SOCIAL_PRACTICE', kind: 'MISSING_RECORD', target: { kind: 'OFFLINE', title: '社会实践', date: '2026-11-20' }, description: '仅确认出席', fileIds: [] };
const practiceProposal = { ...proposal, proposalId: 'prop-2', submission: practiceSubmission };
p = api.createServiceProposal(practiceSubmission, 'practice-key'); await flush(); r = takePoints('POST', '/service-proposals');
assert.deepEqual(clone(r.data), practiceSubmission); respond(r, practiceProposal, 201);
assert.equal((await p).submission.claimedMinutes, undefined);
assert.throws(() => api.createServiceProposal({ ...practiceSubmission, claimedMinutes: 0 }, 'key'));
// Attendance-only SOCIAL_PRACTICE approval omits recognizedMinutes but always carries the record identity;
// VOLUNTEERING/DUTY_SERVICE approvals still require recognized minutes.
const practiceApproved = { ...practiceProposal, status: 'APPROVED', resolution: { ...resolution, recordId: 'record-3', recordVersion: 'v1' } };
assert.equal((await read(() => api.getMyServiceProposal('prop-2'), 'GET', '/v1/users/me/points/service-proposals/prop-2', practiceApproved)).resolution.recognizedMinutes, undefined);
assert.equal((await read(() => api.getMyServiceProposal('prop-2'), 'GET', '/v1/users/me/points/service-proposals/prop-2', { ...practiceApproved, resolution: { ...practiceApproved.resolution, recognizedMinutes: 45 } })).resolution.recognizedMinutes, 45);
for (const bad of [
  { ...approved, resolution: { ...resolution, recordId: 'record-1', recordVersion: 'v2' } },
  { ...practiceApproved, resolution: { ...resolution } },
  { ...practiceApproved, resolution: { ...practiceApproved.resolution, recognizedMinutes: 0 } },
  { ...practiceApproved, resolution: { ...practiceApproved.resolution, recordId: undefined } },
]) await badRead(() => api.getMyServiceProposal('prop-1'), 'GET', '/v1/users/me/points/service-proposals/prop-1', bad);

// Competition claims: validated bodies, echo intent, unknown-outcome recovery and close races.
assert.equal((await read(() => api.listMyCompetitionClaims(), 'GET', '/v1/users/me/points/competition-claims', cursorPage([claim]))).items[0].claimId, 'claim-1');
await badRead(() => api.listMyCompetitionClaims(), 'GET', '/v1/users/me/points/competition-claims', cursorPage([{ ...claim, personId: 'other' }]));
for (const bad of [
  { ...claimSubmission, fileIds: [] },
  { ...claimSubmission, fileIds: ['x', 'x'] },
  { ...claimSubmission, claimedAward: 'GOLD' },
  { ...claimSubmission, registeredEditionId: 'edition-1' },
  { ...claimSubmission, eventName: ' ' },
  { ...claimSubmission, description: '长'.repeat(2001) },
  { ...claimSubmission, userId: 'other' },
  { ...claimSubmission, occurredOn: '2026-13-40' },
]) assert.throws(() => api.createCompetitionClaim(bad, 'key'));
const registeredSubmission = { organizationId: 'org-a', plan: planRef, registeredEditionId: 'edition-1', claimedAward: 'PARTICIPATION', description: '参赛说明', fileIds: ['file-1'] };
assert.throws(() => api.createCompetitionClaim({ ...registeredSubmission, eventName: '手填赛事' }, 'key'));
assert.equal((await read(() => api.getMyCompetitionClaim('claim-1'), 'GET', '/v1/users/me/points/competition-claims/claim-1', claim)).status, 'PENDING');
await badRead(() => api.getMyCompetitionClaim('claim-1'), 'GET', '/v1/users/me/points/competition-claims/claim-1', { ...claim, claimId: 'other' });
p = api.createCompetitionClaim(claimSubmission, 'echo-org'); await flush(); r = takePoints('POST', '/competition-claims');
respond(r, { ...claim, submission: { ...claimSubmission, organizationId: 'other-org' } }, 201); await assert.rejects(p, HttpError);
const mutableClaim = clone(claimSubmission), cop = operations.competitionClaimOperation(mutableClaim);
mutableClaim.description = 'changed'; mutableClaim.fileIds.push('injected');
p = cop.submit(); assert.equal(cop.submit(), p); await flush(); r = takePoints('POST', '/competition-claims');
assert.deepEqual(clone(r.data), claimSubmission); const claimKey = r.header['Idempotency-Key']; assert.match(claimKey, /^[A-Za-z0-9_-]{1,128}$/);
r.fail({ errMsg: 'request:fail timeout' }); await assert.rejects(p, NetworkError); assert.equal(cop.state, 'UNKNOWN');
p = cop.submit(); await flush(); r = takePoints('POST', '/competition-claims'); assert.equal(r.header['Idempotency-Key'], claimKey); assert.deepEqual(clone(r.data), claimSubmission);
respond(r, { type: '/problems/points-state-conflict', status: 409 }, 409); await assert.rejects(p, e => e.problemType === '/problems/points-state-conflict'); assert.equal(cop.state, 'UNKNOWN');
p = cop.submit(); await flush(); r = takePoints('POST', '/competition-claims'); respond(r, claim, 201); assert.equal((await p).status, 'PENDING'); assert.equal(cop.state, 'CONFIRMED');
p = cop.submit(); await flush(); r = takePoints('GET', '/competition-claims/claim-1'); respond(r, { ...claim, status: 'APPROVED', recordId: 'record-9', decidedByUserId: 'reviewer-1', decidedAt: '2026-12-02T01:00:00Z', decisionReason: '核实通过' }); assert.equal((await p).status, 'APPROVED');
const freshClaim = operations.competitionClaimOperation(claimSubmission); p = freshClaim.submit(); await flush(); r = takePoints('POST', '/competition-claims'); assert.notEqual(r.header['Idempotency-Key'], claimKey); respond(r, { type: '/problems/points-ineligible', status: 403 }, 403); await assert.rejects(p, e => e.statusCode === 403); assert.equal(freshClaim.state, 'REJECTED'); await assert.rejects(freshClaim.submit());
const claimClosing = operations.competitionClaimCloseOperation('claim-1', { reason: '退出申报' });
p = claimClosing.submit(); await flush(); r = takePoints('POST', '/competition-claims/claim-1:close');
const claimCloseKey = r.header['Idempotency-Key']; assert.deepEqual(clone(r.data), { reason: '退出申报' });
r.fail({ errMsg: 'request:fail timeout' }); await assert.rejects(p, NetworkError); assert.equal(claimClosing.state, 'UNKNOWN');
p = claimClosing.submit(); await flush(); r = takePoints('GET', '/competition-claims/claim-1'); respond(r, claim); await flush();
r = takePoints('POST', '/competition-claims/claim-1:close'); assert.equal(r.header['Idempotency-Key'], claimCloseKey); respond(r, { ...claim, status: 'CLOSED', decidedByUserId: 'user-1', decidedAt: '2026-12-02T01:00:00Z', decisionReason: '退出申报' }); assert.equal((await p).status, 'CLOSED');
p = claimClosing.submit(); await flush(); r = takePoints('GET', '/competition-claims/claim-1'); respond(r, { ...claim, status: 'CLOSED' }); assert.equal((await p).status, 'CLOSED'); assert.equal(requests.length, 0);
const claimRace = operations.competitionClaimCloseOperation('claim-1', { reason: '主动结束' });
p = claimRace.submit(); await flush(); r = takePoints('POST', '/competition-claims/claim-1:close'); respond(r, { type: '/problems/points-state-conflict', status: 409 }, 409); await assert.rejects(p);
p = claimRace.submit(); await flush(); r = takePoints('GET', '/competition-claims/claim-1'); respond(r, { ...claim, status: 'APPROVED', recordId: 'record-9', decidedByUserId: 'reviewer-1', decidedAt: '2026-12-02T01:00:00Z', decisionReason: '核实通过' }); assert.equal((await p).status, 'APPROVED'); assert.equal(requests.length, 0);
assert.throws(() => operations.competitionClaimCloseOperation('claim-1', { reason: ' ' }));

// Personal assignments and check-in/out: server time is authoritative, each event at most once.
assert.equal((await read(() => api.listMyServiceAssignments(), 'GET', '/v1/users/me/service-assignments', cursorPage([assignment]))).items[0].session.sessionId, 'session-1');
await badRead(() => api.listMyServiceAssignments(), 'GET', '/v1/users/me/service-assignments', cursorPage([{ ...assignment, participation: { ...participation, personId: 'other' } }]));
await badRead(() => api.listMyServiceAssignments(), 'GET', '/v1/users/me/service-assignments', cursorPage([{ ...assignment, session: { ...session, itemId: 'other-item' } }]));
assert.equal((await read(() => api.getMyServiceAssignment('session-1'), 'GET', '/v1/users/me/service-assignments/session-1', assignment)).participation.state, 'ASSIGNED');
await badRead(() => api.getMyServiceAssignment('session-1'), 'GET', '/v1/users/me/service-assignments/session-1', { ...assignment, session: { ...session, sessionId: 'other' } });
const checkedIn = { ...assignment, participation: { ...participation, checkInAt: '2026-11-20T01:05:00Z', version: 'p2' } };
const checkedOut = { ...assignment, participation: { ...participation, checkInAt: '2026-11-20T01:05:00Z', checkOutAt: '2026-11-20T02:30:00Z', candidateMinutes: 85, version: 'p3' } };
const checkIn = operations.serviceAttendanceOperation('session-1', 'check-in');
p = checkIn.submit(); assert.equal(p, checkIn.submit()); await flush(); r = takeAssignments('POST', '/session-1:check-in');
const checkInKey = r.header['Idempotency-Key']; assert.equal(r.data, undefined);
r.fail({ errMsg: 'request:fail timeout' }); await assert.rejects(p, NetworkError); assert.equal(checkIn.state, 'UNKNOWN');
p = checkIn.submit(); await flush(); r = takeAssignments('GET', '/session-1'); respond(r, assignment); await flush();
r = takeAssignments('POST', '/session-1:check-in'); assert.equal(r.header['Idempotency-Key'], checkInKey); respond(r, checkedIn); assert.equal((await p).participation.checkInAt, checkedIn.participation.checkInAt);
// A recorded event confirms the intent from facts without another POST.
p = checkIn.submit(); await flush(); r = takeAssignments('GET', '/session-1'); respond(r, checkedIn); assert.equal((await p).participation.version, 'p2'); assert.equal(requests.length, 0);
const checkOut = operations.serviceAttendanceOperation('session-1', 'check-out');
p = checkOut.submit(); await flush(); r = takeAssignments('POST', '/session-1:check-out');
const checkOutKey = r.header['Idempotency-Key']; assert.notEqual(checkOutKey, checkInKey);
respond(r, checkedOut); assert.equal((await p).participation.candidateMinutes, 85);
await badRead(() => api.checkInMyService('session-1', 'no-event'), 'POST', '/v1/users/me/service-assignments/session-1:check-in', assignment);
p = api.checkOutMyService('session-1', 'window-closed'); await flush(); r = takeAssignments('POST', '/session-1:check-out');
respond(r, { type: '/problems/service-state-conflict', status: 409 }, 409); await assert.rejects(p, e => e.problemType === '/problems/service-state-conflict');
const fixedAssignment = { ...assignment, session: { ...session, attendanceRule: { mode: 'FIXED', minutes: 120 } } };
assert.equal((await read(() => api.getMyServiceAssignment('session-1'), 'GET', '/v1/users/me/service-assignments/session-1', fixedAssignment)).session.attendanceRule.minutes, 120);
await badRead(() => api.getMyServiceAssignment('session-1'), 'GET', '/v1/users/me/service-assignments/session-1', { ...assignment, session: { ...session, attendanceRule: { mode: 'CHECK_IN_OUT', startsAt: session.attendanceRule.endsAt, endsAt: session.attendanceRule.startsAt } } });

// Private POINTS files keep their dedicated upload/registration/recovery flow; binding is now proposalId.
assert.equal((await read(() => api.getMyPointFile('file-1'), 'GET', '/v1/users/me/points/files/file-1', file)).fileId, 'file-1');
await badRead(() => api.getMyPointFile('file-1'), 'GET', '/v1/users/me/points/files/file-1', { ...file, ownerUserId: 'other' });
await badRead(() => api.getMyPointFile('file-1'), 'GET', '/v1/users/me/points/files/file-1', { ...file, proposalId: 'prop-1' });
// A bound file carries exactly one binding: proposalId or competitionClaimId, never both or unbound expiry.
assert.equal((await read(() => api.getMyPointFile('file-1'), 'GET', '/v1/users/me/points/files/file-1', { ...file, unboundExpiresAt: undefined, competitionClaimId: 'claim-1' })).competitionClaimId, 'claim-1');
await badRead(() => api.getMyPointFile('file-1'), 'GET', '/v1/users/me/points/files/file-1', { ...file, competitionClaimId: 'claim-1' });
await badRead(() => api.getMyPointFile('file-1'), 'GET', '/v1/users/me/points/files/file-1', { ...file, unboundExpiresAt: undefined, proposalId: 'prop-1', competitionClaimId: 'claim-1' });
assert.equal((await read(() => api.getMyPointFileAccess('file-1'), 'GET', '/v1/users/me/points/files/file-1/access', { url: 'https://private.invalid/signed', expiresAt: at })).url, 'https://private.invalid/signed');
await badRead(() => api.getMyPointFileAccess('file-1'), 'GET', '/v1/users/me/points/files/file-1/access', { url: 'http://public.invalid/file', expiresAt: at });
for (const bad of [{ ...declaration, kind: 'VIDEO' }, { ...declaration, sizeBytes: 10485761 }, { ...declaration, kind: 'IMAGE' }, { ...declaration, url: 'https://public.invalid' }]) assert.throws(() => api.createPointFileUploadCredentials([bad], 'key'));
const upload = operations.pointFileUploadOperation(declaration, '/tmp/proof.pdf');
p = upload.upload(); assert.equal(upload.upload(), p); await flush(); r = takePoints('POST', '/file-upload-credentials'); const uploadKey = r.header['Idempotency-Key']; assert.deepEqual(clone(r.data), { files: [declaration] }); r.fail({ errMsg: 'network' }); await assert.rejects(p);
p = upload.upload(); await flush(); r = takePoints('POST', '/file-upload-credentials'); assert.equal(r.header['Idempotency-Key'], uploadKey); respond(r, credentials); await flush();
let sdk = uploads.shift(); assert.equal(sdk.method, 'PUT'); assert.equal(sdk.opts.ContentLength, 100); assert.equal(sdk.opts.Headers['x-cos-forbid-overwrite'], 'true'); assert.equal(sdk.opts.Headers['x-cos-acl'], 'private'); assert.equal(sdk.opts.Headers['Content-Type'], 'application/pdf'); assert.equal(sdk.opts.Key, credentials.objectKeys[0]);
assert.equal(requests.length, 0); sdk.cb(null, { ETag: 'etag' }); await flush(); r = takePoints('POST', '/files'); const registerKey = r.header['Idempotency-Key']; assert.notEqual(registerKey, uploadKey); assert.deepEqual(clone(r.data), { uploadId: 'upload-1', fileIndex: 0 });
r.fail({ errMsg: 'request:fail timeout' }); await assert.rejects(p);
p = upload.upload(); await flush(); r = takePoints('POST', '/files'); assert.equal(r.header['Idempotency-Key'], registerKey); assert.equal(uploads.length, 0); respond(r, file, 201); const result = await p; assert.equal(result.fileId, 'file-1'); assert.equal(result.url, undefined); assert.equal(result.fileUrl, undefined);
p = upload.upload(); await flush(); r = takePoints('GET', '/files/file-1'); respond(r, { ...file, unboundExpiresAt: undefined, proposalId: 'prop-1' }); await p;
// Lost PUT response: registration confirms the original object without a second PUT.
const lostUpload = operations.pointFileUploadOperation(declaration, '/tmp/lost.pdf');
p = lostUpload.upload(); await flush(); r = takePoints('POST', '/file-upload-credentials'); respond(r, credentials); await flush(); sdk = uploads.shift(); sdk.cb(new Error('response lost')); await assert.rejects(p);
p = lostUpload.upload(); await flush(); r = takePoints('POST', '/files'); const lostRegisterKey = r.header['Idempotency-Key'];
respond(r, { type: '/problems/points-dependency-unavailable', status: 503 }, 503); await assert.rejects(p); assert.equal(uploads.length, 0);
p = lostUpload.upload(); await flush(); r = takePoints('POST', '/files'); assert.equal(r.header['Idempotency-Key'], lostRegisterKey); respond(r, file, 201); await p; assert.equal(uploads.length, 0);
// Definite unavailable material allows only the same credential key/object and registration key.
const failedUpload = operations.pointFileUploadOperation(declaration, '/tmp/failed.pdf');
p = failedUpload.upload(); await flush(); r = takePoints('POST', '/file-upload-credentials'); const failedCredentialKey = r.header['Idempotency-Key']; respond(r, credentials); await flush(); sdk = uploads.shift(); sdk.cb(new Error('PUT failed')); await assert.rejects(p);
p = failedUpload.upload(); await flush(); r = takePoints('POST', '/files'); const failedRegisterKey = r.header['Idempotency-Key']; respond(r, { type: '/problems/points-file-unavailable', status: 400 }, 400); await flush();
r = takePoints('POST', '/file-upload-credentials'); assert.equal(r.header['Idempotency-Key'], failedCredentialKey); respond(r, credentials); await flush(); sdk = uploads.shift(); assert.equal(sdk.method, 'PUT'); assert.equal(sdk.opts.Key, credentials.objectKeys[0]); sdk.cb(null, {}); await flush(); r = takePoints('POST', '/files'); assert.equal(r.header['Idempotency-Key'], failedRegisterKey); respond(r, file, 201); await p;
// Missing/expired credentials never reach COS or registration; expiry never silently rotates the key.
const expiredUpload = operations.pointFileUploadOperation(declaration, '/tmp/expired.pdf');
p = expiredUpload.upload(); await flush(); r = takePoints('POST', '/file-upload-credentials');
const expiredKey = r.header['Idempotency-Key'];
respond(r, { ...credentials, expiredTime: 1, uploadExpiresAt: '1970-01-01T00:00:01Z' }); await assert.rejects(p, /过期/); assert.equal(uploads.length, 0);
p = expiredUpload.upload(); await flush(); r = takePoints('POST', '/file-upload-credentials'); assert.equal(r.header['Idempotency-Key'], expiredKey);
respond(r, { type: '/problems/points-upload-expired', status: 409 }, 409); await assert.rejects(p, e => e.problemType === '/problems/points-upload-expired');
p = api.createPointFileUploadCredentials([declaration], 'credential-test'); await flush(); r = takePoints('POST', '/file-upload-credentials'); respond(r, { ...credentials, objectKeys: [] }); await assert.rejects(p, HttpError);
p = api.getMyPointFileAccess('other/file'); await flush(); r = takePoints('GET', '/files/other%2Ffile/access'); respond(r, { type: '/problems/not-found', status: 404 }, 404); await assert.rejects(p, e => e.statusCode === 404 && e.raw === undefined);
// A mid-upload account change cannot register the old account's object.
const abandoned = operations.pointFileUploadOperation(declaration, '/tmp/abandoned.pdf');
p = abandoned.upload(); await flush(); r = takePoints('POST', '/file-upload-credentials'); respond(r, credentials); await flush(); sdk = uploads.shift();
identity = { id: 'other' }; watchers.forEach(f => f()); sdk.cb(null, {}); await assert.rejects(p, AuthError); assert.equal(requests.length, 0);
identity = { id: 'user-1' }; watchers.forEach(f => f());
// Account change and logout/relogin invalidate outstanding reads and reusable operation handles.
p = api.listMyPointsPlans(); await flush(); r = takePoints('GET', '/plans'); identity = { id: 'other' }; watchers.forEach(f => f()); respond(r, cursorPage([plan])); await assert.rejects(p, AuthError);
identity = { id: '' }; watchers.forEach(f => f()); identity = { id: 'user-1' }; watchers.forEach(f => f()); await assert.rejects(op.submit(), AuthError);
await assert.rejects(closing.submit(), AuthError);
await assert.rejects(checkIn.submit(), AuthError);
assert.equal(requests.length, 0); assert.equal(uploads.length, 0);
assert.ok(authCalls.every(([mode, retry]) => mode === 'required' && retry === false));
const logged = JSON.stringify(logs); for (const secret of ['test-token', 'test-sts-secret', 'test-sts-token', '服务说明', 'https://private.invalid/signed']) assert.ok(!logged.includes(secret), secret + ' leaked');
console.log('PASS unified points consumer: pinned Contracts lock, real shared HTTP + real COS adapter with synthetic wx/COS boundaries; plan/summary/entry/intake/edition/claim DTOs, proposal/record/assignment facts, cursor pagination, claim create/close idempotency, private files, account isolation. Backend/device NOT_RUN.');
