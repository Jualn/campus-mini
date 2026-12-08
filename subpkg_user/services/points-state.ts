import type {
  AcceptingOrganizations,
  AttendanceIssue,
  CompetitionAward,
  CompetitionClaim,
  ParticipantState,
  PointEligibility,
  PointFile,
  PointsEntry,
  PointsProject,
  ProposalKind,
  ProposalStatus,
  ServiceCategory,
  ServiceOccurrence,
  ServiceProposal,
} from './points';

// Legacy name: these flags describe available client flows, not remote Provider readiness.
// Real Provider/runtime validation remains separate. Never probe admin capabilities.
export const pointsProvider: Readonly<{ submissionReady: boolean; closeReady: boolean }> = {
  submissionReady: true,
  closeReady: true,
};

export function pointStatusTone(status: ProposalStatus) {
  return {
    PENDING: 'warning',
    APPROVED: 'success',
    REJECTED: 'danger',
    CLOSED: 'muted',
  }[status];
}

export function pointTimeText(value?: string) {
  if (!value) return '';
  const parsed = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(parsed.getFullYear())}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

export function pointMaterialView(kind: PointFile['kind']) {
  return {
    IMAGE: { kindLabel: '图片', previewLabel: '图片材料' },
    PDF: { kindLabel: 'PDF', previewLabel: 'PDF 文档' },
    WORD: { kindLabel: 'DOC', previewLabel: 'Word 文档' },
    VIDEO: { kindLabel: '视频', previewLabel: '视频材料' },
  }[kind];
}

export function serviceCategoryLabel(category: ServiceCategory) {
  return { VOLUNTEERING: '志愿服务', DUTY_SERVICE: '办公室值班', SOCIAL_PRACTICE: '社会实践' }[
    category
  ];
}

export function pointsProjectLabel(project: PointsProject) {
  return {
    VOLUNTEERING: '志愿服务',
    DUTY_SERVICE: '办公室值班',
    LEARNING_TASK: '学习任务',
    SOCIAL_PRACTICE: '社会实践',
    COMPETITION: '竞赛',
  }[project];
}

// statusText comes from the server; tone is presentation only and never invents a score.
export function pointsEntryTone(item: Pick<PointsEntry, 'state' | 'reasonCode'>) {
  if (item.reasonCode === 'REJECTED') return 'danger';
  return { COUNTED: 'success', PENDING: 'warning', NOT_COUNTED: 'muted', REVOKED: 'muted' }[
    item.state
  ];
}

export function competitionAwardLabel(award: CompetitionAward) {
  return {
    PARTICIPATION: '参与',
    SCHOOL: '校级获奖',
    PROVINCIAL: '省级获奖',
    NATIONAL_OR_ABOVE: '国家级及以上获奖',
  }[award];
}

export function competitionClaimView(
  claim: CompetitionClaim,
  organizations?: AcceptingOrganizations,
) {
  const pending = claim.status === 'PENDING';
  const cycleUnavailable =
    !!organizations &&
    !organizations.items.some(
      (item) =>
        item.organizationId === claim.submission.organizationId &&
        item.membershipId === claim.membershipId,
    );
  return {
    statusLabel: {
      PENDING: '待审核',
      APPROVED: '已通过',
      REJECTED: '已驳回',
      CLOSED: '本人已结束',
    }[claim.status],
    canClose: pointsProvider.closeReady && pending,
    acceptanceUnknown: pending && !organizations,
    cannotContinueReview: pending && cycleUnavailable,
    message:
      pending && cycleUnavailable
        ? '原成员周期/受理资格已失效，不能继续审核；可由本人结束待审申报，历史保留。结束后可按当前资格重新提交，旧申报不转交、不重开'
        : claim.status === 'CLOSED'
          ? '旧申报及材料已保留；新申报需重新核实资格、选择赛事并提交材料'
          : '',
  };
}

