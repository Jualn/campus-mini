import { isReadAccessError } from '../../../utils/error';
import definePage from '../../../utils/definePage';
import { getMyPersonBinding, watchPersonBinding } from '../../../services/person-binding';
import { getCurrentIdentity, watchCurrentIdentity } from '../../../actions/current-user';
import {
  getMyPointsEntry,
  getMyPointsSummary,
  getMyServiceRecordHistory,
  listMyPointsEntries,
  listMyPointsPlans,
  listMyServiceRecords,
  pointsErrorMessage,
  pointId,
  serviceDate,
  type PointsEntry,
  type PointsEntryChange,
  type PointsPlan,
  type PointsProject,
  type PointsSummary,
  type ServiceCategory,
  type ServiceRecord,
  type ServiceRecordRevision,
} from '../../services/points';
import {
  pointTimeText,
  pointsEntryTone,
  pointsProjectLabel,
  serviceCategoryLabel,
  serviceOccurrenceText,
  serviceRevisionActionLabel,
} from '../../services/points-state';

type ProjectRow = PointsSummary['projects'][number] & { projectLabel: string; metaText: string };
interface SummaryView {
  planName: string;
  planStatus: PointsPlan['status'];
  periodText: string;
  totalPoints: string;
  evaluatedAtText: string;
  projects: ProjectRow[];
}
type EntryRow = PointsEntry & {
  projectLabel: string;
  stateTone: string;
  pointsText: string;
  periodText: string;
  updatedAtText: string;
};
type ChangeRow = PointsEntryChange & {
  changedAtText: string;
  previousText: string;
  currentText: string;
};
type EntryDetailView = EntryRow & {
  postedAtText: string;
  sourceKindLabel: string;
  sourceUrl: string;
  changes: ChangeRow[];
};
type RecordRow = ServiceRecord & {
  categoryLabel: string;
  occurrenceText: string;
  minutesText: string;
  stateLabel: string;
  stateTone: string;
  recognizedAtText: string;
};
type RevisionRow = ServiceRecordRevision & {
  actionLabel: string;
  minutesText: string;
  actedAtText: string;
};
interface HistoryView {
  record: RecordRow;
  revisions: RevisionRow[];
}

function recordRow(item: ServiceRecord): RecordRow {
  return {
    ...item,
    categoryLabel: serviceCategoryLabel(item.category),
    occurrenceText: serviceOccurrenceText(item.occurrence),
    minutesText: item.minutes === undefined ? '—' : String(item.minutes),
    stateLabel: item.state === 'EFFECTIVE' ? '有效' : '已撤销',
    stateTone: item.state === 'EFFECTIVE' ? 'success' : 'muted',
    recognizedAtText: pointTimeText(item.recognizedAt),
  };
}

function revisionRow(item: ServiceRecordRevision): RevisionRow {
  return {
    ...item,
    actionLabel: serviceRevisionActionLabel(item.action),
    minutesText: item.minutes === undefined ? '' : String(item.minutes),
    actedAtText: pointTimeText(item.actedAt),
  };
}

function entryRow(item: PointsEntry): EntryRow {
  return {
    ...item,
    projectLabel: pointsProjectLabel(item.project),
    stateTone: pointsEntryTone(item),
    pointsText: item.points ?? '—',
    periodText: `${item.scopePeriod.from} ~ ${item.scopePeriod.through}`,
    updatedAtText: pointTimeText(item.updatedAt),
  };
}

function entryDetailView(item: PointsEntry): EntryDetailView {
  const sourceUrl =
    item.source.kind === 'LEARNING_TASK'
      ? `/subpkg_user/pages/learning-task-detail/detail?assignmentId=${encodeURIComponent(item.source.assignmentId)}`
      : item.source.kind === 'SERVICE_PARTICIPATION'
        ? `/subpkg_user/pages/person-points/index?recordId=${encodeURIComponent(item.source.recordId)}`
        : `/subpkg_user/pages/competition-claim-detail/index?claimId=${encodeURIComponent(item.source.claimId)}`;
  return {
    ...entryRow(item),
    postedAtText: pointTimeText(item.postedAt),
    sourceKindLabel: {
      LEARNING_TASK: '学习任务',
      SERVICE_PARTICIPATION: '服务参与',
      COMPETITION: '竞赛申报',
    }[item.source.kind],
    sourceUrl,
    changes: (item.changes ?? []).map((change) => ({
      ...change,
      changedAtText: pointTimeText(change.changedAt),
      previousText: change.previousPoints ?? '—',
      currentText: change.currentPoints ?? '—',
    })),
  };
}

