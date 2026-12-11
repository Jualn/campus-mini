// generate-contracts.mjs — Contract type generator for the Mini Program.
//
// Usage:
//   node scripts/generate-contracts.mjs            — write types/api.ts
//   node scripts/generate-contracts.mjs --check    — exit 1 if output differs (CI)
//   node scripts/generate-contracts.mjs --verbose  — print loading detail
//
// Design:
//   - Generated types go to types/api.ts with their Contracts names.
//   - Backward-compat aliases bridge old Swagger → new Contracts names.
//   - Hand-maintained files (post-contract.ts, profile-contract.ts,
//     notification-contract.ts) extend or re-export from generated types.
//   - .generated-manifest.json enables drift detection without re-running.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseYaml } from './yaml-parse.mjs';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const CONTRACTS_ROOT = path.resolve(PROJECT_ROOT, '..', 'contracts');
const LOCK_PATH = path.join(PROJECT_ROOT, 'scripts', 'contracts.lock.json');
const TYPES_PATH = path.join(PROJECT_ROOT, 'types', 'api.ts');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'types', '.generated-manifest.json');

const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
const checkMode = process.argv.includes('--check');
const verbose = process.argv.includes('--verbose');

// ── Schema loading ──────────────────────────────────────────────────────

const allSchemas = {};

function readContractFile(relPath) {
  const raw = fs.readFileSync(path.join(CONTRACTS_ROOT, relPath), 'utf8').replaceAll('\r\n', '\n');
  const sha = crypto.createHash('sha256').update(raw).digest('hex');
  if (lock.files[relPath] !== sha) throw new Error(`Hash mismatch: ${relPath}`);
  return raw;
}

function loadFile(relPath) {
  const raw = readContractFile(relPath);
  const firstNonBlank = raw.trimStart();
  let parsed;
  if (firstNonBlank.startsWith('{')) {
    parsed = JSON.parse(raw);
  } else {
    parsed = parseYaml(raw);
  }
  if (!parsed || typeof parsed !== 'object') return;
  for (const [name, def] of Object.entries(parsed)) {
    if (def && typeof def === 'object' && !Array.isArray(def)) {
      allSchemas[name] = def;
    }
  }
  if (verbose) console.log(`  ${relPath}: ${Object.keys(parsed).length} schemas`);
}

const CONSUMER_FILES = [
  'api/schemas/shared.yaml', 'api/schemas/profile.yaml', 'api/schemas/post.yaml',
  'api/schemas/interaction.yaml', 'api/schemas/notification.yaml', 'api/schemas/media.yaml',
  'api/schemas/home.yaml', 'api/schemas/attachment.yaml', 'api/schemas/article.yaml',
  'api/schemas/activity.yaml', 'api/schemas/official-content.yaml', 'api/schemas/registration.yaml',
  'api/schemas/growth-record.yaml', 'api/schemas/learning-task.yaml', 'api/schemas/points.yaml',
  'api/schemas/people-qualification.yaml', 'api/schemas/party-personnel.yaml',
  'api/schemas/person-foundation.yaml', 'api/schemas/security-foundation.yaml',
  'api/schemas/rbac.yaml', 'api/schemas/unified-authorization.yaml',
];

for (const f of CONSUMER_FILES) { if (lock.files[f]) loadFile(f); }
try {
  const o = parseYaml(readContractFile('api/openapi.yaml'));
  if (o?.components?.schemas) {
    for (const [k, v] of Object.entries(o.components.schemas)) {
      if (k === 'ProblemDetails' || k === 'ValidationProblem') allSchemas[k] = v;
    }
  }
} catch { /* ignore */ }

if (verbose) console.log(`Loaded ${Object.keys(allSchemas).length} consumer schemas`);

// ── Ref resolution ─────────────────────────────────────────────────────

