// Hand-maintained consumer: Contracts bdd5a8a (service-hours, points, points-program).
// Recognized service facts remain the source; personal points are plan-scoped queries.
// The retired /points/service-summary surface is replaced by plans/summary/entries.
import { httpWithMeta } from '../../utils/request';
import { AuthError, HttpError, isNetworkError, isAuthError, isHttpError } from '../../utils/error';
import { getCurrentIdentity, watchCurrentIdentity } from '../../actions/current-user';
import {
  requireCurrentPerson,
  assertCurrentPerson,
  personBindingEpoch,
} from '../../services/person-binding';

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CLOSED';
export type ServiceCategory = 'VOLUNTEERING' | 'DUTY_SERVICE' | 'SOCIAL_PRACTICE';
export interface ServiceDateRange {
  from: string;
  through: string;
}
export type ServiceOccurrence =
  | { kind: 'DATE'; date: string }
  | { kind: 'PERIOD'; period: ServiceDateRange; sourceOrdinal: string };
export type ServiceAttendanceRule =
  | { mode: 'FIXED'; minutes: number }
  | { mode: 'CHECK_IN_OUT'; startsAt: string; endsAt: string }
  | { mode: 'MANUAL' };
export interface ServiceItem {
  itemId: string;
  organizationId: string;
  category: ServiceCategory;
  title: string;
  activityId?: string;
  status: 'ACTIVE' | 'CANCELLED';
  createdAt: string;
}
export interface ServiceSession {
  sessionId: string;
  itemId: string;
  title: string;
  occurrence: ServiceOccurrence;
  attendanceRule: ServiceAttendanceRule;
  status: 'ACTIVE' | 'CANCELLED';
}
export type ParticipantState = 'ASSIGNED' | 'REMOVED' | 'ABSENT' | 'EFFECTIVE' | 'REVOKED';
export type AttendanceIssue = 'MISSING_CHECK_IN' | 'MISSING_CHECK_OUT' | 'NO_EFFECTIVE_TIME';
export interface ServiceParticipant {
  personId: string;
  displayName: string;
  sessionId: string;
  source: 'PERSON_SELECTION' | 'ACTIVITY_REGISTRATION' | 'IMPORT' | 'PROPOSAL' | 'MANUAL';
  registrationId?: string;
  state: ParticipantState;
  checkInAt?: string;
  checkOutAt?: string;
  candidateMinutes?: number;
  recordId?: string;
  version: string;
  attendanceIssue?: AttendanceIssue;
}
export interface ServiceMyAssignment {
  item: ServiceItem;
  session: ServiceSession;
  participation: ServiceParticipant;
}
export interface ServiceRecord {
  recordId: string;
  itemId: string;
  itemTitle: string;
  sessionId: string;
  personId: string;
  personDisplayName: string;
  organizationId: string;
  category: ServiceCategory;
  occurrence: ServiceOccurrence;
  source: 'PARTICIPATION' | 'MANUAL' | 'IMPORT' | 'PROPOSAL';
  state: 'EFFECTIVE' | 'REVOKED';
  // SOCIAL_PRACTICE attendance-only facts omit minutes; VOLUNTEERING/DUTY_SERVICE keep them.
  minutes?: number;
  version: string;
  recognizedAt: string;
}
export interface ServiceRecordRevision {
  version: string;
  action: 'RECOGNIZE' | 'CORRECT' | 'REVOKE';
  minutes?: number;
  actorUserId: string;
  actedAt: string;
  reason?: string;
  proposalId?: string;
  importId?: string;
}
export interface ServiceRecordHistory {
  record: ServiceRecord;
  revisions: ServiceRecordRevision[];
}
export type ProposalKind = 'MISSING_RECORD' | 'ATTENDANCE_EXCEPTION' | 'DURATION_CORRECTION';
export type ProposalTarget =
  | { kind: 'SESSION'; sessionId: string }
  | { kind: 'RECORD'; recordId: string; expectedVersion: string }
  | { kind: 'OFFLINE'; title: string; date: string };
export interface ProposalCreate {
  organizationId: string;
  category: ServiceCategory;
  kind: ProposalKind;
  target: ProposalTarget;
  // Optional: SOCIAL_PRACTICE may claim confirmed attendance without trusted minutes.
  claimedMinutes?: number;
  description: string;
  fileIds?: string[];
}
export interface ProposalDecision {
  actorUserId: string;
  decidedAt: string;
  reason: string;
  recognizedMinutes?: number;
  recordId?: string;
  recordVersion?: string;
}
export interface ServiceProposal {
  proposalId: string;
  personId: string;
  personDisplayName: string;
  submittedUserId: string;
  submittedBindingId: string;
  membershipId: string;
  submittedAt: string;
  submission: ProposalCreate;
  status: ProposalStatus;
  resolution?: ProposalDecision;
}
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}
export interface CursorQuery {
  cursor?: string;
  limit?: number;
}
export interface DateRangeQuery {
  from?: string;
  through?: string;
}
export type PointEligibility = { evaluatedAt: string } & (
  | { eligible: true; reason?: never }
  | {
      eligible: false;
      reason:
        | 'BUSINESS_STAGE_INELIGIBLE'
        | 'ACCOUNT_UNAVAILABLE'
        | 'NO_ACCEPTING_ORGANIZATION'
        | 'NO_BINDING'
        | 'PERSON_UNAVAILABLE';
    }
);
export interface AcceptingOrganization {
  organizationId: string;
  name: string;
  membershipId: string;
}
export interface AcceptingOrganizations {
  evaluatedAt: string;
  items: AcceptingOrganization[];
}
export interface FileDeclaration {
  fileName: string;
  kind: 'IMAGE' | 'PDF' | 'WORD' | 'VIDEO';
  contentType:
    | 'image/jpeg'
    | 'image/png'
    | 'image/webp'
    | 'video/mp4'
    | 'application/pdf'
    | 'application/msword'
    | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  sizeBytes: number;
}
export interface PointFile extends FileDeclaration {
  fileId: string;
  ownerUserId: string;
  createdAt: string;
  // Bound files carry exactly one of proposalId / competitionClaimId; unbound files expire.
  proposalId?: string;
  competitionClaimId?: string;
  unboundExpiresAt?: string;
}
export interface PointFileCredentials {
  uploadId: string;
  uploadExpiresAt: string;
  bucket: string;
  region: string;
  objectKeys: string[];
  tmpSecretId: string;
  tmpSecretKey: string;
  sessionToken: string;
  expiredTime: number;
  customDomain?: string | null;
}
export interface PointFileAccess {
  url: string;
  expiresAt: string;
}

