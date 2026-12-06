import { isReadAccessError } from '../../../utils/error';
import definePage from '../../../utils/definePage';
import { getMyPersonBinding, watchPersonBinding } from '../../../services/person-binding';
import { getCurrentIdentity, watchCurrentIdentity } from '../../../actions/current-user';
import {
  getMyServicePointsSummary,
  getMyServiceRecordHistory,
  listMyServiceRecords,
  pointsErrorMessage,
  pointId,
  type ServiceCategory,
  type ServiceMySummary,
  type ServiceRecord,
  type ServiceRecordRevision,
} from '../../services/points';
import {
  pointTimeText,
  serviceCategoryLabel,
  serviceOccurrenceText,
  serviceRevisionActionLabel,
} from '../../services/points-state';

type SummaryView = ServiceMySummary & { evaluatedAtText: string; partialHint: string };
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

const filters: { label: string; category?: ServiceCategory }[] = [
  { label: '全部' },
  { label: '志愿服务', category: 'VOLUNTEERING' },
  { label: '办公室值班', category: 'DUTY_SERVICE' },
];

definePage({
  _generation: 0,
  _visible: false,
  _owner: '',
  _recordId: '',
  _validQuery: true,
  _cursor: null as string | null,
  _off: null as (() => void) | null,
  _offBinding: null as (() => void) | null,
  data: {
    loading: false,
    error: '',
    moreError: '',
    state: 'loading',
    summary: null as SummaryView | null,
    records: [] as RecordRow[],
    hasMore: false,
    filter: 0,
    filters: filters.map((f) => f.label),
    recordId: '',
    history: null as HistoryView | null,
  },
  onLoad(query: Record<string, string | undefined> = {}) {
    if (query.recordId !== undefined) {
      try {
        this._recordId = pointId(query.recordId);
        this.setData({ recordId: this._recordId });
      } catch {
        this.setData({ state: 'error', error: '记录标识无效，请从时长记录重新进入' });
        this._validQuery = false;
      }
    }
    this._owner = getCurrentIdentity().id;
    const reset = () => {
      ++this._generation;
      this._cursor = null;
      this.setData({
        summary: null,
        records: [],
        history: null,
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
    this.setData({ summary: null, records: [], history: null, state: 'loading' });
  },
  onUnload() {
    this._visible = false;
    ++this._generation;
    this._off?.();
    this._offBinding?.();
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
  selectFilter(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= filters.length ||
      index === this.data.filter ||
      this._recordId
    )
      return;
    this.setData({ filter: index, records: [], hasMore: false, error: '', moreError: '' });
    this._cursor = null;
    void this.refresh();
  },
  openRecord(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as unknown;
    if (typeof id !== 'string' || !this.data.records.some((row) => row.recordId === id)) return;
    void wx.navigateTo({
      url: `/subpkg_user/pages/person-points/index?recordId=${encodeURIComponent(id)}`,
    });
  },
  async load(reset: boolean) {
    if (!this._validQuery) return;
    const generation = ++this._generation;
    const category = filters[this.data.filter].category;
    this.setData({
      loading: true,
      ...(reset ? { error: '', moreError: '' } : { moreError: '' }),
      ...(reset && !this.data.records.length && !this.data.summary && !this.data.history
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
          records: [],
          history: null,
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
      const [summary, records] = await Promise.all([
        reset || !this.data.summary ? getMyServicePointsSummary() : Promise.resolve(null),
        listMyServiceRecords({
          limit: 20,
          ...(reset ? {} : this._cursor ? { cursor: this._cursor } : {}),
          ...(category ? { category } : {}),
        }),
      ]);
      if (generation !== this._generation) return;
      const rows = records.items.map(recordRow);
      this._cursor = records.nextCursor;
      this.setData({
        state: 'bound',
        ...(summary
          ? {
              summary: {
                ...summary,
                evaluatedAtText: pointTimeText(summary.evaluatedAt),
                partialHint: summary.excludedPartialPeriodCount
                  ? `有 ${String(summary.excludedPartialPeriodCount)} 条日期不详记录与查询期间部分相交，未计入合计；可在明细中核对`
                  : '',
              },
            }
          : {}),
        records: reset ? rows : [...this.data.records, ...rows],
        hasMore: !!records.nextCursor,
      });
    } catch (error) {
      if (generation === this._generation)
        this.setData({
          state:
            this.data.records.length || this.data.summary || this.data.history ? 'bound' : 'error',
          ...(reset
            ? { error: pointsErrorMessage(error) }
            : { moreError: pointsErrorMessage(error) }),
          ...(isReadAccessError(error)
            ? {
                summary: null,
                records: [],
                history: null,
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