function summaryView(summary: PointsSummary): SummaryView {
  return {
    planName: summary.plan.name,
    planStatus: summary.plan.status,
    periodText: `${summary.period.from} ~ ${summary.period.through}`,
    totalPoints: summary.totalPoints,
    evaluatedAtText: pointTimeText(summary.evaluatedAt),
    projects: summary.projects.map((project) => ({
      ...project,
      projectLabel: pointsProjectLabel(project.project),
      metaText: `${project.minutes === undefined ? '' : `${String(project.minutes)} 分钟 · `}${String(project.count)} 次`,
    })),
  };
}

const entryFilters: { label: string; project?: PointsProject }[] = [
  { label: '全部' },
  { label: '志愿服务', project: 'VOLUNTEERING' },
  { label: '办公室值班', project: 'DUTY_SERVICE' },
  { label: '学习任务', project: 'LEARNING_TASK' },
  { label: '社会实践', project: 'SOCIAL_PRACTICE' },
  { label: '竞赛', project: 'COMPETITION' },
];
const recordFilters: { label: string; category?: ServiceCategory }[] = [
  { label: '全部' },
  { label: '志愿服务', category: 'VOLUNTEERING' },
  { label: '办公室值班', category: 'DUTY_SERVICE' },
  { label: '社会实践', category: 'SOCIAL_PRACTICE' },
];

