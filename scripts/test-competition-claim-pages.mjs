import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const at = '2026-12-01T01:00:00Z';
const requests = [], navigations = [], redirected = [], downloads = [], opened = [], removed = [], listeners = new Set();
const clone = v => JSON.parse(JSON.stringify(v));
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const request = (kind, args) => new Promise((resolve, reject) => requests.push({ kind, args, resolve, reject }));
const take = kind => { const index = requests.findIndex(r => r.kind === kind); assert.ok(index >= 0, 'Missing ' + kind); return requests.splice(index, 1)[0]; };
const planRef = { planId: 'plan-1', revisionId: 'rev-1' };
const intakeOption = { project: 'COMPETITION', organizationId: 'org-1', plan: planRef, title: '竞赛申报', intake: 'COMPETITION_CLAIM', evidenceRequirements: '获奖证书或参赛证明', acceptedEventTypes: ['学科竞赛'] };
const edition = { editionId: 'edition-1', organizationId: 'org-1', name: '程序设计竞赛', organizer: '校团委', edition: '2026 第十届' };
const claimSubmission = { organizationId: 'org-1', plan: planRef, registeredEditionId: 'edition-1', claimedAward: 'SCHOOL', description: '获奖说明', fileIds: ['private-0'] };
const claim = (id, status = 'PENDING') => ({
  claimId: id, version: 'c1', personId: 'person-1', submittedUserId: 'user-1', submittedBindingId: 'binding-1',
  membershipId: 'cycle-1', submittedAt: at, submission: clone(claimSubmission), status,
  ...(status === 'PENDING' ? {} : { decidedByUserId: status === 'CLOSED' ? 'user-1' : 'reviewer-1', decidedAt: '2026-12-02T01:00:00Z', decisionReason: status === 'APPROVED' ? '核实通过' : status === 'REJECTED' ? '证明不足' : '结束申报', ...(status === 'APPROVED' ? { recordId: 'record-9' } : {}) }),
});
let eligible = { eligible: true }, organizations = [{ organizationId: 'org-1', name: '服务端组织', membershipId: 'cycle-1' }];
let editionsFail = false, instantEditions = false;
let identity = { id: 'user-1' }, selected = [{ name: 'proof.pdf', path: '/tmp/proof.pdf', size: 100 }];
let failUpload = false, failClaim = true, closeConfirmed = true, metadataFailure = false, metadataForeign = false;
const bodies = [], claimOperations = [], closeOperations = [], materialOperations = [];
const wx = {
  navigateTo: o => navigations.push(o), redirectTo: o => redirected.push(o), canIUse: () => true,
  getFileSystemManager: () => ({ unlink: o => removed.push(o.filePath) }),
  openDocument: o => { opened.push(o); o.success(); },
  stopPullDownRefresh() {}, enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {},
};
const api = {
  getMyPointsEligibility: async () => eligible,
  listMyPointAcceptingOrganizations: async () => ({ items: organizations }),
  listMyPointsIntakeOptions: (org, q) => request('intake', { org, ...q }),
  listClaimableCompetitionEditions: (org, q) => instantEditions ? Promise.resolve({ items: [edition], nextCursor: null }) : editionsFail ? Promise.reject(new Error('赛事列表暂不可读取')) : request('editions', { org, ...q }),
  getMyCompetitionClaim: id => request('detail', id),
  getMyPointFile: async fileId => {
    if (metadataFailure) throw new Error('No material access');
    return { fileId, fileName: '证明.pdf', competitionClaimId: metadataForeign ? 'other' : 'claim-1', kind: 'PDF', contentType: 'application/pdf' };
  },
  getMyPointFileAccess: id => request('access', id),
  fileDeclaration: value => value,
  pointId: id => { if (typeof id !== 'string' || !id.length) throw new Error('Bad id'); return id; },
  pointsErrorMessage: e => e.message,
};
const errors = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'utils/error.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: errors });
const state = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'subpkg_user/services/points-state.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: state });
const mocks = {
  '../../../utils/error': errors,
  '../../../services/business-subscriptions': { createBusinessSubscription: () => ({ prepare: async () => {}, request: async () => true, dispose() {}, pending: false }) },
  '../../../utils/leave-guard': { createLeaveGuard: () => Object.assign(() => {}, { resume() {} }) },
  '../../../utils/wx-promise': {
    chooseMessageFile: async () => clone(selected),
    wxDownloadFile: o => new Promise((resolve, reject) => downloads.push({ options: o, resolve, reject })),
    wxPreviewImage: async o => opened.push(o),
    wxShowModal: async () => ({ confirm: closeConfirmed }),
  },
  '../../../services/person-binding': { watchPersonBinding: fn => { listeners.add(fn); return () => listeners.delete(fn); } },
  '../../../actions/current-user': { getCurrentIdentity: () => identity, watchCurrentIdentity: fn => { listeners.add(fn); return () => listeners.delete(fn); } },
  '../../services/points': api,
  '../../services/points-state': state,
  '../../services/points-operation': {
    pointFileUploadOperation: declaration => {
      const operation = { declaration, calls: 0, async upload() { this.calls++; if (failUpload) throw new Error('私有材料暂不可用'); return { fileId: 'private-' + materialOperations.indexOf(operation) }; } };
      materialOperations.push(operation); return operation;
    },
    competitionClaimOperation: body => {
      bodies.push(clone(body));
      const operation = { state: 'READY', async submit() { if (failClaim) { this.state = 'UNKNOWN'; throw new Error('提交超时'); } this.state = 'CONFIRMED'; return claim('claim-1'); } };
      claimOperations.push(operation); return operation;
    },
    competitionClaimCloseOperation: (id, body) => {
      const operation = { id, body: clone(body), state: 'READY', async submit() { this.state = 'SUBMITTING'; try { const result = await request('close', { id, body }); this.state = 'CONFIRMED'; return result; } catch (e) { this.state = 'UNKNOWN'; throw e; } } };
      closeOperations.push(operation); return operation;
    },
  },
};
function load(relative) {
  let definition;
  const source = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: false } }).outputText;
  vm.runInNewContext(source, { exports: {}, wx, Error, require: name => name === '../../../utils/definePage' ? { default: d => { definition = d; } } : mocks[name] });
  return definition;
}
function page(definition, query = {}) { const p = { ...definition, data: clone(definition.data), _materials: [], _intakeOptions: [], _editions: [], setData(patch) { Object.assign(this.data, patch); } }; p.onLoad(query); p.onShow(); return p; }

