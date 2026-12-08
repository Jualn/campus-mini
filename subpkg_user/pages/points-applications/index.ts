import { isReadAccessError } from '../../../utils/error';
import definePage from '../../../utils/definePage';
import { watchPersonBinding } from '../../../services/person-binding';
import {
  listMyServiceProposals,
  listMyCompetitionClaims,
  pointsErrorMessage,
  type ProposalStatus,
  type ServiceProposal,
  type CompetitionClaim,
} from '../../services/points';
import {
  serviceProposalView,
  serviceProposalKindLabel,
  serviceCategoryLabel,
  competitionAwardLabel,
  competitionClaimView,
  pointStatusTone,
  pointTimeText,
} from '../../services/points-state';

const filters: { label: string; status?: ProposalStatus }[] = [
  { label: '全部' },
  { label: '待审核', status: 'PENDING' },
  { label: '已通过', status: 'APPROVED' },
  { label: '已驳回', status: 'REJECTED' },
  { label: '已结束', status: 'CLOSED' },
];
type ProposalRow = ServiceProposal & {
  kindLabel: string;
  categoryLabel: string;
  statusLabel: string;
  statusTone: string;
  submittedAtText: string;
  decidedAtText: string;
};
type ClaimRow = CompetitionClaim & {
  title: string;
  awardLabel: string;
  editionText: string;
  statusLabel: string;
  statusTone: string;
  submittedAtText: string;
  decidedAtText: string;
};
function claimRow(item: CompetitionClaim): ClaimRow {
  return {
    ...item,
    title: item.submission.eventName ?? '已登记赛事',
    awardLabel: competitionAwardLabel(item.submission.claimedAward),
    editionText: item.submission.edition ?? '',
    statusLabel: competitionClaimView(item).statusLabel,
    statusTone: pointStatusTone(item.status),
    submittedAtText: pointTimeText(item.submittedAt),
    decidedAtText: pointTimeText(item.decidedAt),
  };
}
definePage({
  _generation: 0,
  _visible: false,
  _cursor: null as string | null,
  _claimsCursor: null as string | null,
  _off: null as (() => void) | null,
  data: {
    tab: 'proposals',
    loading: false,
    error: '',
    moreError: '',
    rows: [] as ProposalRow[],
    hasMore: false,
    filter: 0,
    filters: filters.map((f) => f.label),
    claimRows: [] as ClaimRow[],
    claimsHasMore: false,
  },
  onLoad(query: Record<string, string | undefined> = {}) {
    if (query.tab === 'claims') this.setData({ tab: 'claims' });
    // The binding boundary also invalidates on logout/account change.
    this._off = watchPersonBinding(() => {
      ++this._generation;
      this._cursor = null;
      this._claimsCursor = null;
      this.setData({
        rows: [],
        claimRows: [],
        hasMore: false,
        claimsHasMore: false,
        error: '',
        moreError: '',
        loading: false,
      });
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
    this._claimsCursor = null;
    this.setData({ rows: [], claimRows: [], hasMore: false, claimsHasMore: false, loading: false });
  },
  onUnload() {
    this._visible = false;
    ++this._generation;
    this._off?.();
  },
  current(generation: number) {
    return this._visible && generation === this._generation;
  },
  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as unknown;
    if ((tab !== 'proposals' && tab !== 'claims') || tab === this.data.tab) return;
    this._cursor = null;
    this._claimsCursor = null;
    this.setData({
      tab,
      rows: [],
      claimRows: [],
      hasMore: false,
      claimsHasMore: false,
      error: '',
      moreError: '',
    });
    void this.refresh();
  },
  async refresh() {
    await this.load(true);
  },
  async more() {
    const hasMore = this.data.tab === 'proposals' ? this.data.hasMore : this.data.claimsHasMore;
    if (!this.data.loading && hasMore) await this.load(false);
  },
  async onPullDownRefresh() {
    try {
      await this.refresh();
    } finally {
      void wx.stopPullDownRefresh();
    }
  },
  filterChanged(e: WechatMiniprogram.PickerChange) {
    this.applyFilter(Number(e.detail.value));
  },
  selectFilter(e: WechatMiniprogram.TouchEvent) {
    this.applyFilter(Number(e.currentTarget.dataset.index));
  },
  applyFilter(index: number) {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= filters.length ||
      index === this.data.filter
    )
      return;
    this._cursor = null;
    this.setData({
      filter: index,
      rows: [],
      hasMore: false,
      error: '',
      moreError: '',
    });
    void this.refresh();
  },
  async load(reset: boolean) {
    const generation = ++this._generation;
    const tab = this.data.tab;
    this.setData({
      loading: true,
      error: '',
      moreError: '',
    });
    try {
      if (tab === 'proposals') {
        const status = filters[this.data.filter].status;
        const result = await listMyServiceProposals({
          limit: 20,
          ...(reset ? {} : this._cursor ? { cursor: this._cursor } : {}),
          ...(status ? { status } : {}),
        });
        if (!this.current(generation)) return;
        const combined = reset ? result.items : [...this.data.rows, ...result.items];
        const unique = new Map(combined.map((item) => [item.proposalId, item]));
        this._cursor = result.nextCursor;
        this.setData({
          rows: Array.from(unique.values()).map((item) => ({
            ...item,
            kindLabel: serviceProposalKindLabel(item.submission.kind),
            categoryLabel: serviceCategoryLabel(item.submission.category),
            statusLabel: serviceProposalView(item).statusLabel,
            statusTone: pointStatusTone(item.status),
            submittedAtText: pointTimeText(item.submittedAt),
            decidedAtText: pointTimeText(item.resolution?.decidedAt),
          })),
          hasMore: !!result.nextCursor,
        });
      } else {
        const result = await listMyCompetitionClaims({
          limit: 20,
          ...(reset ? {} : this._claimsCursor ? { cursor: this._claimsCursor } : {}),
        });
        if (!this.current(generation)) return;
        const combined = reset ? result.items : [...this.data.claimRows, ...result.items];
        const unique = new Map(combined.map((item) => [item.claimId, item]));
        this._claimsCursor = result.nextCursor;
        this.setData({
          claimRows: Array.from(unique.values()).map(claimRow),
          claimsHasMore: !!result.nextCursor,
        });
      }
    } catch (error) {
      if (this.current(generation) && isReadAccessError(error)) {
        this._cursor = null;
        this._claimsCursor = null;
        this.setData({ rows: [], claimRows: [], hasMore: false, claimsHasMore: false });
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
    if (typeof id !== 'string') return;
    if (this.data.tab === 'proposals') {
      if (!this.data.rows.some((row) => row.proposalId === id)) return;
      void wx.navigateTo({
        url: `/subpkg_user/pages/points-application/index?proposalId=${encodeURIComponent(id)}`,
      });
    } else {
      if (!this.data.claimRows.some((row) => row.claimId === id)) return;
      void wx.navigateTo({
        url: `/subpkg_user/pages/competition-claim-detail/index?claimId=${encodeURIComponent(id)}`,
      });
    }
  },
});
