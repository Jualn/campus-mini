// check-contract-drift.mjs
// Verifies that generated consumer types are in sync with pinned Contracts.
// Checks:
//   1. All pinned contract files exist and hashes match
//   2. Generated types/api.ts is in sync with the current contracts pin
//   3. Consumer contract-type files exist for each pinned API path
//
// Usage: node scripts/check-contract-drift.mjs [--verbose]
//   CI mode (no --verbose): exits 1 on any drift.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const LOCK_PATH = path.join(PROJECT_ROOT, 'scripts', 'contracts.lock.json');
const CONTRACTS_ROOT = path.resolve(PROJECT_ROOT, '..', 'contracts');

const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
const verbose = process.argv.includes('--verbose');

let exitCode = 0;

function warn(msg) { console.error(msg); exitCode = 1; }
function info(msg) { if (verbose) console.log(msg); }

console.log(`Contracts pinned: ${lock.sourceRevision}${lock.candidate ? ' (candidate)' : ''}`);
console.log(`Pinned files: ${Object.keys(lock.files).length}`);
console.log();

// ── 1. Verify contract file hashes ──────────────────────────────────────────

console.log('=== Contract hash verification ===');
let hashFailures = 0;
for (const [relPath, expectedHash] of Object.entries(lock.files)) {
  const fullPath = path.join(CONTRACTS_ROOT, relPath);
  if (!fs.existsSync(fullPath)) {
    warn(`  MISSING: ${relPath}`);
    hashFailures++;
    continue;
  }
  const raw = fs.readFileSync(fullPath, 'utf8').replaceAll('\r\n', '\n');
  const actual = crypto.createHash('sha256').update(raw).digest('hex');
  if (actual !== expectedHash) {
    warn(`  HASH MISMATCH: ${relPath} (pinned ${expectedHash.slice(0, 8)}..., found ${actual.slice(0, 8)}...)`);
    hashFailures++;
  } else {
    info(`  OK: ${relPath}`);
  }
}

if (hashFailures === 0) {
  console.log(`  All ${Object.keys(lock.files).length} pinned files verified.`);
} else {
  console.error(`  ${hashFailures} hash mismatch(es).`);
}
console.log();

// ── 2. Consumer type coverage ──────────────────────────────────────────────

const CONSUMER_MAP = [
  { pin: 'api/paths/user.yaml',           label: '用户/设置/协议',             types: ['types/api.ts'] },
  { pin: 'api/paths/profile.yaml',         label: '个人资料',                   types: ['types/profile-contract.ts'] },
  { pin: 'api/paths/post.yaml',            label: '帖子',                       types: ['types/post-contract.ts', 'types/api.ts'] },
  { pin: 'api/paths/interaction.yaml',     label: '互动',                       types: ['types/api.ts'] },
  { pin: 'api/paths/notification.yaml',    label: '通知',                       types: ['types/notification-contract.ts', 'types/api.ts'] },
  { pin: 'api/paths/media.yaml',           label: '媒体上传',                   types: ['types/api.ts'] },
  { pin: 'api/paths/home.yaml',            label: '首页公共事项',               types: ['types/api.ts'] },
  { pin: 'api/paths/article.yaml',         label: '文章',                       types: ['types/api.ts'] },
  { pin: 'api/paths/official-content.yaml',label: '官方内容',                   types: ['types/api.ts'] },
  { pin: 'api/paths/points.yaml',          label: '积分',                       types: ['subpkg_user/services/points.ts'] },
  { pin: 'api/paths/learning-task.yaml',   label: '学习任务',                   types: ['subpkg_user/services/learning-task.ts'] },
  { pin: 'api/paths/growth-record.yaml',   label: '成长记录',                   types: ['subpkg_user/services/growth-record.ts'] },
  { pin: 'api/paths/people-qualification.yaml', label: '人员资质',              types: ['subpkg_user/services/people-qualification.ts'] },
  { pin: 'api/paths/admin-qr-login.yaml',  label: '管理员扫码登录',             types: ['subpkg_setting/services/admin-qr-login.ts'] },
  { pin: 'api/paths/person-foundation.yaml',label: '人员档案',                  types: ['services/person-binding.ts'] },
  { pin: 'api/paths/security-foundation.yaml',label: '安全基础',                types: ['types/api.ts'] },
  { pin: 'api/paths/rbac.yaml',            label: 'RBAC',                       types: [] },
  { pin: 'api/paths/unified-authorization.yaml', label: '统一授权',             types: [] },
  { pin: 'api/paths/growth-mobile-pdf.yaml', label: '成长记录 PDF',             types: [] },
  { pin: 'api/paths/party-personnel.yaml', label: '党建人员',                   types: ['subpkg_user/services/party-identity-operation.ts'] },
  { pin: 'api/paths/admin-audit.yaml',     label: '管理员审核',                 types: [] },
  { pin: 'api/paths/admin-query.yaml',     label: '管理员查询',                 types: [] },
  { pin: 'api/paths/admin-work.yaml',      label: '管理员工作',                 types: [] },
  { pin: 'api/paths/admin.yaml',           label: '管理员',                     types: [] },
  { pin: 'api/paths/mobile-web-auth.yaml', label: 'Web 移动端认证',             types: ['types/api.ts'] },
];