// Form: eligibility, organization-scoped intake options and registered editions.
const formDefinition = load('subpkg_user/pages/competition-claim/index.ts');
const form = page(formDefinition); await flush();
assert.equal(form.data.eligible, true); assert.equal(form.data.organizationIndex, 0);
let r = take('intake'); assert.equal(r.args.org, 'org-1');
r.resolve({ items: [intakeOption, { ...intakeOption, project: 'VOLUNTEERING', intake: 'SERVICE_PROPOSAL', title: '时长提议' }], nextCursor: null }); await flush();
assert.equal(form.data.intakeOptions.length, 1, 'only COMPETITION_CLAIM intake options are offered');
assert.equal(form.data.intakeIndex, 0, 'a single competition option is preselected');
assert.match(form.data.evidenceText, /获奖证书/);
r = take('editions'); r.resolve({ items: [edition], nextCursor: null }); await flush();
assert.equal(form.data.editionOptions.length, 1);
// Validation: award, description and at least one material are required.
await form.submit(); assert.equal(claimOperations.length, 0); assert.match(form.data.feedback, /请填写/);
assert.ok(form.data.awardError); assert.ok(form.data.descriptionError); assert.ok(form.data.materialError);
form.chooseAward({ detail: { value: '1' } });
form.chooseEdition({ detail: { value: '0' } });
form.inputDescription({ detail: { value: '获奖说明' } });
await form.submit(); assert.match(form.data.materialError, /至少需要 1 份/);
await form.chooseFile(); assert.equal(form.data.files.length, 1);
failUpload = true; await form.submit(); assert.equal(claimOperations.length, 0); assert.match(form.data.feedback, /材料/); failUpload = false;
const first = form.submit(), duplicate = form.submit(); await Promise.all([first, duplicate]);
assert.equal(claimOperations.length, 1); assert.equal(form.data.unknown, true); assert.equal(form.data.locked, true);
assert.deepEqual(bodies[0], { organizationId: 'org-1', plan: planRef, claimedAward: 'SCHOOL', description: '获奖说明', fileIds: ['private-0'], registeredEditionId: 'edition-1' });
form.inputDescription({ detail: { value: '不能改' } }); assert.equal(form.data.description, '获奖说明');
failClaim = false; await form.submit(); assert.equal(claimOperations.length, 1);
assert.equal(form.data.result.status, 'PENDING'); assert.equal(form.data.resultAwardLabel, '校级获奖'); assert.equal(form.data.unknown, false);
form.openResult(); assert.match(redirected[0].url, /competition-claim-detail\/index\?claimId=claim-1$/);
form.onUnload();

