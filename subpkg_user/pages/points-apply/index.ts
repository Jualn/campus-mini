import { createBusinessSubscription } from '../../../services/business-subscriptions';
import { createLeaveGuard } from '../../../utils/leave-guard';
import definePage from '../../../utils/definePage';
import { chooseMessageFile } from '../../../utils/wx-promise';
import { watchPersonBinding } from '../../../services/person-binding';
import {
  pointMaterialView,
  pointStatusTone,
  pointSubmissionView,
  serviceCategoryLabel,
  serviceOccurrenceText,
  serviceProposalKindLabel,
  serviceProposalView,
} from '../../services/points-state';
import { getCurrentIdentity, watchCurrentIdentity } from '../../../actions/current-user';
import {
  getMyPointsEligibility,
  listMyPointAcceptingOrganizations,
  listMyServiceAssignments,
  listMyServiceRecords,
  fileDeclaration,
  pointsErrorMessage,
  type FileDeclaration,
  type AcceptingOrganization,
  type ProposalKind,
  type ServiceCategory,
  type ServiceProposal,
} from '../../services/points';
import {
  serviceProposalOperation,
  pointFileUploadOperation,
} from '../../services/points-operation';

interface Material {
  key: number;
  name: string;
  typeLabel: string;
  status: string;
  fileId: string;
  operation: ReturnType<typeof pointFileUploadOperation>;
}
interface SessionCandidate {
  sessionId: string;
  label: string;
  organizationId: string;
  category: ServiceCategory;
  minutesHint: number | null;
  state: 'ASSIGNED' | 'ABSENT';
  hasIssue: boolean;
}
interface RecordCandidate {
  recordId: string;
  label: string;
  organizationId: string;
  category: ServiceCategory;
  version: string;
  minutesHint: number | null;
}
const formats: Partial<Record<string, Pick<FileDeclaration, 'kind' | 'contentType'>>> = {
  mp4: { kind: 'VIDEO', contentType: 'video/mp4' },
  jpg: { kind: 'IMAGE', contentType: 'image/jpeg' },
  jpeg: { kind: 'IMAGE', contentType: 'image/jpeg' },
  png: { kind: 'IMAGE', contentType: 'image/png' },
  webp: { kind: 'IMAGE', contentType: 'image/webp' },
  pdf: { kind: 'PDF', contentType: 'application/pdf' },
  doc: { kind: 'WORD', contentType: 'application/msword' },
  docx: {
    kind: 'WORD',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
};
const reasons: Record<string, string> = {
  NO_BINDING: '请先关联人员档案后再提议',
  PERSON_UNAVAILABLE: '人员档案当前不可用，请联系管理员核实',
  BUSINESS_STAGE_INELIGIBLE: '当前业务阶段不具备时长提议资格',
  ACCOUNT_UNAVAILABLE: '当前账号不可提议',
  NO_ACCEPTING_ORGANIZATION: '当前没有可受理的组织，请联系管理员核实',
};
const kinds: ProposalKind[] = ['MISSING_RECORD', 'ATTENDANCE_EXCEPTION', 'DURATION_CORRECTION'];
const categories: ServiceCategory[] = ['VOLUNTEERING', 'DUTY_SERVICE', 'SOCIAL_PRACTICE'];

definePage({
  _leaveGuard: null as ReturnType<typeof createLeaveGuard> | null,
  _generation: 0,
  _alive: true,
  _owner: '',
  _off: null as (() => void) | null,
  _offBinding: null as (() => void) | null,
  _materials: [] as Material[],
  _fileSequence: 0,
  _sessionCandidates: [] as SessionCandidate[],
  _sessionView: [] as SessionCandidate[],
  _recordCandidates: [] as RecordCandidate[],
  _operation: null as ReturnType<typeof serviceProposalOperation> | null,
  _businessSubscription: null as ReturnType<typeof createBusinessSubscription> | null,
  data: {
    loading: true,
    error: '',
    eligible: false,
    notice: '',
    organizations: [] as AcceptingOrganization[],
    organizationIndex: -1,
    organizationLocked: false,
    organizationError: '',
    kinds: kinds.map(serviceProposalKindLabel),
    kindIndex: 0,
    targetMode: 'SESSION',
    sessionOptions: [] as string[],
    sessionIndex: -1,
    sessionTruncated: false,
    recordOptions: [] as string[],
    recordIndex: -1,
    recordTruncated: false,
    offlineTitle: '',
    offlineTitleLength: 0,
    offlineTitleError: '',
    offlineDate: '',
    categories: categories.map(serviceCategoryLabel),
    categoryIndex: -1,
    categoryLocked: false,
    categoryLabel: '',
    targetError: '',
    claimedMinutes: '',
    minutesOptional: false,
    minutesError: '',
    description: '',
    descriptionLength: 0,
    descriptionError: '',
    files: [] as { key: number; name: string; typeLabel: string; status: string }[],
    materialError: '',
    selecting: false,
    submitting: false,
    locked: false,
    unknown: false,
    feedback: '',
    result: null as ServiceProposal | null,
    resultKindLabel: '',
    resultStatusLabel: '',
    resultStatusTone: 'warning',
  },
  onLoad() {
    this._leaveGuard = createLeaveGuard();
    this._alive = true;
    this._businessSubscription = createBusinessSubscription(() => this._alive);
    this._owner = getCurrentIdentity().id;
    const reset = () => {
      this._leaveGuard?.(false);
      ++this._generation;
      this._operation = null;
      this._materials = [];
      this._sessionCandidates = [];
      this._sessionView = [];
      this._recordCandidates = [];
      this.setData({
        kindIndex: 0,
        targetMode: 'SESSION',
        sessionOptions: [],
        sessionIndex: -1,
        sessionTruncated: false,
        recordOptions: [],
        recordIndex: -1,
        recordTruncated: false,
        offlineTitle: '',
        offlineTitleLength: 0,
        offlineTitleError: '',
        offlineDate: '',
        categoryIndex: -1,
        categoryLocked: false,
        categoryLabel: '',
        targetError: '',
        claimedMinutes: '',
        minutesOptional: false,
        minutesError: '',
        description: '',
        descriptionLength: 0,
        descriptionError: '',
        organizationError: '',
        organizationLocked: false,
        files: [],
        materialError: '',
        organizations: [],
        organizationIndex: -1,
        eligible: false,
        locked: false,
        unknown: false,
        submitting: false,
        selecting: false,
        result: null,
        resultKindLabel: '',
        resultStatusLabel: '',
        resultStatusTone: 'warning',
        feedback: '账号或人员绑定已变化，请重新查询提议资格',
      });
      void this.refresh();
    };
    this._offBinding = watchPersonBinding(reset);
    this._off = watchCurrentIdentity(() => {
      if (this._owner !== getCurrentIdentity().id) {
        this._owner = getCurrentIdentity().id;
        reset();
      }
    });
    void this.refresh();
  },
  onShow() {
    void this._businessSubscription?.prepare('POINTS_APPLY');
    this._leaveGuard?.resume();
  },
  onUnload() {
    this._businessSubscription?.dispose();
    this._alive = false;
    ++this._generation;
    this._off?.();
    this._offBinding?.();
    this._materials = [];
    this._operation = null;
  },
  current(generation: number): boolean {
    return this._alive && generation === this._generation;
  },
  async refresh() {
    if (this.data.submitting || this.data.locked) return;
    const selectedId = this.data.organizations[this.data.organizationIndex]?.organizationId;
    const generation = ++this._generation;
    this.setData({
      loading: true,
      error: '',
      eligible: false,
      notice: '',
      organizations: [],
      organizationIndex: -1,
    });
    try {
      const eligibility = await getMyPointsEligibility();
      if (!this.current(generation)) return;
      if (!eligibility.eligible) {
        this.setData({ notice: reasons[eligibility.reason] });
        return;
      }
      const [organizations, assignments, records] = await Promise.all([
        listMyPointAcceptingOrganizations(),
        listMyServiceAssignments({ limit: 100 }),
        listMyServiceRecords({ limit: 100 }),
      ]);
      if (!this.current(generation)) return;
      // Candidates are presentation only; the server re-verifies ownership, state and duplicates.
      this._sessionCandidates = assignments.items
        .filter(
          (assignment) =>
            assignment.item.status === 'ACTIVE' &&
            assignment.session.status === 'ACTIVE' &&
            (assignment.participation.state === 'ASSIGNED' ||
              assignment.participation.state === 'ABSENT'),
        )
        .map((assignment) => ({
          sessionId: assignment.session.sessionId,
          label: `${assignment.item.title} · ${assignment.session.title}（${serviceOccurrenceText(assignment.session.occurrence)}）`,
          organizationId: assignment.item.organizationId,
          category: assignment.item.category,
          minutesHint:
            assignment.participation.candidateMinutes ??
            (assignment.session.attendanceRule.mode === 'FIXED'
              ? assignment.session.attendanceRule.minutes
              : null),
          state: assignment.participation.state as 'ASSIGNED' | 'ABSENT',
          hasIssue: !!assignment.participation.attendanceIssue,
        }));
      this._recordCandidates = records.items
        .filter((record) => record.state === 'EFFECTIVE')
        .map((record) => ({
          recordId: record.recordId,
          label: `${record.itemTitle}（${serviceOccurrenceText(record.occurrence)} · ${record.minutes === undefined ? '—' : String(record.minutes)} 分钟）`,
          organizationId: record.organizationId,
          category: record.category,
          version: record.version,
          minutesHint: record.minutes ?? null,
        }));
      const view = pointSubmissionView(eligibility, organizations);
      this.setData({
        eligible: view.showApply,
        organizations: organizations.items,
        organizationIndex: organizations.items.some((o) => o.organizationId === selectedId)
          ? organizations.items.findIndex((o) => o.organizationId === selectedId)
          : organizations.items.length === 1
            ? 0
            : -1,
        sessionTruncated: !!assignments.nextCursor,
        recordOptions: this._recordCandidates.map((candidate) => candidate.label),
        recordTruncated: !!records.nextCursor,
        notice: organizations.items.length ? '' : reasons.NO_ACCEPTING_ORGANIZATION,
      });
      this.syncTarget();
    } catch (error) {
      if (this.current(generation)) this.setData({ error: pointsErrorMessage(error) });
    } finally {
      if (this.current(generation)) this.setData({ loading: false });
    }
  },
  // Derived facts: a SESSION/RECORD target fixes its original organization and category.
  syncTarget() {
    const kind = kinds[this.data.kindIndex];
    this._sessionView =
      kind === 'ATTENDANCE_EXCEPTION'
        ? this._sessionCandidates.filter((candidate) => candidate.hasIssue)
        : this._sessionCandidates;
    const candidate =
      kind === 'DURATION_CORRECTION'
        ? this._recordCandidates[this.data.recordIndex]
        : this.data.targetMode === 'SESSION' || kind === 'ATTENDANCE_EXCEPTION'
          ? this._sessionView[this.data.sessionIndex]
          : undefined;
    this.setData({ sessionOptions: this._sessionView.map((item) => item.label) });
    if (candidate) {
      const organizationIndex = this.data.organizations.findIndex(
        (item) => item.organizationId === candidate.organizationId,
      );
      this.setData({
        categoryLocked: true,
        categoryLabel: serviceCategoryLabel(candidate.category),
        organizationLocked: true,
        organizationIndex,
        organizationError:
          organizationIndex < 0 ? '目标原组织不在当前受理候选中，请改选其他目标或线下事项' : '',
        claimedMinutes:
          candidate.minutesHint !== null ? String(candidate.minutesHint) : this.data.claimedMinutes,
        minutesOptional: candidate.category === 'SOCIAL_PRACTICE',
        targetError: '',
      });
      return;
    }
    this.setData({
      categoryLocked: false,
      categoryLabel: '',
      organizationLocked: false,
      organizationError: '',
      minutesOptional: categories[this.data.categoryIndex] === 'SOCIAL_PRACTICE',
      targetError: '',
    });
  },
  chooseKind(e: WechatMiniprogram.TouchEvent) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.currentTarget.dataset.index);
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= kinds.length ||
      index === this.data.kindIndex
    )
      return;
    this.setData({
      kindIndex: index,
      sessionIndex: -1,
      recordIndex: -1,
      targetError: '',
      minutesError: '',
      feedback: '',
    });
    this.syncTarget();
    this.syncLeaveGuard();
  },
  chooseTargetMode(e: WechatMiniprogram.TouchEvent) {
    if (this.data.locked || this.data.submitting) return;
    const mode = e.currentTarget.dataset.mode as unknown;
    if (mode !== 'SESSION' && mode !== 'OFFLINE') return;
    this.setData({ targetMode: mode, sessionIndex: -1, targetError: '', feedback: '' });
    this.syncTarget();
  },
  chooseSession(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && this._sessionView[index]) {
      this.setData({ sessionIndex: index, feedback: '' });
      this.syncTarget();
    }
  },
  chooseRecord(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && this._recordCandidates[index]) {
      this.setData({ recordIndex: index, feedback: '' });
      this.syncTarget();
    }
  },
  inputOfflineTitle(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting) {
      this.setData({
        offlineTitle: e.detail.value,
        offlineTitleLength: Array.from(e.detail.value).length,
        offlineTitleError: '',
        feedback: '',
      });
      this.syncLeaveGuard();
    }
  },
  chooseOfflineDate(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const value = String(e.detail.value);
    if (/^\d{4}-\d\d-\d\d$/.test(value))
      this.setData({ offlineDate: value, targetError: '', feedback: '' });
  },
  chooseCategory(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting || this.data.categoryLocked) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && categories[index])
      this.setData({
        categoryIndex: index,
        minutesOptional: categories[index] === 'SOCIAL_PRACTICE',
        minutesError: '',
        targetError: '',
        feedback: '',
      });
  },
  inputMinutes(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting) {
      this.setData({ claimedMinutes: e.detail.value, minutesError: '', feedback: '' });
      this.syncLeaveGuard();
    }
  },
  inputDescription(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting) {
      this.setData({
        description: e.detail.value,
        descriptionLength: Array.from(e.detail.value).length,
        descriptionError: '',
        feedback: '',
      });
      this.syncLeaveGuard();
    }
  },
  chooseOrganization(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting || this.data.organizationLocked) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && this.data.organizations[index])
      this.setData({ organizationIndex: index, organizationError: '', feedback: '' });
  },
  syncLeaveGuard() {
    this._leaveGuard?.(
      !!this.data.offlineTitle ||
        !!this.data.claimedMinutes ||
        !!this.data.description ||
        !!this._materials.length ||
        this.data.unknown,
    );
  },
  syncFiles() {
    this.syncLeaveGuard();
    this.setData({
      files: this._materials.map((f) => ({
        key: f.key,
        name: f.name,
        typeLabel: f.typeLabel,
        status: f.status,
      })),
    });
  },
  async chooseFile() {
    if (
      !this.data.eligible ||
      this.data.loading ||
      this.data.locked ||
      this.data.submitting ||
      this.data.selecting ||
      this._materials.length >= 9
    )
      return;
    const generation = this._generation;
    this.setData({ selecting: true, feedback: '', materialError: '' });
    try {
      const chosen = await chooseMessageFile({ count: 1, type: 'all' });
      if (!this.current(generation)) return;
      const selected = chosen.shift();
      if (!selected) return;
      const format = formats[selected.name.split('.').pop()?.toLowerCase() ?? ''];
      if (!format || !selected.size || selected.size > 10485760)
        throw new Error('请选择10MiB以内的图片、PDF、Word或MP4视频');
      const declaration = fileDeclaration({
        fileName: selected.name,
        sizeBytes: selected.size,
        ...format,
      });
      this._materials.push({
        key: ++this._fileSequence,
        name: selected.name,
        typeLabel: pointMaterialView(format.kind).kindLabel,
        status: '待上传',
        fileId: '',
        operation: pointFileUploadOperation(declaration, selected.path),
      });
      this.syncFiles();
    } catch (error) {
      if (
        this._alive &&
        generation === this._generation &&
        !(error as { errMsg?: string } | null)?.errMsg?.includes('cancel')
      ) {
        const message = error instanceof Error ? error.message : '选择文件失败，请重试';
        this.setData({ feedback: message, materialError: message });
      }
    } finally {
      if (this.current(generation)) this.setData({ selecting: false });
    }
  },
  removeFile(e: WechatMiniprogram.TouchEvent) {
    if (this.data.locked || this.data.submitting || this.data.selecting) return;
    const index = Number(e.currentTarget.dataset.index);
    if (!Number.isInteger(index)) return;
    this._materials = this._materials.filter((_, i) => i !== index);
    this.setData({ feedback: '', materialError: '' });
    this.syncFiles();
  },
  openResult() {
    const result = this.data.result;
    if (result)
      void wx.redirectTo({
        url: `/subpkg_user/pages/points-application/index?proposalId=${encodeURIComponent(result.proposalId)}`,
      });
  },
  async submit() {
    if (this.data.submitting || this.data.selecting || this.data.result || this.data.loading)
      return;
    if (!this._operation) {
      if (!this.data.eligible) return;
      const kind = kinds[this.data.kindIndex];
      const usesSession =
        kind === 'ATTENDANCE_EXCEPTION' ||
        (kind === 'MISSING_RECORD' && this.data.targetMode === 'SESSION');
      const targetError = usesSession
        ? this._sessionView[this.data.sessionIndex]
          ? ''
          : kind === 'ATTENDANCE_EXCEPTION'
            ? '请选择本人有考勤异常的场次'
            : '请选择本人已安排的场次'
        : kind === 'DURATION_CORRECTION'
          ? this._recordCandidates[this.data.recordIndex]
            ? ''
            : '请选择本人的有效时长记录'
          : !this.data.offlineTitle.trim()
            ? '请填写线下事项名称'
            : Array.from(this.data.offlineTitle).length > 200
              ? '线下事项不能超过 200 字'
              : !this.data.offlineDate
                ? '请选择服务发生日期'
                : '';
      const categoryError =
        this.data.categoryLocked || categories[this.data.categoryIndex] ? '' : '请选择计分项目';
      const minutes = Number(this.data.claimedMinutes);
      // SOCIAL_PRACTICE may claim confirmed attendance without trusted minutes.
      const minutesError = !this.data.claimedMinutes.trim()
        ? this.data.minutesOptional
          ? ''
          : '请填写申报分钟数'
        : !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 2147483647
          ? '分钟数须为 1～2147483647 的整数'
          : '';
      const descriptionError = !this.data.description.trim()
        ? '请填写提议说明'
        : Array.from(this.data.description).length > 2000
          ? '提议说明不能超过 2000 字'
          : '';
      const organizationError = this.data.organizations[this.data.organizationIndex]
        ? ''
        : '请选择受理组织';
      if (targetError || categoryError || minutesError || descriptionError || organizationError) {
        this.setData({
          targetError: targetError || categoryError,
          minutesError,
          descriptionError,
          organizationError,
          feedback: '请填写标出的必填内容后再提交',
        });
        return;
      }
    }
    const generation = this._generation;
    this.setData({
      submitting: true,
      feedback: '',
      targetError: '',
      minutesError: '',
      descriptionError: '',
      organizationError: '',
    });
    if (
      !this._operation &&
      this._businessSubscription &&
      !(await this._businessSubscription.request('POINTS_APPLY'))
    ) {
      if (this._alive) this.setData({ submitting: false });
      return;
    }
    this._leaveGuard?.(true);
    try {
      if (!this._operation) {
        const eligibility = await getMyPointsEligibility();
        if (!this.current(generation)) return;
        if (!eligibility.eligible) {
          this.setData({ eligible: false, notice: reasons[eligibility.reason] });
          return;
        }
        for (const material of this._materials) {
          if (material.fileId) continue;
          material.status = '正在安全上传并登记';
          this.syncFiles();
          const file = await material.operation.upload();
          if (!this.current(generation)) return;
          material.fileId = file.fileId;
          material.status = '材料已就绪';
          this.syncFiles();
        }
        const kind = kinds[this.data.kindIndex];
        const usesSession =
          kind === 'ATTENDANCE_EXCEPTION' ||
          (kind === 'MISSING_RECORD' && this.data.targetMode === 'SESSION');
        const session = this._sessionView[this.data.sessionIndex];
        const record = this._recordCandidates[this.data.recordIndex];
        const target = usesSession
          ? ({ kind: 'SESSION', sessionId: session.sessionId } as const)
          : kind === 'DURATION_CORRECTION'
            ? ({
                kind: 'RECORD',
                recordId: record.recordId,
                expectedVersion: record.version,
              } as const)
            : ({
                kind: 'OFFLINE',
                title: this.data.offlineTitle.trim(),
                date: this.data.offlineDate,
              } as const);
        const category = this.data.categoryLocked
          ? usesSession
            ? session.category
            : record.category
          : categories[this.data.categoryIndex];
        this._operation = serviceProposalOperation({
          organizationId: this.data.organizations[this.data.organizationIndex].organizationId,
          category,
          kind,
          target,
          ...(this.data.claimedMinutes.trim()
            ? { claimedMinutes: Number(this.data.claimedMinutes) }
            : {}),
          description: this.data.description.trim(),
          fileIds: this._materials.map((f) => f.fileId),
        });
        this.setData({ locked: true });
      }
      const result = await this._operation.submit();
      if (!this.current(generation)) return;
      this.setData({
        result,
        resultKindLabel: serviceProposalKindLabel(result.submission.kind),
        resultStatusLabel: serviceProposalView(result).statusLabel,
        resultStatusTone: pointStatusTone(result.status),
        unknown: false,
        feedback: '',
      });
      this._leaveGuard?.(false);
    } catch (error) {
      if (!this.current(generation)) return;
      const unknown = this._operation?.state === 'UNKNOWN';
      // A definitive rejected intent can be corrected; the backend retains material ownership/binding checks.
      if (this._operation?.state === 'REJECTED') this._operation = null;
      this.setData({ unknown, locked: unknown, feedback: pointsErrorMessage(error) });
      for (const material of this._materials)
        if (!material.fileId) material.status = '尚未确认，可重试或移除';
      this.syncFiles();
    } finally {
      if (this.current(generation)) this.setData({ submitting: false });
    }
  },
});
