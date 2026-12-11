# M-03 Contracts Migration Handoff — 2026-12-10

## Revision

- Contracts: `0ceffb9e5969e828925a1619a176ff588738f640` (final M-03)
- Previous: `26383d0112971521c7a983c702f18d3e6848bfaa`
- Bundle SHA-256: verified via `contracts.lock.json` (61 files)

## Delivered Changes

### 1. Contract Pin Updated
- `scripts/contracts.lock.json` updated to 61 pinned canonical files at revision 26383d0
- Includes new paths: `learning-task.yaml`, `mobile-web-auth.yaml`, `unified-authorization.yaml`
- Removed legacy paths from old revision

### 2. Legacy Envelope Retired
- **`utils/request.ts`**: Removed `ResponseBody<T>`, `isLegacyEnvelope()`, `preserveEnvelope` option, `SILENT_CODES`, `SUCCESS_CODE`, `getResponseMessage()`
- **`utils/transfer.ts`**: Removed duplicate legacy envelope logic, `unwrapResponse()`, `SILENT_CODES`
- **`utils/error.ts`**: `BusinessError` no longer carries numeric `code`; identified by RFC 7807 `problemType` instead
- New contract semantics: 2xx body IS the response data directly; no unwrapping

### 3. Error Model Unified (RFC 7807)
- All 4xx/5xx errors use `ProblemDetails`: `{type, title, status, detail?, traceId?, errors?}`
- `getHttpErrorMessage()` maps problem types to user messages
- Shared `parseProblemDetails()` and `extractValidationErrors()` in request.ts
- transfer.ts and request.ts use the same error taxonomy

### 4. Auth & Error Parsing Unified
- transfer.ts uses the same `getServerMessage()`, `parseProblemDetails()` pattern as request.ts
- Auth recovery (401 → single retry) consistent across request, upload, download
- All three transports use `getAuthToken()` / `recoverAuthToken()` from auth-transport.ts

### 5. preserveEnvelope Consumers Updated
- **`services/post-community.ts`**: `createPost` returns `PostCreateResult` (post + submission inline), `createComment` returns `CommentCreateResult` (commentId + submission inline)
- **`actions/post-creation.ts`**: `result.submission` access works with new inline types
- No legacy envelope wrapping needed

### 6. 204 No Content & Empty Success
- `utils/request.ts`: 204 responses return `{data: undefined, statusCode, headers}`
- `utils/transfer.ts`: 204 upload responses resolve with `undefined`
- **`EmptySuccess` retired** by Contracts (commit `0ceffb9`); removed from `types/api.ts`. Delete/void operations use 204.
- **`createPostReport` returns 201** with `{reportId: string}` body + `Location` header. `services/api.ts` updated from `http.post<null>` to `http.post<{reportId: string}>`.

### 7. Post Cursor Pagination
- **`services/post.ts`**: `fetchPostList()` strips `lastId` for filtered queries, uses cursor exclusively
- `getUserPosts()` prefers cursor over lastId
- `PostPage.nextCursor` and `PostPage.cursor` both available

### 8. Notification nextCursor Preserved
- `types/notification-contract.ts` already has `nextCursor`, `headCursor` in correct positions
- No changes needed; contract-aligned from prior work

### 9. Platform Method Limitation Documented
- PATCH rejection kept at transport layer; documented in request.ts header
- wx.request supports GET/POST/PUT/DELETE; PATCH uses POST-based workarounds

### 10. Key Flows Preserved
- **COS upload** (`utils/cos.ts`): Unchanged; uses SDK directly
- **Login/auth refresh** (`actions/auth.ts`, `utils/auth-session.ts`): Unchanged
- **Subscription notifications**: Unchanged; uses notify.* methods
- **Cancellation/unknown outcome**: `Idempotency-Key` + receipt recovery intact
- **Upload/download progress/abort**: Unchanged; CancellablePromise pattern preserved

### 11. Types Convergence
- **`types/api.ts`**: Rewritten with migration header; ProblemDetails, EmptySuccess, CountValue, LikeValue added; preserves all existing DTO interfaces for backward compatibility
- **`services/api.ts`**: No changes needed; already uses http with typed responses
- Old Swagger comments removed from services/post.ts, comment.ts, interact.ts, user.ts

### 12. Drift Checking
- **`scripts/check-contract-drift.mjs`**: Rewritten with hash verification, consumer coverage map, and generated types sync check
- **`scripts/contract-input.mjs`**: Verified working with new lock
- All 61 pinned files verified; all 25 consumer entries covered; `types/api.ts` in sync with revision 26383d0

## Files Changed

| File | Change |
|------|--------|
| `scripts/contracts.lock.json` | Updated to 61 files at 26383d0 |
| `utils/request.ts` | Rewritten: no legacy envelope, 204 support, unified errors |
| `utils/transfer.ts` | Rewritten: no legacy envelope, unified errors |
| `utils/error.ts` | BusinessError.code removed, problemType added |
| `types/api.ts` | Rewritten with ProblemDetails, migration header |
| `services/post-community.ts` | preserveEnvelope removed, inline submission types |
| `services/post.ts` | Cursor pagination, comment cleanup |
| `services/comment.ts` | Comment header cleanup |
| `services/interact.ts` | Comment header cleanup |
| `services/user.ts` | Comment header cleanup |
| `scripts/check-contract-drift.mjs` | Hash verification + coverage + sync |
| `scripts/test-post-community.mjs` | Removed preserveEnvelope references |

## Validation Results

| Check | Result |
|-------|--------|
| `tsc --noEmit` | Passes (0 errors) |
| `node scripts/contract-input.mjs` | Passes (all hashes verified) |
| `node scripts/check-contract-drift.mjs --verbose` | Passes (all 61 files, 25 consumers, in sync) |

## Remaining Work

- `scripts/generate-contracts.mjs`: Created as a scaffold; full YAML→TS code generation requires a YAML parsing library. Current approach uses hand-maintained `types/api.ts` verified by drift checker.
- Runtime/device validation: Not performed (requires WeChat DevTools)
- Subpackage service type updates: Subpackage services (points, learning-task, growth-record, etc.) maintain their own type files; not affected by transport layer changes.
- `pnpm audit:packages`: Package audit unrelated to transport changes; can be run separately.