// Manual edition mode requires name/organizer/edition and never mixes registeredEditionId.
const manual = page(formDefinition); await flush();
take('intake').resolve({ items: [intakeOption], nextCursor: null }); await flush();
take('editions').resolve({ items: [edition], nextCursor: null }); await flush();
manual.switchEditionMode({ currentTarget: { dataset: { mode: 'MANUAL' } } });
manual.chooseAward({ detail: { value: '0' } });
manual.inputDescription({ detail: { value: '参赛说明' } });
await manual.chooseFile();
await manual.submit(); assert.match(manual.data.manualError, /赛事名称、主办方和届次/);
manual.inputEventName({ detail: { value: '数学建模竞赛' } });
manual.inputOrganizer({ detail: { value: '教务处' } });
manual.inputEdition({ detail: { value: '2026 第十五届' } });
manual.inputDiscipline({ detail: { value: '本科组' } });
manual.chooseOccurredOn({ detail: { value: '2026-11-20' } });
manual.inputEventType({ detail: { value: '学科竞赛' } });
failClaim = false; await manual.submit(); await flush();
assert.deepEqual(bodies.at(-1), { organizationId: 'org-1', plan: planRef, claimedAward: 'PARTICIPATION', description: '参赛说明', fileIds: ['private-1'], eventName: '数学建模竞赛', organizer: '教务处', edition: '2026 第十五届', discipline: '本科组', occurredOn: '2026-11-20', eventType: '学科竞赛' });
manual.onUnload();

// A failed edition read never blocks manual entry; no competition intake is an honest notice.
editionsFail = true;
const fallback = page(formDefinition); await flush();
take('intake').resolve({ items: [intakeOption], nextCursor: null }); await flush();
assert.match(fallback.data.editionsError, /手填/);
fallback.onUnload(); editionsFail = false;
const noIntake = page(formDefinition); await flush();
take('intake').resolve({ items: [{ ...intakeOption, intake: 'SERVICE_PROPOSAL', project: 'VOLUNTEERING' }], nextCursor: null }); await flush();
assert.equal(noIntake.data.intakeEmpty, true); assert.equal(noIntake.data.intakeIndex, -1);
noIntake.onUnload();
// Binding/account change clears the draft and the unresolved intent.
failClaim = true;
const changed = page(formDefinition); await flush();
take('intake').resolve({ items: [intakeOption], nextCursor: null }); await flush();
take('editions').resolve({ items: [edition], nextCursor: null }); await flush();
changed.chooseAward({ detail: { value: '1' } }); changed.chooseEdition({ detail: { value: '0' } }); changed.inputDescription({ detail: { value: '旧人员草稿' } });
await changed.chooseFile(); await changed.submit(); assert.equal(changed.data.unknown, true);
for (const fn of listeners) fn(); await flush();
assert.equal(changed.data.description, ''); assert.equal(changed.data.files.length, 0); assert.equal(changed.data.unknown, false);
take('intake').resolve({ items: [intakeOption], nextCursor: null }); await flush();
take('editions').resolve({ items: [edition], nextCursor: null }); await flush();
changed.onUnload();