function localDate(date: Date) {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

definePage({
  _generation: 0,
  _visible: false,
  _owner: '',
  _recordId: '',
  _entryId: '',
  _entryPlanId: '',
  _validQuery: true,
  _cursor: null as string | null,
  _plans: [] as PointsPlan[],
  _plansLoaded: false,
  _selectedPlanId: '',
  _off: null as (() => void) | null,
  _offBinding: null as (() => void) | null,
  data: {
    loading: false,
    error: '',
    moreError: '',
    state: 'loading',
    tab: 'entries',
    plans: [] as { planId: string; label: string }[],
    planIndex: -1,
    planTruncated: false,
    periodFrom: '',
    periodThrough: '',
    periodError: '',
    summary: null as SummaryView | null,
    entries: [] as EntryRow[],
    entryFilter: 0,
    entryFilters: entryFilters.map((f) => f.label),
    records: [] as RecordRow[],
    recordFilter: 0,
    recordFilters: recordFilters.map((f) => f.label),
    hasMore: false,
    recordId: '',
    history: null as HistoryView | null,
    entryId: '',
    entry: null as EntryDetailView | null,
  },
  onLoad(query: Record<string, string | undefined> = {}) {
    const now = new Date();
    this.setData({
      periodFrom: `${String(now.getFullYear())}-01-01`,
      periodThrough: localDate(now),
    });
    if (query.recordId !== undefined) {
      try {
        this._recordId = pointId(query.recordId);
        this.setData({ recordId: this._recordId });
      } catch {
        this.setData({ state: 'error', error: '记录标识无效，请从时长记录重新进入' });
        this._validQuery = false;
      }
    }
    if (query.entryId !== undefined || query.planId !== undefined) {
      try {
        this._entryId = pointId(query.entryId);
        this._entryPlanId = pointId(query.planId);
        this.setData({ entryId: this._entryId });
      } catch {
        this.setData({ state: 'error', error: '明细标识无效，请从积分明细重新进入' });
        this._validQuery = false;
      }
    }
    this._owner = getCurrentIdentity().id;
    const reset = () => {
      ++this._generation;
      this._cursor = null;
      this._plans = [];
      this._plansLoaded = false;
      this._selectedPlanId = '';
      this.setData({
        plans: [],
        planIndex: -1,
        summary: null,
        entries: [],
        records: [],
        history: null,
        entry: null,
        hasMore: false,
        state: 'loading',
        error: '',
        moreError: '',
      });
      if (this._visible) void this.refresh();
    };
    this._offBinding = watchPersonBinding(reset);
    this._off = watchCurrentIdentity(() => {
      if (this._owner !== getCurrentIdentity().id) {
        this._owner = getCurrentIdentity().id;
        reset();
      }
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
    this.setData({
      summary: null,
      entries: [],
      records: [],
      history: null,
      entry: null,
      state: 'loading',
    });
  },
  onUnload() {
    this._visible = false;
    ++this._generation;
    this._off?.();
    this._offBinding?.();
  },
  async refresh() {
    await this.load(true, 'reload');
  },
  async more() {
    if (!this.data.loading && this.data.hasMore) await this.load(false, 'append');
  },
  async onPullDownRefresh() {
    try {
      await this.refresh();
    } finally {
      void wx.stopPullDownRefresh();
    }
  },
  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as unknown;
    if (
      (tab !== 'entries' && tab !== 'records') ||
      tab === this.data.tab ||
      this._recordId ||
      this._entryId
    )
      return;
    this._cursor = null;
    this.setData({ tab, entries: [], records: [], hasMore: false, error: '', moreError: '' });
    void this.load(false, 'reload');
  },
  choosePlan(e: WechatMiniprogram.PickerChange) {
    const index = Number(e.detail.value);
    if (!Number.isInteger(index) || !this._plans[index] || index === this.data.planIndex) return;
    this._selectedPlanId = this._plans[index].planId;
    this.setData({ planIndex: index, summary: null, error: '', moreError: '' });
    if (this.data.tab === 'entries') {
      this._cursor = null;
      this.setData({ entries: [], hasMore: false });
      void this.load(false, 'reload');
    } else {
      // The records ledger is plan-independent; only the summary changes.
      void this.load(false, 'keep');
    }
  },
  choosePeriodFrom(e: WechatMiniprogram.PickerChange) {
    this.applyPeriod(String(e.detail.value), this.data.periodThrough);
  },
  choosePeriodThrough(e: WechatMiniprogram.PickerChange) {
    this.applyPeriod(this.data.periodFrom, String(e.detail.value));
  },
  applyPeriod(from: string, through: string) {
    try {
      serviceDate(from);
      serviceDate(through);
    } catch {
      this.setData({ periodError: '请选择有效日期' });
      return;
    }
    if (from > through) {
      this.setData({ periodError: '起始日不能晚于截止日' });
      return;
    }
    if (from === this.data.periodFrom && through === this.data.periodThrough) return;
    this._cursor = null;
    this.setData({
      periodFrom: from,
      periodThrough: through,
      periodError: '',
      summary: null,
      entries: [],
      records: [],
      hasMore: false,
      error: '',
      moreError: '',
    });
    void this.load(false, 'reload');
  },
  selectEntryFilter(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= entryFilters.length ||
      index === this.data.entryFilter ||
      this._recordId ||
      this._entryId
    )
      return;
    this._cursor = null;
    this.setData({ entryFilter: index, entries: [], hasMore: false, error: '', moreError: '' });
    void this.load(false, 'reload');
  },
  selectRecordFilter(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= recordFilters.length ||
      index === this.data.recordFilter ||
      this._recordId ||
      this._entryId
    )
      return;
    this._cursor = null;
    this.setData({ recordFilter: index, records: [], hasMore: false, error: '', moreError: '' });
    void this.load(false, 'reload');
  },
  openRecord(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as unknown;
    if (typeof id !== 'string' || !this.data.records.some((row) => row.recordId === id)) return;
    void wx.navigateTo({
      url: `/subpkg_user/pages/person-points/index?recordId=${encodeURIComponent(id)}`,
    });
  },
  openEntry(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as unknown;
    const row = this.data.entries.find((item) => item.entryId === id);
    if (!row) return;
    void wx.navigateTo({
      url: `/subpkg_user/pages/person-points/index?planId=${encodeURIComponent(row.plan.planId)}&entryId=${encodeURIComponent(row.entryId)}`,
    });
  },
  openEntrySource() {
    if (this.data.entry?.sourceUrl) void wx.navigateTo({ url: this.data.entry.sourceUrl });
  },
  async load(reset: boolean, listAction: 'reload' | 'append' | 'keep') {
    if (!this._validQuery) return;
    const generation = ++this._generation;
    this.setData({
      loading: true,
      ...(reset ? { error: '', moreError: '' } : { moreError: '' }),
      ...(reset &&
      !this.data.entries.length &&
      !this.data.records.length &&
      !this.data.summary &&
      !this.data.history &&
      !this.data.entry
        ? { state: 'loading' }
        : {}),
    });
    try {
      const binding = await getMyPersonBinding();
      if (generation !== this._generation) return;
      if (binding.state === 'UNBOUND' || binding.personStatus !== 'ACTIVE') {
        this.setData({
          state: binding.state === 'UNBOUND' ? 'unbound' : 'unavailable',
          summary: null,
          entries: [],
          records: [],
          history: null,
          entry: null,
        });
        return;
      }
      if (this._recordId) {
        const history = await getMyServiceRecordHistory(this._recordId);
        if (generation !== this._generation) return;
        this.setData({
          state: 'bound',
          history: {
            record: recordRow(history.record),
            revisions: history.revisions.map(revisionRow),
          },
        });
        return;
      }
      if (this._entryId) {
        const detail = await getMyPointsEntry(this._entryPlanId, this._entryId);
        if (generation !== this._generation) return;
        this.setData({ state: 'bound', entry: entryDetailView(detail) });
        return;
      }
      if (reset || !this._plansLoaded) {
        const page = await listMyPointsPlans({ limit: 100 });
        if (generation !== this._generation) return;
        this._plans = page.items;
        this._plansLoaded = true;
        const kept = page.items.findIndex((item) => item.planId === this._selectedPlanId);
        const planIndex = kept >= 0 ? kept : page.items.length ? 0 : -1;
        this._selectedPlanId = page.items[planIndex]?.planId ?? '';
        this.setData({
          plans: page.items.map((item) => ({
            planId: item.planId,
            label: item.status === 'RETIRED' ? `${item.name}（已停用）` : item.name,
          })),
          planIndex,
          planTruncated: !!page.nextCursor,
          ...(kept < 0 ? { summary: null, entries: [], hasMore: false } : {}),
        });
      }
      const plan = this.data.planIndex >= 0 ? this._plans[this.data.planIndex] : undefined;
      const tab = this.data.tab;
      const period = { from: this.data.periodFrom, through: this.data.periodThrough };
      const [summary, list] = await Promise.all([
        plan && (reset || !this.data.summary)
          ? getMyPointsSummary(plan.planId, period)
          : Promise.resolve(null),
        listAction === 'keep'
          ? Promise.resolve(null)
          : tab === 'entries'
            ? plan
              ? listMyPointsEntries(plan.planId, {
                  ...period,
                  limit: 20,
                  ...(listAction === 'append' && this._cursor ? { cursor: this._cursor } : {}),
                  ...(entryFilters[this.data.entryFilter].project
                    ? { project: entryFilters[this.data.entryFilter].project }
                    : {}),
                })
              : Promise.resolve({ items: [] as PointsEntry[], nextCursor: null })
            : listMyServiceRecords({
                ...period,
                limit: 20,
                ...(listAction === 'append' && this._cursor ? { cursor: this._cursor } : {}),
                ...(recordFilters[this.data.recordFilter].category
                  ? { category: recordFilters[this.data.recordFilter].category }
                  : {}),
              }),
      ]);
      if (generation !== this._generation) return;
      if (list) {
        this._cursor = list.nextCursor;
        this.setData({
          ...(tab === 'entries'
            ? {
                entries:
                  listAction === 'append'
                    ? [...this.data.entries, ...(list.items as PointsEntry[]).map(entryRow)]
                    : (list.items as PointsEntry[]).map(entryRow),
              }
            : {
                records:
                  listAction === 'append'
                    ? [...this.data.records, ...(list.items as ServiceRecord[]).map(recordRow)]
                    : (list.items as ServiceRecord[]).map(recordRow),
              }),
          hasMore: !!list.nextCursor,
        });
      }
      this.setData({
        state: 'bound',
        ...(summary ? { summary: summaryView(summary) } : {}),
      });
    } catch (error) {
      if (generation === this._generation)
        this.setData({
          state:
            this.data.entries.length ||
            this.data.records.length ||
            this.data.summary ||
            this.data.history ||
            this.data.entry
              ? 'bound'
              : 'error',
          ...(reset || listAction === 'reload'
            ? { error: pointsErrorMessage(error) }
            : { moreError: pointsErrorMessage(error) }),
          ...(isReadAccessError(error)
            ? {
                summary: null,
                entries: [],
                records: [],
                history: null,
                entry: null,
                hasMore: false,
                state: 'error',
                error: pointsErrorMessage(error),
              }
            : {}),
        });
    } finally {
      if (generation === this._generation) this.setData({ loading: false });
    }
  },
});
