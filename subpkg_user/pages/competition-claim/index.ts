import { createBusinessSubscription } from '../../../services/business-subscriptions';
import { createLeaveGuard } from '../../../utils/leave-guard';
import definePage from '../../../utils/definePage';
import { chooseMessageFile } from '../../../utils/wx-promise';
import { watchPersonBinding } from '../../../services/person-binding';
import { getCurrentIdentity, watchCurrentIdentity } from '../../../actions/current-user';
import {
  getMyPointsEligibility,
  listMyPointAcceptingOrganizations,
  listMyPointsIntakeOptions,
  listClaimableCompetitionEditions,
  fileDeclaration,
  pointsErrorMessage,
  type FileDeclaration,
  type AcceptingOrganization,
  type CompetitionAward,
  type CompetitionClaim,
  type CompetitionClaimCreate,
  type CompetitionEdition,
  type PointsIntakeOption,
} from '../../services/points';
import {
  competitionClaimOperation,
  pointFileUploadOperation,
} from '../../services/points-operation';
import {
  pointMaterialView,
  pointStatusTone,
  competitionAwardLabel,
  competitionClaimView,
} from '../../services/points-state';

interface Material {
  key: number;
  name: string;
  typeLabel: string;
  status: string;
  fileId: string;
  operation: ReturnType<typeof pointFileUploadOperation>;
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
  NO_BINDING: '请先关联人员档案后再申报',
  PERSON_UNAVAILABLE: '人员档案当前不可用，请联系管理员核实',
  BUSINESS_STAGE_INELIGIBLE: '当前业务阶段不具备积分申报资格',
  ACCOUNT_UNAVAILABLE: '当前账号不可申报',
  NO_ACCEPTING_ORGANIZATION: '当前没有可受理的组织，请联系管理员核实',
};
const awards: CompetitionAward[] = ['PARTICIPATION', 'SCHOOL', 'PROVINCIAL', 'NATIONAL_OR_ABOVE'];