// Detail: status facts, claim-bound materials, best-effort edition name and close lifecycle.
instantEditions = true;
let pending;
const detailDefinition = load('subpkg_user/pages/competition-claim-detail/index.ts');
const invalid = page(detailDefinition); assert.match(invalid.data.error, /标识无效/); assert.equal(requests.length, 0); invalid.onUnload();
const detail = page(detailDefinition, { claimId: 'claim-1' });
r = take('detail'); assert.equal(r.args, 'claim-1');
r.resolve(claim('claim-1', 'APPROVED')); await flush();
assert.equal(detail.data.statusLabel, '已通过');
assert.equal(detail.data.detail.awardLabel, '校级获奖');
assert.equal(detail.data.eventTitle, '程序设计竞赛', 'registered edition name resolves best effort');
assert.equal(detail.data.materials[0].available, true); assert.equal(detail.data.materials[0].fileType, 'pdf');
assert.equal(detail.data.canClose, false);
// A foreign or failed material read never hides the claim.
metadataForeign = true; pending = detail.refresh(); r = take('detail'); r.resolve(claim('claim-1')); await pending;
assert.equal(detail.data.materials[0].available, false); metadataForeign = false;
metadataFailure = true; pending = detail.refresh(); r = take('detail'); r.resolve(claim('claim-1')); await pending;
assert.ok(detail.data.detail); assert.equal(detail.data.materials[0].available, false); metadataFailure = false;
// Restore available materials before the preview flow.
pending = detail.refresh(); r = take('detail'); r.resolve(claim('claim-1')); await pending;
assert.equal(detail.data.materials[0].available, true);
// Signed preview uses no bearer and cleans temporary files.
pending = detail.preview({ currentTarget: { dataset: { id: 'private-0' } } }); r = take('access');
r.resolve({ url: 'https://private.invalid/object?signed-secret', expiresAt: '2099-01-01T00:00:00Z' }); await flush();
const download = downloads.shift(); assert.equal(download.options.header.Authorization, undefined);
assert.ok(!JSON.stringify(detail.data).includes('signed-secret'));
download.resolve({ statusCode: 200, tempFilePath: '/tmp/private-proof' }); await pending;
assert.equal(opened.at(-1).fileType, 'pdf'); assert.equal(opened.at(-1).showMenu, false);
detail.onHide(); assert.ok(detail.data.detail); detail.onShow(); assert.ok(removed.includes('/tmp/private-proof'));
r = take('detail'); r.resolve(claim('claim-1')); await flush();
// Closing: reason required, native confirmation, unknown recovery and review race.
assert.equal(detail.data.canClose, true);
await detail.closeClaim(); assert.match(detail.data.closeFeedback, /理由/); assert.equal(closeOperations.length, 0);
detail.inputCloseReason({ detail: { value: '原周期失效' } });
closeConfirmed = false; await detail.closeClaim(); assert.equal(closeOperations.length, 0); assert.equal(detail.data.closeReason, '原周期失效');
closeConfirmed = true; pending = detail.closeClaim(); const dup = detail.closeClaim(); await flush();
r = take('close'); assert.equal(r.args.body.reason, '原周期失效');
r.reject(new Error('timeout')); await Promise.all([pending, dup]); assert.equal(detail.data.closeUnknown, true);
detail.inputCloseReason({ detail: { value: '不能改' } }); assert.equal(detail.data.closeReason, '原周期失效');
pending = detail.closeClaim(); r = take('close'); assert.equal(closeOperations.length, 1);
r.resolve(claim('claim-1', 'APPROVED')); await pending;
assert.equal(detail.data.statusLabel, '已通过'); assert.match(detail.data.closeFeedback, /未结束/); assert.equal(detail.data.canClose, false);
pending = detail.refresh(); r = take('detail'); r.resolve(claim('claim-1')); await pending;
detail.inputCloseReason({ detail: { value: '结束申报' } }); pending = detail.closeClaim(); await flush();
r = take('close'); r.resolve(claim('claim-1', 'CLOSED')); await pending;
assert.equal(detail.data.statusLabel, '本人已结束'); assert.equal(detail.data.closeUnknown, false);
// Binding change discards the intent and late results.
pending = detail.refresh(); r = take('detail'); r.resolve(claim('claim-1')); await pending;
detail.inputCloseReason({ detail: { value: '旧人员理由' } }); pending = detail.closeClaim(); await flush();
const oldClose = take('close');
for (const fn of listeners) fn(); r = take('detail'); r.resolve(claim('claim-1')); await flush();
oldClose.resolve(claim('claim-1', 'CLOSED')); await pending;
assert.equal(detail.data.detail.status, 'PENDING'); assert.equal(detail.data.closeReason, '');
detail.onUnload();
assert.equal(requests.length, 0); assert.equal(downloads.length, 0);
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'))), routes = app.subPackages.find(p => p.root === 'subpkg_user').pages;
for (const route of ['competition-claim', 'competition-claim-detail']) {
  assert.ok(routes.includes('pages/' + route + '/index'));
  for (const ext of ['ts', 'json', 'wxml', 'wxss']) assert.ok(fs.existsSync(path.join(root, 'subpkg_user/pages', route, 'index.' + ext)));
}
console.log('PASS competition claim Pages: organization-scoped intake/editions, registered/manual bodies, required materials, UNKNOWN handle reuse, claim-bound private preview, close reason/confirmation/recovery/review race, binding cleanup. Node simulation; Backend/device NOT_RUN.');