function resolveRef(ref, depth = 0) {
  if (depth > 10 || !ref || typeof ref !== 'string') return null;
  if (ref.startsWith('#/')) return allSchemas[ref.slice(2)] || null;
  const m = ref.match(/schemas\/([^.]+)\.yaml#\/(.+)$/) || ref.match(/shared\.yaml#\/(.+)$/);
  if (m) return allSchemas[m[m.length - 1]] || null;
  const m2 = ref.match(/openapi\.yaml#\/components\/schemas\/(.+)$/);
  if (m2) return allSchemas[m2[1]] || null;
  return null;
}

// ── OpenAPI → TypeScript ───────────────────────────────────────────────

/** Returns { ts: string, composed?: boolean }. composed=true means the result
 *  should be exported as a `type` alias, not an `interface`. */
function schemaToTs(schema, depth = 0) {
  if (depth > 20) return { ts: 'unknown' };
  if (!schema || typeof schema !== 'object') return { ts: 'unknown' };

  // Pure conditional
  if (schema.not && !schema.type && !schema.properties && !schema.$ref &&
      !schema.allOf && !schema.oneOf && !schema.anyOf && !schema.enum) {
    return { ts: null };
  }

  // $ref
  if ('$ref' in schema) {
    const r = resolveRef(schema.$ref, depth);
    if (r) return schemaToTs(r, depth + 1);
    return { ts: String(schema.$ref).split('/').pop().replace(/[^a-zA-Z0-9_]/g, '_') };
  }

  // enum
  if (schema.enum) {
    if (Array.isArray(schema.enum)) {
      return { ts: schema.enum.map(v => (typeof v === 'string' ? `'${v}'` : String(v))).join(' | ') };
    }
    // enum may be a YAML flow sequence string: "[A, B, C]"
    const raw = String(schema.enum);
    if (raw.startsWith('[') && raw.endsWith(']')) {
      const inner = raw.slice(1, -1).trim();
      if (!inner) return { ts: 'never' };
      const vals = inner.split(',').map(v => v.trim().replace(/^['"]|['"]$/g, ''));
      return { ts: vals.map(v => `'${v}'`).join(' | ') };
    }
    return { ts: `'${raw}'` };
  }

  // const (literal type)
  if (schema.const !== undefined && schema.type === 'string') {
    return { ts: typeof schema.const === 'string' ? `'${schema.const}'` : String(schema.const) };
  }

  // Skip pure conditional allOf — fall through to object handler
  if (schema.allOf) {
    const items = Array.isArray(schema.allOf) ? schema.allOf : [schema.allOf];
    const isPureConditional = items.every(s =>
      s && typeof s === 'object' && (s.if || s.then || s.else || s.not || s.anyOf || s.oneOf));
    if (!isPureConditional) {
      const struct = items.filter(s => s && !s.if && !s.then && !s.else && !s.not && !s.anyOf && !s.oneOf);
      const parts = struct.map(s => schemaToTs(s, depth + 1).ts).filter(Boolean);
      if (parts.length > 0) return { ts: parts.join(' & ') };
      return { ts: 'Record<string, unknown>' };
    }
    // Fall through to type handlers below
  }

  // oneOf / anyOf → always composed
  if (schema.oneOf || schema.anyOf) {
    const raw = schema.oneOf || schema.anyOf;
    const arr = Array.isArray(raw) ? raw : [raw];
    const parts = arr.map(s => schemaToTs(s, depth + 1).ts).filter(Boolean);
    return { ts: parts.join(' | ') || 'unknown', composed: true };
  }

  // Array
  if (schema.type === 'array' || (schema.items && !schema.properties)) {
    const it = schema.items ? schemaToTs(schema.items, depth + 1) : { ts: 'unknown' };
    const itTs = it.ts || 'unknown';
    const np = itTs.includes(' | ') || itTs.includes(' & ');
    return { ts: np ? `(${itTs})[]` : `${itTs}[]` };
  }

  // Multi-type
  if (Array.isArray(schema.type)) {
    const ts = schema.type.filter(t => t !== 'null').map(typeToTs);
    if (schema.type.includes('null')) ts.push('null');
    return { ts: ts.join(' | ') || 'unknown' };
  }

  // Object
  if (schema.type === 'object' || schema.properties || schema.additionalProperties === false) {
    const props = schema.properties || {};
    const req = new Set(Array.isArray(schema.required) ? schema.required : []);
    let out = '{ ';
    const entries = Object.entries(props).filter(([k]) => !k.startsWith('$'));
    if (entries.length === 0 && schema.additionalProperties === false) return { ts: 'Record<string, never>' };
    if (entries.length === 0) return { ts: 'Record<string, unknown>' };
    for (let i = 0; i < entries.length; i++) {
      const [key, prop] = entries[i];
      const opt = req.has(key) ? '' : '?';
      const pTs = schemaToTs(prop && typeof prop === 'object' ? prop : {}, depth + 1).ts;
      if (pTs && pTs !== 'never') {
        out += `${key}${opt}: ${pTs}`;
        if (i < entries.length - 1) out += '; ';
      }
    }
    out += ' }';
    return { ts: out };
  }

  return { ts: typeToTs(schema.type || 'unknown') };
}

function typeToTs(type) {
  if (type === 'string') return 'string';
  if (type === 'integer' || type === 'number') return 'number';
  if (type === 'boolean') return 'boolean';
  if (type === 'null') return 'null';
  return 'unknown';
}
function fl(desc) { return desc ? desc.split('\n')[0].slice(0, 160) : ''; }

// ── Exclusion ──────────────────────────────────────────────────────────

const EXCLUDE_PREFIX = ['Admin', 'Management'];
const EXCLUDE_EXACT = new Set([
  'PostPageResult', 'PostFeedResult', 'PostCommentPageResult', 'PostReplyPageResult',
  'PostCommentIdResult', 'PostEmptyResult', 'PostThreadResult', 'PostThreadReplyResult',
  'PostReportPageResult', 'PostReportResult', 'PostResult',
  'PostHistoryClearResult', 'PostLegacyTime',
]);

function isConsumerType(name, schema) {
  if (EXCLUDE_EXACT.has(name)) return false;
  for (const p of EXCLUDE_PREFIX) { if (name.startsWith(p)) return false; }
  return schema.type || schema.properties || schema.allOf || schema.oneOf || schema.anyOf || schema.enum || schema.$ref;
}

// ── Generation ─────────────────────────────────────────────────────────

function generateApiTypes() {
  const date = new Date().toISOString().slice(0, 10);
  const rev = lock.sourceRevision.slice(0, 7);

  let out = `/**
 * API 契约类型 — 自动生成
 * 生成于: ${date}  来源: Contracts OpenAPI (pinned revision ${rev})
 *
 * ⚠ 不要手动编辑。运行 node scripts/generate-contracts.mjs 重新生成。
 * 手工业务扩展类型见 types/post-contract.ts、profile-contract.ts、
 * notification-contract.ts。
 *
 * M-03: 退役旧 Swagger envelope。RFC 7807 ProblemDetails 是唯一错误格式。
 */

`;

  const names = Object.keys(allSchemas).sort();
  let gen = 0;

  for (const name of names) {
    const s = allSchemas[name];
    if (!s || !isConsumerType(name, s)) continue;
    const r = schemaToTs(s);
    if (!r.ts || r.ts === 'never' || r.ts === 'unknown') continue;
    gen++;
    const d = fl(s.description); if (d) out += `/** ${d} */\n`;
    const obj = r.ts.startsWith('{');
    const cmp = r.composed || r.ts.includes(' & ');
    if (obj && !cmp) out += `export interface ${name} ${r.ts}\n`;
    else out += `export type ${name} = ${r.ts};\n`;
    out += '\n';
  }

  // ── Backward compat ──────────────────────────────────────────────────
  out += `// ============================================================
// 向后兼容别名 / 兼容桩
// ============================================================

`;

  const aliases = [
    ['PostCreateRequest', 'PostCreate'], ['PostListBO', 'PostRepresentation'],
    ['PostDetailVO', 'PostDetail'], ['PostPageQuery', 'PostQuery'],
    ['CommentCreateRequest', 'PostCommentCreate'], ['CommentVO', 'PostComment'],
    ['ReplyVO', 'PostCommentReply'], ['AttachmentItemRequest', 'PostAttachmentInput'],
    ['ReportCreateRequest', 'PostReportCreate'],
    ['UserProfileVO', 'UserProfile'], ['UserProfileUpdateRequest', 'UpdateMyProfileRequest'],
  ];
  for (const [old, nu] of aliases) {
    if (allSchemas[nu]) out += `export type ${old} = ${nu};\n`;
  }
  out += '\n';

  const stubs = [
    'export type UserInfoDTO = { id: string; nickname: string; avatarUrl: string; role: number }',
    'export type UserSimpleBO = { id: string; nickname: string; avatarUrl: string }',
    'export type UserPublicProfileVO = UserProfile',
    'export type UserAgreementStatusVO = { agreed: boolean; version: string; agreedAt: string }',
    'export type UserAgreementRequest = { version: string }',
    'export type UserSettingVO = { notifyComment: boolean; notifyReply: boolean; notifyLike: boolean; notifyActivityRemind: boolean; notifyExamRemind: boolean; notifySystem: boolean; notifyAuditResult: boolean }',
    'export type UserSettingUpdateRequest = Partial<UserSettingVO>',
    'export type LoginRequest = { code: string }',
    'export type LoginVO = { token: string; userInfo: UserInfoDTO }',
    'export type SearchQuery = { keyword: string; lastId?: string; pageSize?: number }',
    'export type LegacyPageQuery = { page?: number; pageSize?: number }',
    'export type LegacySearchQuery = { keyword: string; page?: number; pageSize?: number }',
    'export type ActivityPageQuery = { lastId?: string; pageSize?: number; category?: number; status?: number; keyword?: string }',
    'export type ExamPageQuery = { lastId?: string; pageSize?: number; category?: number; status?: number; keyword?: string }',
    'export type InteractTargetQuery = { targetType: string; targetId: string }',
    'export type CommentPageQuery = { targetType: string; targetId: string; parentId?: string; lastId?: string; pageSize?: number }',
    'export type PageResultActivityListBO = { list: unknown[]; hasMore: boolean; nextCursor: string }',
    'export type PageResultCommentVO = { list: CommentVO[]; hasMore: boolean; nextCursor: string }',
    'export type PageResultReplyVO = { list: ReplyVO[]; hasMore: boolean; nextCursor: string }',
    'export type PageResultExamVO = { list: unknown[]; hasMore: boolean; nextCursor: string }',
    'export type PageResultPostListBO = { list: PostListBO[]; hasMore: boolean; nextCursor: string }',
    'export type ViewCountVO = { count: number }',
    'export type ShareCountVO = { count: number }',
    'export type ActivityUploadBO = { taskId: string }',
    'export type BindQrInfo = { scene: string; ticket: string; qrUrl: string; expireAt: string }',
    'export type ResultInfo = { suggest: string; label: number }',
    'export type DetailInfo = { strategy: string; errcode: number; suggest: string; label: number; prob: number }',
    'export type WxMediaAuditCallbackRequest = Record<string, unknown>',
    'export type ActivityCreateRequest = Record<string, unknown>',
    'export type ActivityUpdateRequest = Record<string, unknown>',
    'export type ActivityListVO = Record<string, unknown>',
    'export type ActivityListBO = Record<string, unknown>',
    'export type ActivityDetailVO = Record<string, unknown>',
    'export type EventInformationFields = Record<string, unknown>',
    'export type ExamCreateRequest = Record<string, unknown>',
    'export type ExamUpdateRequest = Record<string, unknown>',
    'export type ExamVO = Record<string, unknown>',
    'export type ExamDetailVO = Record<string, unknown>',
    'export type ExamSimpleVO = { id: string; title: string; examDate: string }',
    'export type HomePublicMatterRemindersDTO = { evaluatedAt: string; source: string; items: PublicMatterReminderDTO[] }',
    'export type PublicMatterReminderDTO = { publicMatterId: string; name: string; nodeName: string; reminderAt: string }',
    'export type AuditTextCheckRequest = Record<string, unknown>',
    'export type AuditMediaCheckRequest = Record<string, unknown>',
    'export type AuditCheckResultVO = Record<string, unknown>',
    'export type TimelineItemRequest = { label: string; description: string; startTime: string | null; endTime: string | null; sortOrder: number; startPrecision?: number; endPrecision?: number }',
    'export type TimelineUpdateRequest = { id: string; label: string; description: string; startTime: string; endTime: string; sortOrder: number }',
    'export type TimelineVO = { id: string; targetType: string; targetId: string; label: string; description: string; startTime: string; endTime: string; sortOrder: number }',
    'export type TimelineItemDTO = { id?: string; startPrecision?: number; endPrecision?: number; timeDescription?: string; location?: string; label: string; description: string; startTime: string; endTime: string; sortOrder: number }',
    'export type EventSectionRequest = { sectionType: string; title: string; content: string; sortOrder: number }',
    'export type EventActionRequest = { actionType: number; label: string; description: string; targetValue: string; attachmentId?: string; attachmentObjectKey?: string; isRequired: boolean; sortOrder: number }',
    'export type MediaUploadCredentialRequest = { targetType: string; fileNames: string[] }',
    'export type CosUploadCredentialDTO = { bucket: string; region: string; objectKeys: string[]; uploadUrl?: string; fileUrl?: string; expireAt?: string; tmpSecretId?: string; tmpSecretKey?: string; sessionToken?: string; expiredTime?: number; customDomain?: string }',
    'export type MediaAttachmentBO = { id: string; type: string; objectKey?: string; url: string; originalName: string; sortOrder: number }',
    'export type MediaAttachmentSimpleBO = { id: string; targetId: string; url: string; sortOrder: number }',
    'export type InteractLikeRequest = Record<string, unknown>',
    'export type InteractShareRequest = Record<string, unknown>',
    'export type InteractViewRequest = Record<string, unknown>',
    'export type NotificationCategory = string',
    'export type NotificationChannel = string',
    'export type NotificationSubscriptionSceneCode = string',
    'export type NotificationPreferenceItem = Record<string, unknown>',
    'export type NotificationChannelCapabilityItem = Record<string, unknown>',
    'export type NotificationSubscriptionOption = Record<string, unknown>',
    'export type NotificationItem = Record<string, unknown>',
    'export type NotificationPreview = Record<string, unknown>',
    'export type NotificationReadResult = Record<string, unknown>',
    'export type NotificationListQuery = Record<string, unknown>',
  ];
  out += stubs.join('\n') + '\n\n';

  out += `// Generation summary: ${gen} types, rev ${rev}\n`;
  return { output: out, genCount: gen };
}

// ── Main ───────────────────────────────────────────────────────────────

const { output, genCount } = generateApiTypes();
const contentHash = crypto.createHash('sha256').update(output).digest('hex');
const manifest = { sourceRevision: lock.sourceRevision, generatedAt: new Date().toISOString(), contentHash, typeCount: genCount };

if (checkMode) {
  let eh;
  if (fs.existsSync(MANIFEST_PATH)) eh = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')).contentHash;
  if (eh === contentHash) { console.log(`In sync (${genCount} types)`); process.exit(0); }
  if (fs.existsSync(TYPES_PATH)) {
    const ex = fs.readFileSync(TYPES_PATH, 'utf8').replaceAll('\r\n', '\n');
    if (ex === output) { fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8'); console.log(`In sync`); process.exit(0); }
  }
  console.error(`Out of sync. Run: node scripts/generate-contracts.mjs`);
  process.exit(1);
}

fs.writeFileSync(TYPES_PATH, output, 'utf8');
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Generated types/api.ts (${genCount} types, rev ${lock.sourceRevision.slice(0, 7)})`);