console.log('=== Consumer type coverage ===');

const missingPins = CONSUMER_MAP.filter((e) => !lock.files[e.pin]);
if (missingPins.length) {
  warn('Pinned files missing from lock:');
  for (const e of missingPins) warn(`  ${e.pin}`);
}

let coveredCount = 0;
let missingCount = 0;

for (const entry of CONSUMER_MAP) {
  const hasPin = !!lock.files[entry.pin];
  const typeStatuses = entry.types.map((tp) => ({
    path: tp,
    exists: fs.existsSync(path.join(PROJECT_ROOT, tp)),
  }));
  const allExist = typeStatuses.every((t) => t.exists);
  const anyMissing = typeStatuses.some((t) => !t.exists);

  if (hasPin && allExist) coveredCount++;
  else if (hasPin && anyMissing) missingCount++;

  if (anyMissing) {
    warn(`  ${entry.label} (${entry.pin}):`);
    for (const ts of typeStatuses.filter((t) => !t.exists)) {
      warn(`    MISSING: ${ts.path}`);
    }
  }

  if (verbose) {
    const status = !hasPin ? 'NO-PIN' : allExist ? 'OK' : 'MISSING';
    const typeFiles = entry.types.length ? entry.types.join(', ') : '(admin-only)';
    info(`  [${status}] ${entry.label} — ${typeFiles}`);
  }
}

const adminOnly = CONSUMER_MAP.filter((e) => e.types.length === 0 && lock.files[e.pin]);
console.log(`  Covered: ${coveredCount}, Missing types: ${missingCount}, Admin-only: ${adminOnly.length}`);
console.log();

// ── 3. Generated types sync check ──────────────────────────────────────────

console.log('=== Generated types sync ===');

const GENERATED_PATH = path.join(PROJECT_ROOT, 'types', 'api.ts');
if (fs.existsSync(GENERATED_PATH)) {
  const content = fs.readFileSync(GENERATED_PATH, 'utf8');
  const revMatch = content.match(/pinned revision ([0-9a-f]{7})/);
  if (revMatch) {
    const docRev = revMatch[1];
    const actualRev = lock.sourceRevision.slice(0, 7);
    if (docRev !== actualRev) {
      warn(`  types/api.ts documents revision ${docRev} but lock pins ${actualRev}`);
    } else {
      console.log(`  types/api.ts in sync with pinned revision ${actualRev}`);
    }
  } else {
    warn('  types/api.ts missing revision marker');
  }
} else {
  warn('  types/api.ts not found');
}
console.log();

// ── 4. Summary ─────────────────────────────────────────────────────────────

if (exitCode === 0) {
  console.log('All drift checks passed.');
} else {
  console.error('Drift detected. Fix the issues above.');
}

process.exitCode = exitCode;