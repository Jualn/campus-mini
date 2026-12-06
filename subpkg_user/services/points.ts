// Hand-maintained consumer: service-hours-r1 (Contracts ee90d3b).
// Integer points applications/ledger/summary are retired; recognized service hours are the facts.
import { httpWithMeta } from '../../utils/request';
import { AuthError, HttpError, isNetworkError, isAuthError, isHttpError } from '../../utils/error';
import { getCurrentIdentity, watchCurrentIdentity } from '../../actions/current-user';
import {
  requireCurrentPerson,
  assertCurrentPerson,
  personBindingEpoch,
} from '../../services/person-binding';

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CLOSED';
export type ServiceCategory = 'VOLUNTEERING' | 'DUTY_SERVICE';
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
  minutes?: number;
  version: string;
  ruleVersion: 'service-hours-r1';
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
  claimedMinutes: number;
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
export interface ServiceMetrics {
  volunteeringMinutes: number;
  volunteeringCount: number;
  volunteeringPoints: string;
  dutyMinutes: number;
  dutyCount: number;
  dutyPoints: string;
  totalPoints: string;
}
export interface ServiceMySummary {
  ruleVersion: 'service-hours-r1';
  evaluatedAt: string;
  excludedPartialPeriodCount: number;
  metrics: ServiceMetrics;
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
  proposalId?: string;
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
    category: enumOf(r.category, ['VOLUNTEERING', 'DUTY_SERVICE'] as const),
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
    category: enumOf(r.category, ['VOLUNTEERING', 'DUTY_SERVICE'] as const),
    occurrence: occurrence(r.occurrence),
    source: enumOf(r.source, ['PARTICIPATION', 'MANUAL', 'IMPORT', 'PROPOSAL'] as const),
    state: enumOf(r.state, ['EFFECTIVE', 'REVOKED'] as const),
    version: text(r.version, 128),
    ruleVersion: enumOf(r.ruleVersion, ['service-hours-r1'] as const),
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
    category: enumOf(r.category, ['VOLUNTEERING', 'DUTY_SERVICE'] as const),
    kind: enumOf(r.kind, [
      'MISSING_RECORD',
      'ATTENDANCE_EXCEPTION',
      'DURATION_CORRECTION',
    ] as const),
    target: proposalTarget(r.target),
    claimedMinutes: integer(r.claimedMinutes, 1, 2147483647),
    description: text(r.description, 2000),
  };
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
      resolution.recognizedMinutes = integer(d.recognizedMinutes, 1, 2147483647);
      resolution.recordId = pointId(d.recordId);
      resolution.recordVersion = text(d.recordVersion, 128);
    } else absent(d, ['recognizedMinutes', 'recordId', 'recordVersion']);
    result.resolution = resolution;
  }
  return result;
}
function metrics(value: unknown): ServiceMetrics {
  const r = object(value);
  return {
    volunteeringMinutes: integer(r.volunteeringMinutes, 0),
    volunteeringCount: integer(r.volunteeringCount, 0),
    volunteeringPoints: decimal(r.volunteeringPoints),
    dutyMinutes: integer(r.dutyMinutes, 0),
    dutyCount: integer(r.dutyCount, 0),
    dutyPoints: decimal(r.dutyPoints),
    totalPoints: decimal(r.totalPoints),
  };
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
    absent(r, ['unboundExpiresAt']);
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
export function getMyServicePointsSummary(query: DateRangeQuery = {}) {
  only(object(query), ['from', 'through']);
  const range = rangeQuery(query);
  return read(
    base + '/service-summary',
    (v) => {
      const r = object(v);
      if (r.ruleVersion !== 'service-hours-r1') invalid();
      time(r.evaluatedAt);
      return {
        ruleVersion: r.ruleVersion,
        evaluatedAt: r.evaluatedAt,
        excludedPartialPeriodCount: integer(r.excludedPartialPeriodCount, 0),
        metrics: metrics(r.metrics),
      } as ServiceMySummary;
    },
    range,
  );
}
export function listMyServiceRecords(
  query: CursorQuery & DateRangeQuery & { category?: ServiceCategory } = {},
) {
  only(object(query), ['cursor', 'limit', 'from', 'through', 'category']);
  const page = cursorQuery(query),
    range = rangeQuery(query);
  if (query.category !== undefined && !['VOLUNTEERING', 'DUTY_SERVICE'].includes(query.category))
    invalid();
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
    };
    if (messages[error.problemType ?? '']) return messages[error.problemType ?? ''];
    if (error.statusCode === 404) return '记录、提议或材料不存在、不可访问或已过期';
    if (error.statusCode === 403) return '没有访问该记录、提议或证明材料的权限';
    return error.userMessage;
  }
  return '操作结果未确认，请保留本次操作后重新查询';
}