export function serviceOccurrenceText(occurrence: ServiceOccurrence) {
  return occurrence.kind === 'DATE'
    ? occurrence.date
    : `${occurrence.period.from} ~ ${occurrence.period.through}（${occurrence.sourceOrdinal}）`;
}

export function serviceProposalKindLabel(kind: ProposalKind) {
  return {
    MISSING_RECORD: '补录服务时长',
    ATTENDANCE_EXCEPTION: '考勤异常核实',
    DURATION_CORRECTION: '时长更正',
  }[kind];
}

export function serviceParticipantStateLabel(state: ParticipantState) {
  return {
    ASSIGNED: '已安排',
    REMOVED: '已移出安排',
    ABSENT: '已认定缺席',
    EFFECTIVE: '时长已认定',
    REVOKED: '认定已撤销',
  }[state];
}

export function serviceAttendanceIssueLabel(issue: AttendanceIssue) {
  return {
    MISSING_CHECK_IN: '缺少签到',
    MISSING_CHECK_OUT: '缺少签退',
    NO_EFFECTIVE_TIME: '有效时长不足一分钟',
  }[issue];
}

export function serviceRevisionActionLabel(action: 'RECOGNIZE' | 'CORRECT' | 'REVOKE') {
  return { RECOGNIZE: '首次认定', CORRECT: '时长更正', REVOKE: '撤销认定' }[action];
}

export function pointSubmissionView(
  eligibility?: PointEligibility,
  organizations?: AcceptingOrganizations,
  selected = '',
) {
  const items = organizations?.items ?? [];
  const selectedId =
    items.length === 1
      ? items[0].organizationId
      : items.some((item) => item.organizationId === selected)
        ? selected
        : '';
  return {
    items,
    selectedId,
    // Missing/failed responses are unknown, never an assertion of verified absence.
    qualificationKnown: !!eligibility && !!organizations,
    showApply: pointsProvider.submissionReady && eligibility?.eligible === true && items.length > 0,
    canSubmit: pointsProvider.submissionReady && eligibility?.eligible === true && !!selectedId,
    message: !pointsProvider.submissionReady
      ? '时长提议暂未开放'
      : !eligibility || !organizations
        ? '提议资格暂不可确认，请重新查询'
        : !eligibility.eligible
          ? eligibility.reason === 'NO_BINDING'
            ? '请先关联人员档案'
            : eligibility.reason === 'PERSON_UNAVAILABLE'
              ? '人员档案当前不可用'
              : eligibility.reason === 'NO_ACCEPTING_ORGANIZATION'
                ? '暂无合法受理组织，暂不能提议；历史记录保留'
                : '当前账号或有效业务阶段不满足提议条件'
          : !items.length
            ? '暂无合法受理组织，暂不能提议；历史记录保留'
            : !selectedId
              ? '请选择一个受理组织'
              : '',
  };
}

export function serviceProposalView(
  proposal: ServiceProposal,
  organizations?: AcceptingOrganizations,
) {
  const pending = proposal.status === 'PENDING';
  const cycleUnavailable =
    !!organizations &&
    !organizations.items.some(
      (item) =>
        item.organizationId === proposal.submission.organizationId &&
        item.membershipId === proposal.membershipId,
    );
  return {
    statusLabel: {
      PENDING: '待审核',
      APPROVED: '已通过',
      REJECTED: '已驳回',
      CLOSED: '本人已结束',
    }[proposal.status],
    canClose: pointsProvider.closeReady && pending,
    // Failed candidate reads do not establish that an original cycle has ended.
    acceptanceUnknown: pending && !organizations,
    cannotContinueReview: pending && cycleUnavailable,
    message:
      pending && cycleUnavailable
        ? '原成员周期/受理资格已失效，不能继续审核；可由本人结束待审提议，历史保留。结束后可按当前资格重新提交，旧提议不转交、不重开'
        : proposal.status === 'CLOSED'
          ? '旧提议及材料已保留；新提议需重新核实资格、选择目标并提交材料'
          : '',
  };
}
