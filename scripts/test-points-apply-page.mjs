import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const at = '2026-12-01T01:00:00Z';
const assignment = {
  item: { itemId: 'item-1', organizationId: 'org-1', category: 'VOLUNTEERING', title: '社区志愿服务', status: 'ACTIVE', createdAt: at },
  session: { sessionId: 'session-1', itemId: 'item-1', title: '第一场', occurrence: { kind: 'DATE', date: '2026-11-20' }, attendanceRule: { mode: 'CHECK_IN_OUT', startsAt: '2026-11-20T01:00:00Z', endsAt: '2026-11-20T03:00:00Z' }, status: 'ACTIVE' },
  participation: { personId: 'person-1', displayName: '申请人', sessionId: 'session-1', source: 'PERSON_SELECTION', state: 'ASSIGNED', candidateMinutes: 85, version: 'p1' },
};
const issueAssignment = { ...assignment, session: { ...assignment.session, sessionId: 'session-2' }, participation: { ...assignment.participation, sessionId: 'session-2', state: 'ASSIGNED', attendanceIssue: 'MISSING_CHECK_OUT', candidateMinutes: undefined } };
const record = { recordId: 'record-1', itemId: 'item-1', itemTitle: '社区志愿服务', sessionId: 'session-1', personId: 'person-1', personDisplayName: '申请人', organizationId: 'org-1', category: 'VOLUNTEERING', occurrence: { kind: 'DATE', date: '2026-11-20' }, source: 'PARTICIPATION', state: 'EFFECTIVE', minutes: 60, version: 'v2', recognizedAt: at };
let definition, eligible = { eligible: true }, organizations = [{ organizationId: 'org-1', name: '服务端组织', membershipId: 'cycle-1' }];
let assignments = [assignment], records = [record];
let selected = [{ name: 'proof.pdf', path: '/tmp/proof.pdf', size: 100 }];
let identity = { id: 'user-1' }, failUpload = false, proposalAttempts = 0;
let failProposal = true, readError = null, deferredEligibility = null, pendingSubmit = null;
const bindings = new Set(), identities = new Set(), bodies = [], materialOperations = [], proposalOperations = [];
const redirected = [];
const clone = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const mocks = {
  '../../../services/business-subscriptions': { createBusinessSubscription: () => ({ prepare: async () => {}, request: async () => true, dispose() {}, pending: false }) },
  '../../../utils/leave-guard': { createLeaveGuard: () => Object.assign(() => {}, { resume() {} }) },
  '../../../utils/definePage': { default: d => { definition = d; } },
  '../../../utils/wx-promise': { chooseMessageFile: async () => selected },
  '../../../services/person-binding': { watchPersonBinding: fn => { bindings.add(fn); return () => bindings.delete(fn); } },
  '../../../actions/current-user': { getCurrentIdentity: () => identity, watchCurrentIdentity: fn => { identities.add(fn); return () => identities.delete(fn); } },
  '../../services/points': {
    getMyPointsEligibility: async () => { if (deferredEligibility) return deferredEligibility; if (readError) throw readError; return eligible; },
    listMyPointAcceptingOrganizations: async () => ({ items: organizations }),
    listMyServiceAssignments: async () => ({ items: clone(assignments), nextCursor: null }),
    listMyServiceRecords: async () => ({ items: clone(records), nextCursor: null }),
    fileDeclaration: value => value, pointsErrorMessage: e => e.message,
  },
  '../../services/points-operation': {
    pointFileUploadOperation: declaration => {
      const operation = { declaration, calls: 0, async upload() { this.calls++; if (failUpload) throw new Error('私有材料暂不可用'); return { fileId: 'private-' + materialOperations.indexOf(operation) }; } };
      materialOperations.push(operation); assert.ok(['PDF', 'VIDEO'].includes(declaration.kind)); return operation;
    },
    serviceProposalOperation: body => {
      bodies.push(clone(body));
      const operation = { state: 'READY', async submit() { proposalAttempts++; if (pendingSubmit) return pendingSubmit;
        if (failProposal) { this.state = 'UNKNOWN'; throw new Error('提交超时'); }
        this.state = 'CONFIRMED'; return { proposalId: 'proposal-1', status: 'PENDING', submission: clone(body) }; } };
      proposalOperations.push(operation); return operation;
    },
  },
};
const stateCode = ts.transpileModule(fs.readFileSync(path.join(root, 'subpkg_user/services/points-state.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const state = {}; vm.runInNewContext(stateCode, { exports: state }); mocks['../../services/points-state'] = state;
const code = ts.transpileModule(fs.readFileSync(path.join(root, 'subpkg_user/pages/points-apply/index.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: false } }).outputText;
vm.runInNewContext(code, { exports: {}, require: name => mocks[name], wx: { redirectTo: o => redirected.push(o), canIUse: () => true, enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {} }, Error });
function page() { const p = { ...definition, data: clone(definition.data), _materials: [], _sessionCandidates: [], _sessionView: [], _recordCandidates: [], setData(patch) { Object.assign(this.data, patch); } }; p.onLoad(); return p; }

const p = page(); await flush(); assert.equal(p.data.eligible, true); assert.equal(p.data.organizationIndex, 0);
assert.equal(p.data.sessionOptions.length, 1); assert.equal(p.data.recordOptions.length, 1);
await p.submit(); assert.equal(proposalOperations.length, 0); assert.match(p.data.feedback, /请填写/);
assert.ok(p.data.targetError); assert.ok(p.data.minutesError); assert.ok(p.data.descriptionError);
// Materials are optional for proposals; no material error blocks an otherwise valid submission.
assert.equal(p.data.materialError, '');
p.chooseSession({ detail: { value: '0' } });
assert.equal(p.data.categoryLocked, true); assert.equal(p.data.categoryLabel, '志愿服务');
assert.equal(p.data.organizationLocked, true); assert.equal(p.data.organizationIndex, 0);
assert.equal(p.data.claimedMinutes, '85', 'candidate minutes prefill the claim');
p.inputDescription({ detail: { value: '服务说明' } });
selected = [{ name: 'proof.avi', path: '/tmp/a', size: 100 }]; await p.chooseFile(); assert.equal(p.data.files.length, 0);
selected = [{ name: 'proof.pdf', path: '/tmp/a', size: 10485761 }]; await p.chooseFile(); assert.equal(p.data.files.length, 0);
selected = [{ name: 'proof.pdf', path: '/tmp/a', size: 100 }]; await p.chooseFile(); assert.equal(p.data.files.length, 1);
failUpload = true; await p.submit(); assert.equal(proposalOperations.length, 0); assert.equal(p.data.result, null);
assert.match(p.data.feedback, /材料/); failUpload = false;
const first = p.submit(), duplicate = p.submit(); await Promise.all([first, duplicate]);
assert.equal(proposalAttempts, 1); assert.equal(proposalOperations.length, 1); assert.equal(materialOperations[0].calls, 2);
assert.equal(p.data.unknown, true); assert.equal(p.data.locked, true); assert.equal(p.data.result, null);
assert.deepEqual(bodies[0], { organizationId: 'org-1', category: 'VOLUNTEERING', kind: 'MISSING_RECORD', target: { kind: 'SESSION', sessionId: 'session-1' }, claimedMinutes: 85, description: '服务说明', fileIds: ['private-0'] });
p.inputDescription({ detail: { value: '不能改' } }); p.removeFile({ currentTarget: { dataset: { index: 0 } } });
assert.equal(p.data.description, '服务说明'); assert.equal(p.data.files.length, 1);
failProposal = false; await p.submit(); assert.equal(proposalOperations.length, 1); assert.equal(materialOperations[0].calls, 2);
assert.equal(p.data.result.status, 'PENDING'); assert.equal(p.data.unknown, false); await p.submit(); assert.equal(proposalAttempts, 2);
p.openResult(); assert.match(redirected[0].url, /points-application\/index\?proposalId=proposal-1$/);
p.onUnload(); assert.equal(bindings.size, 0); assert.equal(identities.size, 0);

// DURATION_CORRECTION targets an effective record and carries its current version.
const correction = page(); await flush();
correction.chooseKind({ currentTarget: { dataset: { index: 2 } } });
assert.equal(correction.data.categoryLocked, false);
correction.chooseRecord({ detail: { value: '0' } });
assert.equal(correction.data.categoryLocked, true); assert.equal(correction.data.claimedMinutes, '60');
correction.inputDescription({ detail: { value: '更正说明' } });
failProposal = false; await correction.submit(); await flush();
assert.deepEqual(bodies.at(-1).target, { kind: 'RECORD', recordId: 'record-1', expectedVersion: 'v2' });
assert.equal(bodies.at(-1).kind, 'DURATION_CORRECTION');
correction.onUnload();

// ATTENDANCE_EXCEPTION only offers sessions with a server-reported issue.
assignments = [assignment]; const exception = page(); await flush();
exception.chooseKind({ currentTarget: { dataset: { index: 1 } } });
assert.equal(exception.data.sessionOptions.length, 0);
await exception.submit(); assert.match(exception.data.targetError, /考勤异常/);
assignments = [assignment, issueAssignment]; await exception.refresh();
assert.equal(exception.data.sessionOptions.length, 1);
exception.chooseSession({ detail: { value: '0' } });
exception.inputMinutes({ detail: { value: '30' } });
exception.inputDescription({ detail: { value: '异常核实' } });
await exception.submit(); await flush();
assert.deepEqual(bodies.at(-1).target, { kind: 'SESSION', sessionId: 'session-2' });
assert.equal(bodies.at(-1).kind, 'ATTENDANCE_EXCEPTION');
exception.onUnload(); assignments = [assignment];

// OFFLINE proposals need title/date/category/organization; no session or record is implied.
const offline = page(); await flush();
offline.chooseTargetMode({ currentTarget: { dataset: { mode: 'OFFLINE' } } });
await offline.submit(); assert.match(offline.data.targetError, /线下事项/);
offline.inputOfflineTitle({ detail: { value: '社区迎新志愿服务' } });
offline.chooseOfflineDate({ detail: { value: '2026-11-25' } });
offline.chooseCategory({ detail: { value: '1' } });
offline.inputMinutes({ detail: { value: '45' } });
offline.inputDescription({ detail: { value: '线下服务说明' } });
await offline.submit(); await flush();
assert.deepEqual(bodies.at(-1), { organizationId: 'org-1', category: 'DUTY_SERVICE', kind: 'MISSING_RECORD', target: { kind: 'OFFLINE', title: '社区迎新志愿服务', date: '2026-11-25' }, claimedMinutes: 45, description: '线下服务说明', fileIds: [] });
offline.onUnload();

// SOCIAL_PRACTICE offline proposals may claim confirmed attendance without minutes.
const practice = page(); await flush();
practice.chooseTargetMode({ currentTarget: { dataset: { mode: 'OFFLINE' } } });
practice.inputOfflineTitle({ detail: { value: '社区社会实践' } });
practice.chooseOfflineDate({ detail: { value: '2026-11-25' } });
practice.chooseCategory({ detail: { value: '2' } });
assert.equal(practice.data.minutesOptional, true);
practice.inputDescription({ detail: { value: '仅确认出席' } });
await practice.submit(); await flush();
assert.deepEqual(bodies.at(-1), { organizationId: 'org-1', category: 'SOCIAL_PRACTICE', kind: 'MISSING_RECORD', target: { kind: 'OFFLINE', title: '社区社会实践', date: '2026-11-25' }, description: '仅确认出席', fileIds: [] });
practice.onUnload();
// A SOCIAL_PRACTICE record target without minutes keeps the claim optional and prefills nothing.
records = [{ ...record, recordId: 'record-p', category: 'SOCIAL_PRACTICE', minutes: undefined }];
const practiceRecord = page(); await flush();
practiceRecord.chooseKind({ currentTarget: { dataset: { index: 2 } } });
practiceRecord.chooseRecord({ detail: { value: '0' } });
assert.equal(practiceRecord.data.minutesOptional, true); assert.equal(practiceRecord.data.categoryLabel, '社会实践');
practiceRecord.inputDescription({ detail: { value: '出席更正' } });
await practiceRecord.submit(); await flush();
assert.equal(bodies.at(-1).claimedMinutes, undefined); assert.equal(bodies.at(-1).category, 'SOCIAL_PRACTICE');
practiceRecord.onUnload(); records = [record];
// VOLUNTEERING/DUTY_SERVICE still require minutes even though the wire field is optional.
const requiredMinutes = page(); await flush();
requiredMinutes.chooseTargetMode({ currentTarget: { dataset: { mode: 'OFFLINE' } } });
requiredMinutes.inputOfflineTitle({ detail: { value: '值班' } });
requiredMinutes.chooseOfflineDate({ detail: { value: '2026-11-25' } });
requiredMinutes.chooseCategory({ detail: { value: '1' } });
assert.equal(requiredMinutes.data.minutesOptional, false);
requiredMinutes.inputDescription({ detail: { value: '说明' } });
await requiredMinutes.submit(); assert.match(requiredMinutes.data.minutesError, /请填写/);
requiredMinutes.onUnload();

// A target whose original organization is not an accepting candidate cannot be submitted.
assignments = [{ ...assignment, item: { ...assignment.item, organizationId: 'org-gone' } }];
const mismatch = page(); await flush();
mismatch.chooseSession({ detail: { value: '0' } });
assert.equal(mismatch.data.organizationIndex, -1); assert.match(mismatch.data.organizationError, /受理候选/);
mismatch.inputDescription({ detail: { value: '说明' } });
const operationsBefore = proposalOperations.length;
await mismatch.submit(); assert.equal(proposalOperations.length, operationsBefore);
assert.match(mismatch.data.organizationError, /受理组织/);
mismatch.onUnload(); assignments = [assignment];

// Invalid minutes never reach the operation handle.
const minutes = page(); await flush();
minutes.chooseSession({ detail: { value: '0' } });
minutes.inputDescription({ detail: { value: '说明' } });
minutes.inputMinutes({ detail: { value: '0' } });
await minutes.submit(); assert.match(minutes.data.minutesError, /整数/);
minutes.inputMinutes({ detail: { value: '12.5' } });
await minutes.submit(); assert.match(minutes.data.minutesError, /整数/);
minutes.onUnload();

organizations = [organizations[0], { organizationId: 'org-2', name: '另一服务端组织', membershipId: 'cycle-2' }];
const multiple = page(); await flush(); assert.equal(multiple.data.organizationIndex, -1);
multiple.chooseTargetMode({ currentTarget: { dataset: { mode: 'OFFLINE' } } });
multiple.chooseOrganization({ detail: { value: '1' } }); assert.equal(multiple.data.organizationIndex, 1);
multiple.inputOfflineTitle({ detail: { value: '保留草稿' } }); organizations = [organizations[0]]; await multiple.refresh();
assert.equal(multiple.data.organizations.length, 1); assert.equal(multiple.data.organizationIndex, 0); assert.equal(multiple.data.offlineTitle, '保留草稿');
multiple.onUnload(); organizations = []; const empty = page(); await flush(); assert.equal(empty.data.eligible, false); assert.match(empty.data.notice, /组织/); empty.onUnload();
eligible = { eligible: false, reason: 'NO_BINDING' }; const unbound = page(); await flush(); assert.equal(unbound.data.eligible, false); assert.match(unbound.data.notice, /关联/); unbound.onUnload();
eligible = { eligible: true }; readError = new Error('资格不可确认'); const failed = page(); await flush(); assert.equal(failed.data.eligible, false); assert.match(failed.data.error, /资格/); failed.onUnload(); readError = null;
let resolve; deferredEligibility = new Promise(r => { resolve = r; }); const stale = page(); stale.onUnload(); resolve({ eligible: true }); await flush(); assert.equal(stale.data.eligible, false); deferredEligibility = null;
organizations = [{ organizationId: 'org-1', name: '服务端组织', membershipId: 'cycle-1' }]; const changed = page(); await flush();
changed.inputOfflineTitle({ detail: { value: '旧人员草稿' } }); for (const fn of bindings) fn(); await flush(); assert.equal(changed.data.offlineTitle, ''); assert.equal(changed.data.files.length, 0);
identity = { id: 'other' }; for (const fn of identities) fn(); await flush(); assert.equal(changed.data.offlineTitle, ''); changed.onUnload();
selected = [{ name: 'proof.mp4', path: '/tmp/proof.mp4', size: 10485760 }]; const video = page(); await flush(); await video.chooseFile(); assert.equal(video.data.files.length, 1); assert.equal(materialOperations.at(-1).declaration.kind, 'VIDEO'); assert.equal(materialOperations.at(-1).declaration.contentType, 'video/mp4'); video.onUnload();
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'))); assert.ok(app.subPackages.find(p => p.root === 'subpkg_user').pages.includes('pages/points-apply/index'));
const meTemplate = fs.readFileSync(path.join(root, 'pages/me/me.wxml'), 'utf8');
const meSource = fs.readFileSync(path.join(root, 'pages/me/me.ts'), 'utf8');
assert.match(meTemplate, /wx:for="{{functionEntries}}"/);
assert.match(meSource, /key: 'points',\s*label: '我的积分',[\s\S]*?url: '\/subpkg_user\/pages\/person-points\/index',/);
assert.doesNotMatch(meSource, /pages\/points-(apply|applications)\/index/);
const ledgerTemplate = fs.readFileSync(path.join(root, 'subpkg_user/pages/person-points/index.wxml'), 'utf8');
assert.match(ledgerTemplate, /url="\/subpkg_user\/pages\/points-apply\/index"/);
assert.match(ledgerTemplate, /url="\/subpkg_user\/pages\/points-applications\/index"/);
assert.match(ledgerTemplate, /url="\/subpkg_user\/pages\/service-assignments\/index"/);
const applicationsTemplate = fs.readFileSync(path.join(root, 'subpkg_user/pages/points-applications/index.wxml'), 'utf8');
assert.doesNotMatch(applicationsTemplate, /url="\/subpkg_user\/pages\/person-points\/index"/);
console.log('PASS service proposal Page: native entry, eligibility/org states, kind/target derivation, record version capture, private material mapping, upload failure, duplicate submit, UNKNOWN handle reuse, success, unload and binding/account invalidation. Node simulation only.');

organizations = [{ organizationId: 'one', name: '一' }, { organizationId: 'two', name: '二' }];
const stableOrganization = page(); await flush();
stableOrganization.chooseTargetMode({ currentTarget: { dataset: { mode: 'OFFLINE' } } });
stableOrganization.chooseOrganization({ detail: { value: '1' } });
organizations = [organizations[1], organizations[0]]; await stableOrganization.refresh();
assert.equal(stableOrganization.data.organizations[stableOrganization.data.organizationIndex].organizationId, 'two');
stableOrganization.onUnload();
console.log('PASS eligibility refresh preserves organization identity across reordering');