// ---- Unified points program (contracts/api/{schemas,paths}/points-program.yaml) ----
export type PointsProject =
  | 'VOLUNTEERING'
  | 'DUTY_SERVICE'
  | 'LEARNING_TASK'
  | 'SOCIAL_PRACTICE'
  | 'COMPETITION';
export type PointsQueryStatus = 'COUNTED' | 'PENDING' | 'NOT_COUNTED' | 'REVOKED';
export type PointsReasonCode =
  | 'PENDING_REVIEW'
  | 'AWAITING_CALCULATION'
  | 'LATE_NOT_ELIGIBLE'
  | 'REJECTED'
  | 'CLASSIFICATION_REQUIRED'
  | 'RULE_NOT_APPLICABLE'
  | 'COUNTED'
  | 'INVALIDATED'
  | 'OUTSIDE_PERIOD';
export interface PointsPlanRevisionRef {
  planId: string;
  revisionId: string;
}
export interface PointsPlan {
  planId: string;
  organizationId: string;
  name: string;
  status: 'ACTIVE' | 'RETIRED';
  version: string;
  latestRevisionId?: string;
}
export interface PointsProjectSummary {
  project: PointsProject;
  points: string;
  count: number;
  minutes?: number;
}
export interface PointsSummary {
  plan: PointsPlan;
  period: ServiceDateRange;
  personId: string;
  evaluatedAt: string;
  totalPoints: string;
  projects: PointsProjectSummary[];
}
export type PointsEntrySource =
  | { kind: 'LEARNING_TASK'; taskId: string; assignmentId: string; submissionId?: string }
  | { kind: 'SERVICE_PARTICIPATION'; recordId: string; sessionId: string }
  | { kind: 'COMPETITION'; recordId: string; claimId: string };
export interface PointsEntryChange {
  changedAt: string;
  previousPoints?: string;
  currentPoints?: string;
  reason: string;
}
export interface PointsEntry {
  entryId: string;
  personId: string;
  organizationId: string;
  plan: PointsPlanRevisionRef;
  project: PointsProject;
  scopePeriod: ServiceDateRange;
  source: PointsEntrySource;
  state: PointsQueryStatus;
  reasonCode: PointsReasonCode;
  title: string;
  statusText: string;
  points?: string;
  minutes?: number;
  postedAt?: string;
  previousPoints?: string;
  changeReason?: string;
  updatedAt: string;
  version: string;
  changes?: PointsEntryChange[];
}
export interface PointsIntakeOption {
  project: 'VOLUNTEERING' | 'DUTY_SERVICE' | 'SOCIAL_PRACTICE' | 'COMPETITION';
  organizationId: string;
  plan: PointsPlanRevisionRef;
  title: string;
  intake: 'SERVICE_PROPOSAL' | 'COMPETITION_CLAIM';
  evidenceRequirements?: string;
  acceptedEventTypes?: string[];
}
export type CompetitionAward = 'PARTICIPATION' | 'SCHOOL' | 'PROVINCIAL' | 'NATIONAL_OR_ABOVE';
export interface CompetitionEdition {
  editionId: string;
  organizationId: string;
  name: string;
  organizer: string;
  edition: string;
  discipline?: string;
  eventType?: string;
}
export interface CompetitionClaimCreate {
  organizationId: string;
  plan: PointsPlanRevisionRef;
  registeredEditionId?: string;
  eventName?: string;
  organizer?: string;
  edition?: string;
  discipline?: string;
  occurredOn?: string;
  claimedAward: CompetitionAward;
  description: string;
  fileIds: string[];
  eventType?: string;
}
export interface CompetitionClaim {
  claimId: string;
  version: string;
  personId: string;
  submittedUserId: string;
  submittedBindingId: string;
  membershipId: string;
  submittedAt: string;
  submission: CompetitionClaimCreate;
  status: ProposalStatus;
  recordId?: string;
  decidedByUserId?: string;
  decidedAt?: string;
  decisionReason?: string;
}

