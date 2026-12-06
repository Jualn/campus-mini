import { isReadAccessError } from '../../../utils/error';
import definePage from '../../../utils/definePage';
import { watchPersonBinding } from '../../../services/person-binding';
import {
  listMyServiceAssignments,
  pointsErrorMessage,
  type ServiceMyAssignment,
} from '../../services/points';
import {
  pointTimeText,
  serviceCategoryLabel,
  serviceOccurrenceText,
  serviceParticipantStateLabel,
} from '../../services/points-state';

type AssignmentRow = ServiceMyAssignment & {
  sessionId: string;
  categoryLabel: string;
  occurrenceText: string;
  stateLabel: string;
  stateTone: string;
  ruleLabel: string;
  windowText: string;
  checkText: string;
};

function stateTone(assignment: ServiceMyAssignment) {
  const state = assignment.participation.state;
  if (state === 'EFFECTIVE') return 'success';
  if (state === 'ASSIGNED') return 'warning';
  if (state === 'ABSENT') return 'danger';
  return 'muted';
}

function assignmentRow(assignment: ServiceMyAssignment): AssignmentRow {
  const rule = assignment.session.attendanceRule;
  const participation = assignment.participation;
  const checks = [
    participation.checkInAt ? `签到 ${pointTimeText(participation.checkInAt)}` : '',
    participation.checkOutAt ? `签退 ${pointTimeText(participation.checkOutAt)}` : '',
  ].filter(Boolean);
  return {
    ...assignment,
    sessionId: assignment.session.sessionId,
    categoryLabel: serviceCategoryLabel(assignment.item.category),
    occurrenceText: serviceOccurrenceText(assignment.session.occurrence),
    stateLabel: serviceParticipantStateLabel(participation.state),
    stateTone: stateTone(assignment),
    ruleLabel:
      rule.mode === 'FIXED' ? '预设时长' : rule.mode === 'CHECK_IN_OUT' ? '签到签退' : '人工核定',
    windowText:
      rule.mode === 'CHECK_IN_OUT'
        ? `${pointTimeText(rule.startsAt)} ~ ${pointTimeText(rule.endsAt)}`
        : rule.mode === 'FIXED'
          ? `预设 ${String(rule.minutes)} 分钟`
          : '由管理员核实登记',
    checkText: checks.join(' · '),
  };
}

definePage({
  _generation: 0,
  _visible: false,
  _cursor: null as string | null,
  _off: null as (() => void) | null,
  data: {
    loading: false,
    error: '',
    moreError: '',
    rows: [] as AssignmentRow[],
    hasMore: false,
  },
  onLoad() {
    this._off = watchPersonBinding(() => {
      ++this._generation;
      this._cursor = null;
      this.setData({ rows: [], hasMore: false, error: '', moreError: '', loading: false });
      if (this._visible) void this.refresh();
    });
  },
  onShow() {
    this._visible = true;
    void this.refresh();
  },
  onHide() {
    this._visible = false;
    ++this._generation;
    this._cursor = null;
    this.setData({ rows: [], hasMore: false, loading: false });
  },
  onUnload() {
    this._visible = false;
    ++this._generation;
    this._off?.();
  },
  current(generation: number) {
    return this._visible && generation === this._generation;
  },
  async refresh() {
    await this.load(true);
  },
  async more() {
    if (!this.data.loading && this.data.hasMore) await this.load(false);
  },
  async onPullDownRefresh() {
    try {
      await this.refresh();
    } finally {
      void wx.stopPullDownRefresh();
    }
  },
  async load(reset: boolean) {
    const generation = ++this._generation;
    this.setData({ loading: true, error: '', moreError: '' });
    try {
      const result = await listMyServiceAssignments({
        limit: 20,
        ...(reset ? {} : this._cursor ? { cursor: this._cursor } : {}),
      });
      if (!this.current(generation)) return;
      const combined = reset ? result.items : [...this.data.rows, ...result.items];
      const unique = new Map(combined.map((item) => [item.session.sessionId, item]));
      this._cursor = result.nextCursor;
      this.setData({
        rows: Array.from(unique.values()).map(assignmentRow),
        hasMore: !!result.nextCursor,
      });
    } catch (error) {
      if (this.current(generation) && isReadAccessError(error)) {
        this._cursor = null;
        this.setData({ rows: [], hasMore: false });
      }
      if (this.current(generation))
        this.setData(
          reset ? { error: pointsErrorMessage(error) } : { moreError: pointsErrorMessage(error) },
        );
    } finally {
      if (this.current(generation)) this.setData({ loading: false });
    }
  },
  open(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as unknown;
    if (typeof id !== 'string' || !this.data.rows.some((row) => row.session.sessionId === id))
      return;
    void wx.navigateTo({
      url: `/subpkg_user/pages/service-assignment/index?sessionId=${encodeURIComponent(id)}`,
    });
  },
});
