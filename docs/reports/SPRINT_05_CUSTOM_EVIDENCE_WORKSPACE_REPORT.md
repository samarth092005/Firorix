# Sprint 5 — Custom Evidence Intake & Requirements Workspace

**Result: PASS** (local / mock verification; nothing live-verified)
Branch `test-04`. Date 2026-12-01.

## What existed before

- Requirements workspace (CRUD, 8-state lifecycle, confirm/approve actions,
  duplicate/conflict detection), stored as one JSON spec per project.
- Custom Z/Y evidence: one base64 screenshot inside the hand-off JSON
  (100 KB body limit), forwarded to Gemini for AI synthesis.
- `LocalFileSystemArtifactStorage` (per-tenant/project folders).
- An untyped `relatedEvidenceReferences` array on requirements.

## Gaps closed

| Capability | Implementation |
|---|---|
| Evidence intake | `POST /api/v1/generation/projects/:id/evidence` — raw body (no multipart dependency), filename/category/description headers, per-route size limit enforced while streaming |
| Type safety | Content detection by magic bytes/structure (PNG, JPEG, WEBP, PDF, DOCX, XLSX, CSV, TXT); declared extension must match; legacy OLE (.doc/.xls), plain ZIPs and binaries rejected with specific explanations; encrypted PDFs flagged |
| Safe storage | Generated evidence IDs as storage paths, write-once (`wx`), SHA-256 recorded and re-verified on every read; tampering returns `EVIDENCE_INTEGRITY_ERROR`; filenames sanitised; storage paths never exposed |
| Limits | Per file 15 MB, 200 files and 250 MB per project (env `FIORIX_EVIDENCE_MAX_FILE_BYTES`, `FIORIX_EVIDENCE_MAX_FILES`, `FIORIX_EVIDENCE_MAX_PROJECT_BYTES`); duplicate content rejected with the existing evidence ID |
| Evidence register | Per-project register (file store field / PostgreSQL `generation_specifications` row `EVIDENCE_REGISTER`; no schema migration needed) |
| Review lifecycle | UNREVIEWED → IN_REVIEW → ACCEPTED / NEEDS_CLARIFICATION / REJECTED, WITHDRAWN terminal; reasons required for clarification/rejection/withdrawal; reviewer and per-item history recorded |
| Requirement ↔ evidence links | Typed links `{ evidenceId, location, note, linkedBy, linkedAt }`, validated against the same project's register; withdrawn evidence cannot be linked; legacy string references preserved |
| Capture areas | 10 new requirement categories; coverage of the 12 areas from the master context (`GET …/workspace/coverage`) with missing areas, unlinked evidence, requirements without evidence and items awaiting review |
| Isolation | Evidence resolved only inside the requested project's register; project access tenant-checked by the store (file and PostgreSQL) |
| Governance fixes found during the sprint | Generic project PATCH could write governed specs (incl. a forged requirements approval) — now blocked except `requirementsSpec.uiPreferences`. Generic requirement create/update could set CONFIRMED/APPROVED and approval fields — now only via confirm/approve actions |
| UI | `EvidenceWorkspacePanel` in the Requirements Designer: multi-file upload with category, per-file results, coverage chips, evidence table with category edit, download, review actions with inline reasons |

Not in scope and not done (Sprint 6): document parsing, vision, OCR, GUI
scripting, multi-screen mapping. The existing Gemini screenshot synthesis is
unchanged and still needs a consent control.

## Files

Created: `backend/src/generation/evidence/evidenceContract.js`,
`backend/src/generation/evidence/evidenceService.js`,
`backend/src/generation/routes/evidenceRoutes.js`,
`backend/test/sprint5CustomEvidenceWorkspace.test.js`,
`backend/test/sprint5EvidencePostgres.test.js`,
`frontend/src/features/generation/services/evidenceService.ts`,
`frontend/src/features/generation/components/EvidenceWorkspacePanel.tsx`,
`frontend/src/features/generation/__tests__/evidenceClient.test.ts`.

Modified: `backend/src/api/router.js`, `backend/src/server.js`,
`backend/src/generation/routes/generationProjectRoutes.js`,
`backend/src/generation/projects/generationProjectStore.js`,
`backend/src/infrastructure/db/repositories/generationProjectRepository.js`,
`backend/src/generation/requirements/requirementsContract.js`,
`backend/src/generation/requirements/requirementsService.js`,
`backend/test/lanes.json`, `backend/test/generationStudioMilestone2To4.test.js`,
`backend/test/sprint2RequirementsIntelligence.test.js`,
`backend/test/sprint3ADomainIntelligence.test.js`,
`frontend/src/features/generation/types.ts`,
`frontend/src/features/generation/components/requirementConstants.ts`,
`frontend/src/features/generation/components/RequirementsDesigner.tsx`.

Test changes are corrections, not weakening: setup steps now use the
governed confirm/approve actions instead of creating pre-confirmed
requirements, and the import test reflects idempotent re-import.

## Verification

| Check | Result |
|---|---|
| `npm run check:backend` | 283/283 |
| Sprint 5 suite (`sprint5CustomEvidenceWorkspace`) | 21/21 |
| Sprint 5 PostgreSQL (`sprint5EvidencePostgres`, PostgreSQL 16) | 1/1 |
| SQLite lane | 858 tests, 841 pass, 17 fail — all pre-existing, none new (was 815/836) |
| PostgreSQL lane | 90 tests, 82 pass, 8 fail — all pre-existing |
| Generation Studio M2–4 (was 4 failing) | 14/14 |
| Frontend typecheck / vitest / build | pass / 222/222 / pass |
| Runtime smoke (real server, auth enforced, SQLite) | unauthenticated upload 403; create Z project → upload PDF → byte-identical download → coverage 0/12 |

Verification class: LOCAL (this workspace). Not CF-deployed, not live SAP.

## Limitations

- Evidence files are stored on the local filesystem of the FioriX instance. On
  Cloud Foundry that filesystem is ephemeral; durable object storage is
  needed before customer use (Sprint 15 / deployment).
- Uploading files has no malware scanning; files are never executed or
  rendered inline (download only, `nosniff`, sandbox CSP).
- Reviewer identity is the authenticated user; no separate reviewer role.
- The UI panel was type-checked and built but not exercised in a browser in
  this session.