const base = '/v1/users/me/points';
const assignmentBase = '/v1/users/me/service-assignments';
const options = { auth: 'required' as const, retryAuth: false, sensitive: true };
let generation = 0;
let owner = getCurrentIdentity().id;
watchCurrentIdentity(() => {
  const next = getCurrentIdentity().id;
  if (owner !== next) {
    owner = next;
    generation++;
  }
});
// Identity is used only to reject stale/cross-account results, never to grant eligibility.
export function pointSession() {
  const userId = getCurrentIdentity().id,
    revision = generation;
  const bindingRevision = personBindingEpoch();
  if (!userId) throw new AuthError();
  return () => {
    if (
      revision !== generation ||
      userId !== getCurrentIdentity().id ||
      bindingRevision !== personBindingEpoch()
    )
      throw new AuthError('账号或人员绑定已变化');
    return userId;
  };
}
function invalid(): never {
  throw new HttpError(502, 'Invalid service-hours response', {
    userMessage: '服务时长响应异常，请重新查询',
  });
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
export function pointId(value: unknown): string {
  if (typeof value !== 'string' || !value.length || Array.from(value).length > 128)
    return invalid();
  return value;
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > max)
    return invalid();
  return value;
}
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    return invalid();
  return value;
}
function time(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    return invalid();
  return value;
}
export function serviceDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return invalid();
  const parsed = new Date(`${value}T00:00:00Z`);
  // Reject rolled-over dates such as 2026-11-31 that Date.parse would silently normalize.
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    return invalid();
  return value;
}
function decimal(value: unknown): string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)\.[0-9]{2}$/.test(value)) return invalid();
  return value;
}
function absent(raw: Record<string, unknown>, keys: string[]) {
  if (keys.some((k) => k in raw)) invalid();
}
function enumOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) return invalid();
  return value as T;
}
function only(raw: Record<string, unknown>, keys: string[]) {
  if (Object.keys(raw).some((k) => !keys.includes(k))) invalid();
}
function occurrence(value: unknown): ServiceOccurrence {
  const r = object(value);
  if (r.kind === 'DATE') {
    only(r, ['kind', 'date']);
    return { kind: 'DATE', date: serviceDate(r.date) };
  }
  if (r.kind !== 'PERIOD') return invalid();
  only(r, ['kind', 'period', 'sourceOrdinal']);
  const period = object(r.period);
  only(period, ['from', 'through']);
  const from = serviceDate(period.from),
    through = serviceDate(period.through);
  if (from > through) invalid();
  return { kind: 'PERIOD', period: { from, through }, sourceOrdinal: text(r.sourceOrdinal, 200) };
}
function attendanceRule(value: unknown): ServiceAttendanceRule {
  const r = object(value);
  if (r.mode === 'FIXED') {
    only(r, ['mode', 'minutes']);
    return { mode: 'FIXED', minutes: integer(r.minutes, 1, 2147483647) };
  }
  if (r.mode === 'CHECK_IN_OUT') {
    only(r, ['mode', 'startsAt', 'endsAt']);
    const startsAt = time(r.startsAt),
      endsAt = time(r.endsAt);
    if (Date.parse(startsAt) >= Date.parse(endsAt)) invalid();
    return { mode: 'CHECK_IN_OUT', startsAt, endsAt };
  }
  if (r.mode !== 'MANUAL') return invalid();
  only(r, ['mode']);
  return { mode: 'MANUAL' };
}
function item(value: unknown): ServiceItem {
  const r = object(value);
  const result: ServiceItem = {
    itemId: pointId(r.itemId),
    organizationId: pointId(r.organizationId),
    category: serviceCategory(r.category),
    title: text(r.title, 200),
    status: enumOf(r.status, ['ACTIVE', 'CANCELLED'] as const),
    createdAt: time(r.createdAt),
  };
  if ('activityId' in r) result.activityId = pointId(r.activityId);
  return result;
}
function session(value: unknown): ServiceSession {
  const r = object(value);
  return {
    sessionId: pointId(r.sessionId),
    itemId: pointId(r.itemId),
    title: text(r.title, 200),
    occurrence: occurrence(r.occurrence),
    attendanceRule: attendanceRule(r.attendanceRule),
    status: enumOf(r.status, ['ACTIVE', 'CANCELLED'] as const),
  };
}
function participant(value: unknown, personId: string): ServiceParticipant {
  const r = object(value);
  const pid = pointId(r.personId);
  if (pid !== personId) invalid();
  const result: ServiceParticipant = {
    personId: pid,
    displayName: text(r.displayName, 200),
    sessionId: pointId(r.sessionId),
    source: enumOf(r.source, [
      'PERSON_SELECTION',
      'ACTIVITY_REGISTRATION',
      'IMPORT',
      'PROPOSAL',
      'MANUAL',
    ] as const),
    state: enumOf(r.state, ['ASSIGNED', 'REMOVED', 'ABSENT', 'EFFECTIVE', 'REVOKED'] as const),
    version: text(r.version, 128),
  };
  if ('registrationId' in r) result.registrationId = pointId(r.registrationId);
  if ('checkInAt' in r) result.checkInAt = time(r.checkInAt);
  if ('checkOutAt' in r) result.checkOutAt = time(r.checkOutAt);
  if ('candidateMinutes' in r) result.candidateMinutes = integer(r.candidateMinutes, 1, 2147483647);
  if ('recordId' in r) result.recordId = pointId(r.recordId);
  if ('attendanceIssue' in r)
    result.attendanceIssue = enumOf(r.attendanceIssue, [
      'MISSING_CHECK_IN',
      'MISSING_CHECK_OUT',
      'NO_EFFECTIVE_TIME',
    ] as const);
  return result;
}
function assignment(value: unknown, personId: string): ServiceMyAssignment {
  const r = object(value);
  const result = {
    item: item(r.item),
    session: session(r.session),
    participation: participant(r.participation, personId),
  };
  if (
    result.session.itemId !== result.item.itemId ||
    result.participation.sessionId !== result.session.sessionId
  )
    invalid();
  return result;
}
const serviceCategories = ['VOLUNTEERING', 'DUTY_SERVICE', 'SOCIAL_PRACTICE'] as const;
function serviceCategory(value: unknown): ServiceCategory {
  return enumOf(value, serviceCategories);
}
function record(value: unknown, personId: string): ServiceRecord {
  const r = object(value);
  const pid = pointId(r.personId);
  if (pid !== personId) invalid();
  const result: ServiceRecord = {
    recordId: pointId(r.recordId),
    itemId: pointId(r.itemId),
    itemTitle: text(r.itemTitle, 200),
    sessionId: pointId(r.sessionId),
    personId: pid,
    personDisplayName: text(r.personDisplayName, 200),
    organizationId: pointId(r.organizationId),
    category: serviceCategory(r.category),
    occurrence: occurrence(r.occurrence),
    source: enumOf(r.source, ['PARTICIPATION', 'MANUAL', 'IMPORT', 'PROPOSAL'] as const),
    state: enumOf(r.state, ['EFFECTIVE', 'REVOKED'] as const),
    version: text(r.version, 128),
    recognizedAt: time(r.recognizedAt),
  };
  if ('minutes' in r) result.minutes = integer(r.minutes, 1, 2147483647);
  return result;
}
function revision(value: unknown): ServiceRecordRevision {
  const r = object(value);
  const result: ServiceRecordRevision = {
    version: text(r.version, 128),
    action: enumOf(r.action, ['RECOGNIZE', 'CORRECT', 'REVOKE'] as const),
    actorUserId: pointId(r.actorUserId),
    actedAt: time(r.actedAt),
  };
  if ('minutes' in r) result.minutes = integer(r.minutes, 1, 2147483647);
  if ('reason' in r) result.reason = text(r.reason, 2000);
  if ('proposalId' in r) result.proposalId = pointId(r.proposalId);
  if ('importId' in r) result.importId = pointId(r.importId);
  return result;
}
function recordHistory(value: unknown, personId: string): ServiceRecordHistory {
  const r = object(value);
  const result = { record: record(r.record, personId), revisions: [] as ServiceRecordRevision[] };
  if (!Array.isArray(r.revisions) || !r.revisions.length) invalid();
  result.revisions = (r.revisions as unknown[]).map(revision);
  return result;
}
function proposalFileIds(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 9) return invalid();
  const result = value.map(pointId);
  if (new Set(result).size !== result.length) return invalid();
  return result;
}
function proposalTarget(value: unknown): ProposalTarget {
  const r = object(value);
  if (r.kind === 'SESSION') {
    only(r, ['kind', 'sessionId']);
    return { kind: 'SESSION', sessionId: pointId(r.sessionId) };
  }
  if (r.kind === 'RECORD') {
    only(r, ['kind', 'recordId', 'expectedVersion']);
    return {
      kind: 'RECORD',
      recordId: pointId(r.recordId),
      expectedVersion: text(r.expectedVersion, 128),
    };
  }
  if (r.kind !== 'OFFLINE') return invalid();
  only(r, ['kind', 'title', 'date']);
  return { kind: 'OFFLINE', title: text(r.title, 200), date: serviceDate(r.date) };
}
export function proposalBody(value: unknown): ProposalCreate {
  const r = object(value);
  only(r, [
    'organizationId',
    'category',
    'kind',
    'target',
    'claimedMinutes',
    'description',
    'fileIds',
  ]);
  const result: ProposalCreate = {
    organizationId: pointId(r.organizationId),
    category: serviceCategory(r.category),
    kind: enumOf(r.kind, [
      'MISSING_RECORD',
      'ATTENDANCE_EXCEPTION',
      'DURATION_CORRECTION',
    ] as const),
    target: proposalTarget(r.target),
    description: text(r.description, 2000),
  };
  if ('claimedMinutes' in r) result.claimedMinutes = integer(r.claimedMinutes, 1, 2147483647);
  // Normalize to an explicit array so the server echo compares deterministically.
  result.fileIds = proposalFileIds(r.fileIds);
  return result;
}
function proposal(value: unknown, personId: string): ServiceProposal {
  const r = object(value);
  const pid = pointId(r.personId);
  if (pid !== personId) invalid();
  const result: ServiceProposal = {
    proposalId: pointId(r.proposalId),
    personId: pid,
    personDisplayName: text(r.personDisplayName, 200),
    submittedUserId: pointId(r.submittedUserId),
    submittedBindingId: pointId(r.submittedBindingId),
    membershipId: pointId(r.membershipId),
    submittedAt: time(r.submittedAt),
    submission: proposalBody(r.submission),
    status: enumOf(r.status, ['PENDING', 'APPROVED', 'REJECTED', 'CLOSED'] as const),
  };
  if (result.status === 'PENDING') absent(r, ['resolution']);
  else {
    const d = object(r.resolution);
    const resolution: ProposalDecision = {
      actorUserId: pointId(d.actorUserId),
      decidedAt: time(d.decidedAt),
      reason: text(d.reason, 2000),
    };
    if (result.status === 'APPROVED') {
      // Approvals always carry the recognized record; VOLUNTEERING/DUTY_SERVICE also carry
      // recognized minutes, while SOCIAL_PRACTICE attendance-only approvals omit them.
      resolution.recordId = pointId(d.recordId);
      resolution.recordVersion = text(d.recordVersion, 128);
      if (result.submission.category !== 'SOCIAL_PRACTICE' || 'recognizedMinutes' in d)
        resolution.recognizedMinutes = integer(d.recognizedMinutes, 1, 2147483647);
    } else absent(d, ['recognizedMinutes', 'recordId', 'recordVersion']);
    result.resolution = resolution;
  }
  return result;
}
const mime = {
  VIDEO: ['video/mp4'],
  IMAGE: ['image/jpeg', 'image/png', 'image/webp'],
  PDF: ['application/pdf'],
  WORD: [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
};
export function fileDeclaration(value: FileDeclaration): FileDeclaration {
  const r = object(value);
  only(r, ['fileName', 'kind', 'contentType', 'sizeBytes']);
  text(r.fileName, 255);
  integer(r.sizeBytes, 1, 10485760);
  if (
    !Object.prototype.hasOwnProperty.call(mime, String(r.kind)) ||
    !mime[r.kind as keyof typeof mime].includes(String(r.contentType))
  )
    invalid();
  return {
    fileName: r.fileName,
    kind: r.kind,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
  } as FileDeclaration;
}
function file(value: unknown, userId: string): PointFile {
  const r = object(value);
  fileDeclaration({
    fileName: r.fileName,
    kind: r.kind,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
  } as FileDeclaration);
  pointId(r.fileId);
  pointId(r.ownerUserId);
  time(r.createdAt);
  if ('proposalId' in r) {
    pointId(r.proposalId);
    absent(r, ['unboundExpiresAt', 'competitionClaimId']);
  } else if ('competitionClaimId' in r) {
    pointId(r.competitionClaimId);
    absent(r, ['unboundExpiresAt', 'proposalId']);
  } else {
    if (r.ownerUserId !== userId) invalid();
    time(r.unboundExpiresAt);
  }
  return r as unknown as PointFile;
}
export function pointKey(key: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)) throw new Error('积分操作幂等标识无效');
  return key;
}
export function newPointKey(): string {
  return `points_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}
async function read<T>(
  url: string,
  parse: (value: unknown, userId: string, personId: string) => T,
  query?: unknown,
  needsPerson = true,
): Promise<T> {
  const session = pointSession();
  const binding = needsPerson ? await requireCurrentPerson() : null;
  session();
  const response = await httpWithMeta.get(url, query, options);
  if (response.statusCode !== 200) invalid();
  if (binding) await assertCurrentPerson(binding);
  return parse(response.data, session(), binding?.personId ?? '');
}
async function write<T>(
  url: string,
  body: unknown,
  key: string,
  status: number,
  parse: (value: unknown, userId: string, personId: string) => T,
): Promise<T> {
  const session = pointSession();
  const binding = await requireCurrentPerson();
  session();
  const response = await httpWithMeta.post(url, body, {
    ...options,
    headers: { 'Idempotency-Key': pointKey(key) },
  });
  if (response.statusCode !== status) invalid();
  await assertCurrentPerson(binding);
  return parse(response.data, session(), binding.personId);
}
function rangeQuery(query: DateRangeQuery) {
  const result: DateRangeQuery = {};
  if (query.from !== undefined) result.from = serviceDate(query.from);
  if (query.through !== undefined) result.through = serviceDate(query.through);
  if (result.from && result.through && result.from > result.through)
    throw new Error('起始日不能晚于截止日');
  return result;
}
function cursorQuery(query: CursorQuery) {
  const result: { cursor?: string; limit: number } = { limit: integer(query.limit ?? 20, 1, 100) };
  if (query.cursor !== undefined) result.cursor = text(query.cursor, 1000);
  return result;
}
function cursorPage<T>(value: unknown, limit: number, parse: (value: unknown) => T): CursorPage<T> {
  const r = object(value);
  if (!Array.isArray(r.items) || r.items.length > limit) invalid();
  if (r.nextCursor !== null && (typeof r.nextCursor !== 'string' || !r.nextCursor.length))
    invalid();
  return {
    items: (r.items as unknown[]).map(parse),
    nextCursor: r.nextCursor,
  };
}
export const getMyPointsEligibility = () =>
  read(
    base + '/eligibility',
    (value) => {
      const r = object(value);
      time(r.evaluatedAt);
      if (r.eligible === true) absent(r, ['reason']);
      else if (
        r.eligible !== false ||
        ![
          'BUSINESS_STAGE_INELIGIBLE',
          'ACCOUNT_UNAVAILABLE',
          'NO_ACCEPTING_ORGANIZATION',
          'NO_BINDING',
          'PERSON_UNAVAILABLE',
        ].includes(String(r.reason))
      )
        invalid();
      return r as unknown as PointEligibility;
    },
    undefined,
    false,
  );
export const listMyPointAcceptingOrganizations = () =>
  read(base + '/accepting-organizations', (value) => {
    const r = object(value);
    time(r.evaluatedAt);
    if (!Array.isArray(r.items)) invalid();
    const items = (r.items as unknown[]).map((value) => {
      const item = object(value);
      return {
        organizationId: pointId(item.organizationId),
        name: text(item.name, 128),
        membershipId: pointId(item.membershipId),
      };
    });
    if (new Set(items.map((item) => item.organizationId)).size !== items.length) invalid();
    return { evaluatedAt: r.evaluatedAt as string, items };
  });
export function proposalCloseBody(value: { reason: string }) {
  const r = object(value);
  only(r, ['reason']);
  return { reason: text(r.reason, 2000) };
}
export function createServiceProposal(input: ProposalCreate, key: string) {
  const body = proposalBody(input);
  return write(base + '/service-proposals', body, key, 201, (v, _u, p) => {
    const result = proposal(v, p);
    // The server echo must preserve the submitted intent; array order is meaningful.
    if (JSON.stringify(result.submission) !== JSON.stringify(body)) invalid();
    return result;
  });
}
export const closeMyServiceProposal = (proposalId: string, body: { reason: string }, key: string) =>
  write(
    `${base}/service-proposals/${encodeURIComponent(pointId(proposalId))}:close`,
    proposalCloseBody(body),
    key,
    200,
    (v, _u, p) => {
      const result = proposal(v, p);
      if (result.proposalId !== proposalId || result.status !== 'CLOSED') invalid();
      return result;
    },
  );
export const getMyServiceProposal = (proposalId: string) =>
  read(`${base}/service-proposals/${encodeURIComponent(pointId(proposalId))}`, (v, _u, p) => {
    const result = proposal(v, p);
    if (result.proposalId !== proposalId) invalid();
    return result;
  });
export function listMyServiceProposals(query: CursorQuery & { status?: ProposalStatus } = {}) {
  only(object(query), ['cursor', 'limit', 'status']);
  const page = cursorQuery(query);
  if (
    query.status !== undefined &&
    !['PENDING', 'APPROVED', 'REJECTED', 'CLOSED'].includes(query.status)
  )
    invalid();
  return read(
    base + '/service-proposals',
    (v, _u, personId) => {
      const result = cursorPage(v, page.limit, (item) => proposal(item, personId));
      if (query.status && result.items.some((i) => i.status !== query.status)) invalid();
      return result;
    },
    { ...page, ...(query.status ? { status: query.status } : {}) },
  );
}
export function listMyServiceRecords(
  query: CursorQuery & DateRangeQuery & { category?: ServiceCategory } = {},
) {
  only(object(query), ['cursor', 'limit', 'from', 'through', 'category']);
  const page = cursorQuery(query),
    range = rangeQuery(query);
  if (query.category !== undefined && !serviceCategories.includes(query.category)) invalid();
  return read(
    base + '/service-records',
    (v, _u, personId) => {
      const result = cursorPage(v, page.limit, (item) => record(item, personId));
      if (query.category && result.items.some((i) => i.category !== query.category)) invalid();
      return result;
    },
    { ...page, ...range, ...(query.category ? { category: query.category } : {}) },
  );
}
export const getMyServiceRecordHistory = (recordId: string) =>
  read(`${base}/service-records/${encodeURIComponent(pointId(recordId))}`, (v, _u, p) => {
    const result = recordHistory(v, p);
    if (result.record.recordId !== recordId) invalid();
    return result;
  });
export function listMyServiceAssignments(query: CursorQuery = {}) {
  only(object(query), ['cursor', 'limit']);
  const page = cursorQuery(query);
  return read(
    assignmentBase,
    (v, _u, personId) => cursorPage(v, page.limit, (item) => assignment(item, personId)),
    page,
  );
}
export const getMyServiceAssignment = (sessionId: string) =>
  read(`${assignmentBase}/${encodeURIComponent(pointId(sessionId))}`, (v, _u, p) => {
    const result = assignment(v, p);
    if (result.session.sessionId !== sessionId) invalid();
    return result;
  });
export const checkInMyService = (sessionId: string, key: string) =>
  write(
    `${assignmentBase}/${encodeURIComponent(pointId(sessionId))}:check-in`,
    undefined,
    key,
    200,
    (v, _u, p) => {
      const result = assignment(v, p);
      if (result.session.sessionId !== sessionId || !result.participation.checkInAt) invalid();
      return result;
    },
  );
export const checkOutMyService = (sessionId: string, key: string) =>
  write(
    `${assignmentBase}/${encodeURIComponent(pointId(sessionId))}:check-out`,
    undefined,
    key,
    200,
    (v, _u, p) => {
      const result = assignment(v, p);
      if (result.session.sessionId !== sessionId || !result.participation.checkOutAt) invalid();
      return result;
    },
  );
export function createPointFileUploadCredentials(files: FileDeclaration[], key: string) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 9) invalid();
  const body = { files: files.map(fileDeclaration) };
  return write(base + '/file-upload-credentials', body, key, 200, (value) => {
    const r = object(value);
    pointId(r.uploadId);
    time(r.uploadExpiresAt);
    for (const k of ['bucket', 'region', 'tmpSecretId', 'tmpSecretKey', 'sessionToken'])
      text(r[k], 10000);
    if (
      !Array.isArray(r.objectKeys) ||
      r.objectKeys.length !== body.files.length ||
      new Set(r.objectKeys).size !== r.objectKeys.length
    )
      invalid();
    r.objectKeys.forEach((k) => text(k, 10000));
    if (
      r.customDomain !== undefined &&
      r.customDomain !== null &&
      typeof r.customDomain !== 'string'
    )
      invalid();
    if (integer(r.expiredTime, 1) * 1000 !== Date.parse(r.uploadExpiresAt as string)) invalid();
    return r as unknown as PointFileCredentials;
  });
}
export const registerPointFile = (uploadId: string, fileIndex: number, key: string) =>
  write(
    base + '/files',
    {
      uploadId: pointId(uploadId),
      fileIndex: integer(fileIndex, 0, 8),
    },
    key,
    201,
    file,
  );
export const getMyPointFile = (fileId: string) =>
  read(`${base}/files/${encodeURIComponent(pointId(fileId))}`, (v, u) => {
    const result = file(v, u);
    if (result.fileId !== fileId) invalid();
    return result;
  });
export const getMyPointFileAccess = (fileId: string) =>
  read(`${base}/files/${encodeURIComponent(pointId(fileId))}/access`, (value) => {
    const r = object(value);
    time(r.expiresAt);
    if (typeof r.url !== 'string' || !/^https:\/\/[^/\s?#@]+(?:[/?#]|$)/i.test(r.url)) invalid();
    return { url: r.url, expiresAt: r.expiresAt } as PointFileAccess;
  });

// ---- Unified points program consumers ----
const pointsProjects = [
  'VOLUNTEERING',
  'DUTY_SERVICE',
  'LEARNING_TASK',
  'SOCIAL_PRACTICE',
  'COMPETITION',
] as const;
const pointsReasonCodes = [
  'PENDING_REVIEW',
  'AWAITING_CALCULATION',
  'LATE_NOT_ELIGIBLE',
  'REJECTED',
  'CLASSIFICATION_REQUIRED',
  'RULE_NOT_APPLICABLE',
  'COUNTED',
  'INVALIDATED',
  'OUTSIDE_PERIOD',
] as const;
const competitionAwards = ['PARTICIPATION', 'SCHOOL', 'PROVINCIAL', 'NATIONAL_OR_ABOVE'] as const;
function planRef(value: unknown): PointsPlanRevisionRef {
  const r = object(value);
  only(r, ['planId', 'revisionId']);
  return { planId: pointId(r.planId), revisionId: pointId(r.revisionId) };
}
function plan(value: unknown): PointsPlan {
  const r = object(value);
  const result: PointsPlan = {
    planId: pointId(r.planId),
    organizationId: pointId(r.organizationId),
    name: text(r.name, 200),
    status: enumOf(r.status, ['ACTIVE', 'RETIRED'] as const),
    version: text(r.version, 128),
  };
  if ('latestRevisionId' in r) result.latestRevisionId = pointId(r.latestRevisionId);
  return result;
}
function dateRange(value: unknown): ServiceDateRange {
  const r = object(value);
  only(r, ['from', 'through']);
  const from = serviceDate(r.from),
    through = serviceDate(r.through);
  if (from > through) invalid();
  return { from, through };
}
function projectSummary(value: unknown): PointsProjectSummary {
  const r = object(value);
  const result: PointsProjectSummary = {
    project: enumOf(r.project, pointsProjects),
    points: decimal(r.points),
    count: integer(r.count, 0),
  };
  if ('minutes' in r) result.minutes = integer(r.minutes, 0);
  return result;
}
function entrySource(value: unknown): PointsEntrySource {
  const r = object(value);
  if (r.kind === 'LEARNING_TASK') {
    only(r, ['kind', 'taskId', 'assignmentId', 'submissionId']);
    const result: PointsEntrySource = {
      kind: 'LEARNING_TASK',
      taskId: pointId(r.taskId),
      assignmentId: pointId(r.assignmentId),
    };
    if ('submissionId' in r) result.submissionId = pointId(r.submissionId);
    return result;
  }
  if (r.kind === 'SERVICE_PARTICIPATION') {
    only(r, ['kind', 'recordId', 'sessionId']);
    return {
      kind: 'SERVICE_PARTICIPATION',
      recordId: pointId(r.recordId),
      sessionId: pointId(r.sessionId),
    };
  }
  if (r.kind !== 'COMPETITION') return invalid();
  only(r, ['kind', 'recordId', 'claimId']);
  return { kind: 'COMPETITION', recordId: pointId(r.recordId), claimId: pointId(r.claimId) };
}
function entryChange(value: unknown): PointsEntryChange {
  const r = object(value);
  const result: PointsEntryChange = { changedAt: time(r.changedAt), reason: text(r.reason, 2000) };
  if ('previousPoints' in r) result.previousPoints = decimal(r.previousPoints);
  if ('currentPoints' in r) result.currentPoints = decimal(r.currentPoints);
  return result;
}
function entry(value: unknown, personId: string): PointsEntry {
  const r = object(value);
  const pid = pointId(r.personId);
  if (pid !== personId) invalid();
  const result: PointsEntry = {
    entryId: pointId(r.entryId),
    personId: pid,
    organizationId: pointId(r.organizationId),
    plan: planRef(r.plan),
    project: enumOf(r.project, pointsProjects),
    scopePeriod: dateRange(r.scopePeriod),
    source: entrySource(r.source),
    state: enumOf(r.state, ['COUNTED', 'PENDING', 'NOT_COUNTED', 'REVOKED'] as const),
    reasonCode: enumOf(r.reasonCode, pointsReasonCodes),
    title: text(r.title, 200),
    statusText: text(r.statusText, 200),
    updatedAt: time(r.updatedAt),
    version: text(r.version, 128),
  };
  if ('points' in r) result.points = decimal(r.points);
  if ('minutes' in r) result.minutes = integer(r.minutes, 0);
  if ('postedAt' in r) result.postedAt = time(r.postedAt);
  if ('previousPoints' in r) result.previousPoints = decimal(r.previousPoints);
  if ('changeReason' in r) result.changeReason = text(r.changeReason, 2000);
  if ('changes' in r) {
    if (!Array.isArray(r.changes)) invalid();
    result.changes = (r.changes as unknown[]).map(entryChange);
  }
  return result;
}
function intakeOption(value: unknown): PointsIntakeOption {
  const r = object(value);
  const result: PointsIntakeOption = {
    project: enumOf(r.project, [
      'VOLUNTEERING',
      'DUTY_SERVICE',
      'SOCIAL_PRACTICE',
      'COMPETITION',
    ] as const),
    organizationId: pointId(r.organizationId),
    plan: planRef(r.plan),
    title: text(r.title, 200),
    intake: enumOf(r.intake, ['SERVICE_PROPOSAL', 'COMPETITION_CLAIM'] as const),
  };
  if ('evidenceRequirements' in r) result.evidenceRequirements = text(r.evidenceRequirements, 2000);
  if ('acceptedEventTypes' in r) {
    if (!Array.isArray(r.acceptedEventTypes)) invalid();
    const types = (r.acceptedEventTypes as unknown[]).map((item) => text(item, 120));
    if (new Set(types).size !== types.length) invalid();
    result.acceptedEventTypes = types;
  }
  return result;
}
function edition(value: unknown): CompetitionEdition {
  const r = object(value);
  const result: CompetitionEdition = {
    editionId: pointId(r.editionId),
    organizationId: pointId(r.organizationId),
    name: text(r.name, 200),
    organizer: text(r.organizer, 200),
    edition: text(r.edition, 200),
  };
  if ('discipline' in r) result.discipline = text(r.discipline, 200);
  if ('eventType' in r) result.eventType = text(r.eventType, 120);
  return result;
}
export function claimBody(value: unknown): CompetitionClaimCreate {
  const r = object(value);
  only(r, [
    'organizationId',
    'plan',
    'registeredEditionId',
    'eventName',
    'organizer',
    'edition',
    'discipline',
    'occurredOn',
    'claimedAward',
    'description',
    'fileIds',
    'eventType',
  ]);
  if (!Array.isArray(r.fileIds) || r.fileIds.length < 1 || r.fileIds.length > 9) invalid();
  const fileIds = (r.fileIds as unknown[]).map(pointId);
  if (new Set(fileIds).size !== fileIds.length) invalid();
  // Fixed key order keeps the server echo comparison deterministic.
  const result: CompetitionClaimCreate = {
    organizationId: pointId(r.organizationId),
    plan: planRef(r.plan),
    claimedAward: enumOf(r.claimedAward, competitionAwards),
    description: text(r.description, 2000),
    fileIds,
  };
  if ('registeredEditionId' in r) {
    result.registeredEditionId = pointId(r.registeredEditionId);
    absent(r, ['eventName', 'organizer', 'edition', 'discipline']);
  } else {
    result.eventName = text(r.eventName, 200);
    result.organizer = text(r.organizer, 200);
    result.edition = text(r.edition, 200);
    if ('discipline' in r) result.discipline = text(r.discipline, 200);
  }
  if ('occurredOn' in r) result.occurredOn = serviceDate(r.occurredOn);
  if ('eventType' in r) result.eventType = text(r.eventType, 120);
  return result;
}
function claim(value: unknown, personId: string): CompetitionClaim {
  const r = object(value);
  const pid = pointId(r.personId);
  if (pid !== personId) invalid();
  const result: CompetitionClaim = {
    claimId: pointId(r.claimId),
    version: text(r.version, 128),
    personId: pid,
    submittedUserId: pointId(r.submittedUserId),
    submittedBindingId: pointId(r.submittedBindingId),
    membershipId: pointId(r.membershipId),
    submittedAt: time(r.submittedAt),
    submission: claimBody(r.submission),
    status: enumOf(r.status, ['PENDING', 'APPROVED', 'REJECTED', 'CLOSED'] as const),
  };
  if ('recordId' in r) result.recordId = pointId(r.recordId);
  if ('decidedByUserId' in r) result.decidedByUserId = pointId(r.decidedByUserId);
  if ('decidedAt' in r) result.decidedAt = time(r.decidedAt);
  if ('decisionReason' in r) result.decisionReason = text(r.decisionReason, 2000);
  return result;
}
function requiredRange(query: { from: string; through: string }) {
  const from = serviceDate(query.from),
    through = serviceDate(query.through);
  if (from > through) throw new Error('起始日不能晚于截止日');
  return { from, through };
}
export function listMyPointsPlans(query: CursorQuery = {}) {
  only(object(query), ['cursor', 'limit']);
  const page = cursorQuery(query);
  return read(base + '/plans', (v) => cursorPage(v, page.limit, plan), page);
}
export function getMyPointsSummary(planId: string, query: { from: string; through: string }) {
  only(object(query), ['from', 'through']);
  const id = pointId(planId),
    range = requiredRange(query);
  return read(
    `${base}/plans/${encodeURIComponent(id)}/summary`,
    (v, _u, personId) => {
      const r = object(v);
      const result: PointsSummary = {
        plan: plan(r.plan),
        period: dateRange(r.period),
        personId: pointId(r.personId),
        evaluatedAt: time(r.evaluatedAt),
        totalPoints: decimal(r.totalPoints),
        projects: Array.isArray(r.projects)
          ? (r.projects as unknown[]).map(projectSummary)
          : invalid(),
      };
      if (result.personId !== personId || result.plan.planId !== id) invalid();
      return result;
    },
    range,
  );
}
export function listMyPointsEntries(
  planId: string,
  query: CursorQuery & { from: string; through: string; project?: PointsProject },
) {
  const id = pointId(planId);
  only(object(query), ['cursor', 'limit', 'from', 'through', 'project']);
  const page = cursorQuery(query),
    range = requiredRange(query);
  if (query.project !== undefined && !pointsProjects.includes(query.project)) invalid();
  return read(
    `${base}/plans/${encodeURIComponent(id)}/entries`,
    (v, _u, personId) => {
      const result = cursorPage(v, page.limit, (item) => entry(item, personId));
      if (result.items.some((item) => item.plan.planId !== id)) invalid();
      if (query.project && result.items.some((item) => item.project !== query.project)) invalid();
      return result;
    },
    { ...page, ...range, ...(query.project ? { project: query.project } : {}) },
  );
}
export const getMyPointsEntry = (planId: string, entryId: string) => {
  const id = pointId(planId),
    eid = pointId(entryId);
  return read(
    `${base}/plans/${encodeURIComponent(id)}/entries/${encodeURIComponent(eid)}`,
    (v, _u, personId) => {
      const result = entry(v, personId);
      if (result.entryId !== eid || result.plan.planId !== id) invalid();
      return result;
    },
  );
};
export function listMyPointsIntakeOptions(organizationId: string, query: CursorQuery = {}) {
  const org = pointId(organizationId);
  only(object(query), ['cursor', 'limit']);
  const page = cursorQuery(query);
  return read(
    base + '/intake-options',
    (v) => {
      const result = cursorPage(v, page.limit, intakeOption);
      if (result.items.some((item) => item.organizationId !== org)) invalid();
      return result;
    },
    { ...page, organizationId: org },
  );
}
export function listClaimableCompetitionEditions(organizationId: string, query: CursorQuery = {}) {
  const org = pointId(organizationId);
  only(object(query), ['cursor', 'limit']);
  const page = cursorQuery(query);
  return read(
    base + '/competition-editions',
    (v) => {
      const result = cursorPage(v, page.limit, edition);
      if (result.items.some((item) => item.organizationId !== org)) invalid();
      return result;
    },
    { ...page, organizationId: org },
  );
}
export function listMyCompetitionClaims(query: CursorQuery = {}) {
  only(object(query), ['cursor', 'limit']);
  const page = cursorQuery(query);
  return read(
    base + '/competition-claims',
    (v, _u, personId) => cursorPage(v, page.limit, (item) => claim(item, personId)),
    page,
  );
}
export function createCompetitionClaim(input: CompetitionClaimCreate, key: string) {
  const body = claimBody(input);
  return write(base + '/competition-claims', body, key, 201, (v, _u, p) => {
    const result = claim(v, p);
    // The server echo must preserve the submitted intent; array order is meaningful.
    if (JSON.stringify(result.submission) !== JSON.stringify(body)) invalid();
    return result;
  });
}
export const getMyCompetitionClaim = (claimId: string) =>
  read(`${base}/competition-claims/${encodeURIComponent(pointId(claimId))}`, (v, _u, p) => {
    const result = claim(v, p);
    if (result.claimId !== claimId) invalid();
    return result;
  });
export const closeMyCompetitionClaim = (claimId: string, body: { reason: string }, key: string) =>
  write(
    `${base}/competition-claims/${encodeURIComponent(pointId(claimId))}:close`,
    proposalCloseBody(body),
    key,
    200,
    (v, _u, p) => {
      const result = claim(v, p);
      if (result.claimId !== claimId || result.status !== 'CLOSED') invalid();
      return result;
    },
  );

// Keep the original shared error instance/status/type; this supplies presentation only.
export function pointsErrorMessage(error: unknown): string {
  if (isAuthError(error)) return '请重新登录后查询操作结果';
  if (isNetworkError(error)) return '网络失败，提交结果可能未知，请保留本次操作并查询';
  if (isHttpError(error)) {
    const messages: Record<string, string> = {
      '/problems/points-ineligible':
        '当前账号、有效业务阶段或合法受理组织不满足提议条件，请刷新资格',
      '/problems/points-file-unavailable': '证明材料不可用，请检查材料权限或重新上传',
      '/problems/points-operation-in-progress': '本次操作仍在处理中，请稍后查询或使用原操作重试',
      '/problems/points-idempotency-conflict': '本次操作内容冲突，请保留原操作并核查',
      '/problems/points-upload-expired': '上传凭证已过期，新上传需要新的操作',
      '/problems/points-dependency-unavailable': '服务时长依赖服务暂不可用，请稍后查询',
      '/problems/service-state-conflict': '当前状态不允许该操作，请刷新查询最新事实',
      '/problems/service-stale-version': '记录版本已更新，请核对最新时长事实后重新操作',
      '/problems/service-duplicate-record': '检测到相同服务事实，请先核对已有记录',
      '/problems/service-idempotency-conflict': '本次操作内容冲突，请保留原操作并核查',
      '/problems/service-operation-in-progress': '本次操作仍在处理中，请稍后查询或使用原操作重试',
      '/problems/points-state-conflict': '当前状态不允许该操作，请刷新查询最新事实',
      '/problems/points-stale-version': '积分事实版本已更新，请核对最新结果后重新操作',
      '/problems/points-classification-unresolved': '该事实的计分归类待核定，暂不计分',
      '/problems/points-policy-mismatch': '当前方案或受理范围不适用，请刷新资格与方案选项',
      '/problems/competition-record-conflict': '检测到相同赛事届次事实冲突，请先核对已有认定',
    };
    if (messages[error.problemType ?? '']) return messages[error.problemType ?? ''];
    if (error.statusCode === 404) return '记录、提议、申报或材料不存在、不可访问或已过期';
    if (error.statusCode === 403) return '没有访问该记录、提议、申报或证明材料的权限';
    return error.userMessage;
  }
  return '操作结果未确认，请保留本次操作后重新查询';
}