definePage({
  _leaveGuard: null as ReturnType<typeof createLeaveGuard> | null,
  _generation: 0,
  _alive: true,
  _owner: '',
  _off: null as (() => void) | null,
  _offBinding: null as (() => void) | null,
  _materials: [] as Material[],
  _fileSequence: 0,
  _intakeOptions: [] as PointsIntakeOption[],
  _editions: [] as CompetitionEdition[],
  _operation: null as ReturnType<typeof competitionClaimOperation> | null,
  _businessSubscription: null as ReturnType<typeof createBusinessSubscription> | null,
  data: {
    loading: true,
    error: '',
    eligible: false,
    notice: '',
    organizations: [] as AcceptingOrganization[],
    organizationIndex: -1,
    organizationError: '',
    intakeOptions: [] as string[],
    intakeIndex: -1,
    intakeTruncated: false,
    intakeEmpty: false,
    evidenceText: '',
    editionMode: 'REGISTERED',
    editionOptions: [] as string[],
    editionIndex: -1,
    editionTruncated: false,
    editionsError: '',
    eventName: '',
    organizer: '',
    edition: '',
    discipline: '',
    manualError: '',
    awards: awards.map(competitionAwardLabel),
    awardIndex: -1,
    awardError: '',
    occurredOn: '',
    eventType: '',
    acceptedEventTypes: [] as string[],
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
    result: null as CompetitionClaim | null,
    resultStatusLabel: '',
    resultStatusTone: 'warning',
    resultAwardLabel: '',
    resultTitle: '',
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
      this._intakeOptions = [];
      this._editions = [];
      this.setData({
        intakeOptions: [],
        intakeIndex: -1,
        intakeEmpty: false,
        evidenceText: '',
        editionOptions: [],
        editionIndex: -1,
        editionsError: '',
        eventName: '',
        organizer: '',
        edition: '',
        discipline: '',
        manualError: '',
        awardIndex: -1,
        awardError: '',
        occurredOn: '',
        eventType: '',
        acceptedEventTypes: [],
        description: '',
        descriptionLength: 0,
        descriptionError: '',
        organizationError: '',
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
        resultStatusLabel: '',
        resultStatusTone: 'warning',
        resultAwardLabel: '',
        resultTitle: '',
        feedback: '账号或人员绑定已变化，请重新查询申报资格',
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
      const organizations = await listMyPointAcceptingOrganizations();
      if (!this.current(generation)) return;
      const organizationIndex = organizations.items.some((o) => o.organizationId === selectedId)
        ? organizations.items.findIndex((o) => o.organizationId === selectedId)
        : organizations.items.length === 1
          ? 0
          : -1;
      this.setData({
        eligible: organizations.items.length > 0,
        organizations: organizations.items,
        organizationIndex,
        notice: organizations.items.length ? '' : reasons.NO_ACCEPTING_ORGANIZATION,
      });
      if (organizationIndex >= 0) await this.loadIntake(generation);
    } catch (error) {
      if (this.current(generation)) this.setData({ error: pointsErrorMessage(error) });
    } finally {
      if (this.current(generation)) this.setData({ loading: false });
    }
  },
  // Intake options and registered editions are scoped to the selected accepting organization.
  async loadIntake(generation: number) {
    if (this.data.organizationIndex < 0) return;
    const organization = this.data.organizations[this.data.organizationIndex];
    this._intakeOptions = [];
    this._editions = [];
    this.setData({
      intakeOptions: [],
      intakeIndex: -1,
      intakeEmpty: false,
      intakeTruncated: false,
      evidenceText: '',
      acceptedEventTypes: [],
      editionOptions: [],
      editionIndex: -1,
      editionTruncated: false,
      editionsError: '',
    });
    try {
      const options = await listMyPointsIntakeOptions(organization.organizationId, { limit: 100 });
      if (!this.current(generation)) return;
      this._intakeOptions = options.items.filter((item) => item.intake === 'COMPETITION_CLAIM');
      const intakeIndex = this._intakeOptions.length === 1 ? 0 : -1;
      this.setData({
        intakeOptions: this._intakeOptions.map((item) => item.title),
        intakeIndex,
        intakeTruncated: !!options.nextCursor,
        intakeEmpty: !this._intakeOptions.length,
        ...(intakeIndex >= 0 ? this.intakeFacts(this._intakeOptions[intakeIndex]) : {}),
      });
      // Without an open competition intake there is nothing to claim; skip the edition read.
      if (!this._intakeOptions.length) return;
    } catch (error) {
      if (this.current(generation))
        this.setData({ intakeEmpty: true, feedback: pointsErrorMessage(error) });
      return;
    }
    try {
      const editions = await listClaimableCompetitionEditions(organization.organizationId, {
        limit: 100,
      });
      if (!this.current(generation)) return;
      this._editions = editions.items;
      this.setData({
        editionOptions: editions.items.map(
          (item) => `${item.name} · ${item.organizer} · ${item.edition}`,
        ),
        editionTruncated: !!editions.nextCursor,
      });
    } catch {
      // A failed edition read never blocks manual entry; it is not proof that no editions exist.
      if (this.current(generation))
        this.setData({ editionsError: '已登记赛事暂不可读取，可手填赛事信息' });
    }
  },
  intakeFacts(option: PointsIntakeOption) {
    return {
      evidenceText: option.evidenceRequirements ?? '',
      acceptedEventTypes: option.acceptedEventTypes ?? [],
    };
  },
  chooseOrganization(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.detail.value);
    if (!Number.isInteger(index) || !this.data.organizations[index]) return;
    this.setData({ organizationIndex: index, organizationError: '', feedback: '' });
    void this.loadIntake(this._generation);
  },
  chooseIntake(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && this._intakeOptions[index])
      this.setData({
        intakeIndex: index,
        feedback: '',
        ...this.intakeFacts(this._intakeOptions[index]),
      });
  },
  switchEditionMode(e: WechatMiniprogram.TouchEvent) {
    if (this.data.locked || this.data.submitting) return;
    const mode = e.currentTarget.dataset.mode as unknown;
    if (mode !== 'REGISTERED' && mode !== 'MANUAL') return;
    this.setData({ editionMode: mode, manualError: '', feedback: '' });
    this.syncLeaveGuard();
  },
  chooseEdition(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && this._editions[index])
      this.setData({ editionIndex: index, feedback: '' });
  },
  chooseAward(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const index = Number(e.detail.value);
    if (Number.isInteger(index) && awards[index])
      this.setData({ awardIndex: index, awardError: '', feedback: '' });
  },
  chooseOccurredOn(e: WechatMiniprogram.PickerChange) {
    if (this.data.locked || this.data.submitting) return;
    const value = String(e.detail.value);
    if (/^\d{4}-\d\d-\d\d$/.test(value)) this.setData({ occurredOn: value, feedback: '' });
  },
  inputEventName(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting)
      this.setData({ eventName: e.detail.value, manualError: '', feedback: '' });
    this.syncLeaveGuard();
  },
  inputOrganizer(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting)
      this.setData({ organizer: e.detail.value, manualError: '', feedback: '' });
    this.syncLeaveGuard();
  },
  inputEdition(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting)
      this.setData({ edition: e.detail.value, manualError: '', feedback: '' });
    this.syncLeaveGuard();
  },
  inputDiscipline(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting)
      this.setData({ discipline: e.detail.value, feedback: '' });
    this.syncLeaveGuard();
  },
  inputEventType(e: WechatMiniprogram.Input) {
    if (!this.data.locked && !this.data.submitting)
      this.setData({ eventType: e.detail.value, feedback: '' });
    this.syncLeaveGuard();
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
  syncLeaveGuard() {
    this._leaveGuard?.(
      !!this.data.eventName ||
        !!this.data.organizer ||
        !!this.data.edition ||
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
        url: `/subpkg_user/pages/competition-claim-detail/index?claimId=${encodeURIComponent(result.claimId)}`,
      });
  },
  async submit() {
    if (this.data.submitting || this.data.selecting || this.data.result || this.data.loading)
      return;
    if (!this._operation) {
      if (!this.data.eligible) return;
      const organizationError = this.data.organizations[this.data.organizationIndex]
        ? ''
        : '请选择受理组织';
      const intakeError = this._intakeOptions[this.data.intakeIndex]
        ? ''
        : '请选择开放的竞赛申报选项';
      let manualError = '';
      let editionError = '';
      if (this.data.editionMode === 'REGISTERED') {
        editionError = this._editions[this.data.editionIndex] ? '' : '请选择已登记赛事，或切换手填';
      } else {
        const eventName = this.data.eventName.trim();
        const organizer = this.data.organizer.trim();
        const edition = this.data.edition.trim();
        manualError =
          !eventName || !organizer || !edition
            ? '请填写赛事名称、主办方和届次'
            : [eventName, organizer, edition, this.data.discipline.trim()].some(
                  (value) => Array.from(value).length > 200,
                )
              ? '赛事信息各项不能超过 200 字'
              : '';
      }
      const awardError = awards[this.data.awardIndex] ? '' : '请选择申报奖项';
      const descriptionError = !this.data.description.trim()
        ? '请填写申报说明'
        : Array.from(this.data.description).length > 2000
          ? '申报说明不能超过 2000 字'
          : '';
      const materialError = !this._materials.length ? '竞赛申报至少需要 1 份参赛证明' : '';
      const eventTypeError =
        Array.from(this.data.eventType.trim()).length > 120 ? '赛事类型不能超过 120 字' : '';
      if (
        organizationError ||
        intakeError ||
        manualError ||
        editionError ||
        awardError ||
        descriptionError ||
        materialError ||
        eventTypeError
      ) {
        this.setData({
          organizationError,
          manualError: manualError || editionError,
          awardError,
          descriptionError,
          materialError,
          feedback: eventTypeError || '请填写标出的必填内容后再提交',
        });
        return;
      }
    }
    const generation = this._generation;
    this.setData({
      submitting: true,
      feedback: '',
      organizationError: '',
      manualError: '',
      awardError: '',
      descriptionError: '',
      materialError: '',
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
        const option = this._intakeOptions[this.data.intakeIndex];
        const registered = this._editions[this.data.editionIndex];
        const body: CompetitionClaimCreate = {
          organizationId: this.data.organizations[this.data.organizationIndex].organizationId,
          plan: option.plan,
          claimedAward: awards[this.data.awardIndex],
          description: this.data.description.trim(),
          fileIds: this._materials.map((f) => f.fileId),
          ...(this.data.editionMode === 'REGISTERED'
            ? { registeredEditionId: registered.editionId }
            : {
                eventName: this.data.eventName.trim(),
                organizer: this.data.organizer.trim(),
                edition: this.data.edition.trim(),
                ...(this.data.discipline.trim() ? { discipline: this.data.discipline.trim() } : {}),
              }),
          ...(this.data.occurredOn ? { occurredOn: this.data.occurredOn } : {}),
          ...(this.data.eventType.trim() ? { eventType: this.data.eventType.trim() } : {}),
        };
        this._operation = competitionClaimOperation(body);
        this.setData({ locked: true });
      }
      const result = await this._operation.submit();
      if (!this.current(generation)) return;
      this.setData({
        result,
        resultStatusLabel: competitionClaimView(result).statusLabel,
        resultStatusTone: pointStatusTone(result.status),
        resultAwardLabel: competitionAwardLabel(result.submission.claimedAward),
        resultTitle: result.submission.eventName ?? '已登记赛事',
        unknown: false,
        feedback: '',
      });
      this._leaveGuard?.(false);
    } catch (error) {
      if (!this.current(generation)) return;
      const unknown = this._operation?.state === 'UNKNOWN';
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
