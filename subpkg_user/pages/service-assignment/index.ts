import { isReadAccessError } from '../../../utils/error';
import definePage from '../../../utils/definePage';
import { watchPersonBinding } from '../../../services/person-binding';
import {
  getMyServiceAssignment,
  pointId,
  pointsErrorMessage,
  type ServiceMyAssignment,
} from '../../services/points';
import {
  pointTimeText,
  serviceAttendanceIssueLabel,
  serviceCategoryLabel,
  serviceOccurrenceText,
  serviceParticipantStateLabel,
} from '../../services/points-state';
import { serviceAttendanceOperation } from '../../services/points-operation';

type DetailView = ServiceMyAssignment & {
  categoryLabel: string;
  occurrenceText: string;
  stateLabel: string;
  stateTone: string;
  ruleLabel: string;
  windowText: string;
  checkInText: string;
  checkOutText: string;
  candidateText: string;
  issueLabel: string;
};

function detailView(assignment: ServiceMyAssignment): DetailView {
  const rule = assignment.session.attendanceRule;
  const participation = assignment.participation;
  return {
    ...assignment,
    categoryLabel: serviceCategoryLabel(assignment.item.category),
    occurrenceText: serviceOccurrenceText(assignment.session.occurrence),
    stateLabel: serviceParticipantStateLabel(participation.state),
    stateTone:
      participation.state === 'EFFECTIVE'
        ? 'success'
        : participation.state === 'ABSENT'
          ? 'danger'
          : participation.state === 'ASSIGNED'
            ? 'warning'
            : 'muted',
    ruleLabel:
      rule.mode === 'FIXED' ? '预设时长' : rule.mode === 'CHECK_IN_OUT' ? '签到签退' : '人工核定',
    windowText:
      rule.mode === 'CHECK_IN_OUT'
        ? `${pointTimeText(rule.startsAt)} ~ ${pointTimeText(rule.endsAt)}`
        : rule.mode === 'FIXED'
          ? `管理员核实出席后按预设 ${String(rule.minutes)} 分钟认定`
          : '由管理员核实后登记实际分钟',
    checkInText: pointTimeText(participation.checkInAt),
    checkOutText: pointTimeText(participation.checkOutAt),
    candidateText:
      participation.candidateMinutes === undefined
        ? ''
        : `${String(participation.candidateMinutes)} 分钟`,
    issueLabel: participation.attendanceIssue
      ? serviceAttendanceIssueLabel(participation.attendanceIssue)
      : '',
  };
}

definePage({
  _id: '',
  _generation: 0,
  _visible: false,
  _checkInOperation: null as ReturnType<typeof serviceAttendanceOperation> | null,
  _checkOutOperation: null as ReturnType<typeof serviceAttendanceOperation> | null,
  _busy: false,
  _off: null as (() => void) | null,
  data: {
    loading: true,
    error: '',
    detail: null as DetailView | null,
    canCheckIn: false,
    canCheckOut: false,
    windowHint: '',
    cancelled: false,
    busyIn: false,
    busyOut: false,
    unknownIn: false,
    unknownOut: false,
    feedback: '',
    recordUrl: '',
  },
  onLoad(query: Record<string, string | undefined>) {
    try {
      this._id = pointId(query.sessionId);
    } catch {
      this.setData({ loading: false, error: '场次标识无效，请从服务安排重新进入' });
    }
    this._off = watchPersonBinding(() => {
      ++this._generation;
      this._checkInOperation = null;
      this._checkOutOperation = null;
      this._busy = false;
      this.setData({
        detail: null,
        canCheckIn: false,
        canCheckOut: false,
        windowHint: '',
        cancelled: false,
        busyIn: false,
        busyOut: false,
        unknownIn: false,
        unknownOut: false,
        feedback: '',
        recordUrl: '',
        loading: false,
      });
      if (this._visible) void this.refresh();
    });
  },
  onShow() {
    this._visible = true;
    this.setData({
      unknownIn: !!this._checkInOperation,
      unknownOut: !!this._checkOutOperation,
    });
    void this.refresh();
  },
  onHide() {
    this._visible = false;
    ++this._generation;
    this.setData({ detail: null, canCheckIn: false, canCheckOut: false, loading: false });
  },
  onUnload() {
    this._visible = false;
    ++this._generation;
    this._checkInOperation = null;
    this._checkOutOperation = null;
    this._off?.();
  },
  current(generation: number) {
    return this._visible && generation === this._generation;
  },
  async onPullDownRefresh() {
    try {
      await this.refresh();
    } finally {
      void wx.stopPullDownRefresh();
    }
  },
  // Presentation gating only; the server decides the window and accepts each event once.
  syncActions(assignment: ServiceMyAssignment) {
    const rule = assignment.session.attendanceRule;
    const participation = assignment.participation;
    const cancelled = assignment.item.status !== 'ACTIVE' || assignment.session.status !== 'ACTIVE';
    let canCheckIn = false,
      canCheckOut = false,
      windowHint = '';
    if (rule.mode === 'CHECK_IN_OUT' && !cancelled && participation.state === 'ASSIGNED') {
      const now = Date.now(),
        startsAt = Date.parse(rule.startsAt),
        endsAt = Date.parse(rule.endsAt);
      canCheckIn = !participation.checkInAt && now >= startsAt && now < endsAt;
      canCheckOut =
        !!participation.checkInAt &&
        !participation.checkOutAt &&
        now <= endsAt &&
        !this._checkInOperation;
      if (!participation.checkInAt && now < startsAt) windowHint = '签到窗口尚未开始';
      else if (now >= endsAt && (!participation.checkInAt || !participation.checkOutAt))
        windowHint = '签到窗口已结束，缺少的事件将进入异常核实';
    }
    this.setData({
      canCheckIn: canCheckIn || !!this._checkInOperation,
      canCheckOut: canCheckOut || !!this._checkOutOperation,
      windowHint,
      cancelled,
      recordUrl: participation.recordId
        ? `/subpkg_user/pages/person-points/index?recordId=${encodeURIComponent(participation.recordId)}`
        : '',
    });
  },
  async refresh() {
    if (!this._id || this._busy) return;
    const generation = ++this._generation;
    this.setData({ loading: !this.data.detail, error: '', feedback: '' });
    try {
      const assignment = await getMyServiceAssignment(this._id);
      if (!this.current(generation)) return;
      // A recorded event confirms an unknown intent from facts; clear it before gating actions.
      if (this._checkInOperation && assignment.participation.checkInAt) {
        this._checkInOperation = null;
        this.setData({ unknownIn: false });
      }
      if (this._checkOutOperation && assignment.participation.checkOutAt) {
        this._checkOutOperation = null;
        this.setData({ unknownOut: false });
      }
      this.setData({ detail: detailView(assignment), loading: false });
      this.syncActions(assignment);
    } catch (error) {
      if (this.current(generation))
        this.setData({
          error: pointsErrorMessage(error),
          ...(isReadAccessError(error) ? { detail: null } : {}),
        });
    } finally {
      if (this.current(generation)) this.setData({ loading: false });
    }
  },
  async checkIn() {
    await this.submitAttendance('check-in');
  },
  async checkOut() {
    await this.submitAttendance('check-out');
  },
  async submitAttendance(event: 'check-in' | 'check-out') {
    const isIn = event === 'check-in';
    const existing = isIn ? this._checkInOperation : this._checkOutOperation;
    if (
      this._busy ||
      this.data.loading ||
      !this._visible ||
      (!existing && !(isIn ? this.data.canCheckIn : this.data.canCheckOut))
    )
      return;
    const generation = this._generation;
    const operation = existing ?? serviceAttendanceOperation(this._id, event);
    if (isIn) this._checkInOperation = operation;
    else this._checkOutOperation = operation;
    this._busy = true;
    let rejected = false;
    this.setData(isIn ? { busyIn: true, feedback: '' } : { busyOut: true, feedback: '' });
    try {
      const assignment = await operation.submit();
      if (!this.current(generation)) return;
      if (isIn) this._checkInOperation = null;
      else this._checkOutOperation = null;
      this.setData({
        detail: detailView(assignment),
        ...(isIn ? { unknownIn: false } : { unknownOut: false }),
        feedback: isIn ? '签到已按服务端时间记录' : '签退已按服务端时间记录',
      });
      this.syncActions(assignment);
    } catch (error) {
      if (!this.current(generation)) return;
      const unknown = operation.state === 'UNKNOWN';
      rejected = !unknown;
      if (!unknown) {
        if (isIn) this._checkInOperation = null;
        else this._checkOutOperation = null;
      }
      this.setData({
        ...(isIn ? { unknownIn: unknown } : { unknownOut: unknown }),
        feedback: unknown
          ? '结果尚未确认，请使用原操作查询恢复；不会重复记录时间'
          : pointsErrorMessage(error),
      });
    } finally {
      this._busy = false;
      if (this.current(generation)) {
        this.setData(isIn ? { busyIn: false } : { busyOut: false });
        if (rejected) void this.refresh();
      }
    }
  },
});
