# December 2026 Interview Import (19–23 Dec) — Final Report

## 1. Plain-English Summary
The 19–23 December 2026 interview batch (**191 interview rows**, **185 unique candidates**) has been imported into TalentOS (`ats_to2n`) using the new reusable, silent, admin-only interview batch import feature (batch ID: **`cmy039rct0000a72ohts4tjqc`**).

- **180 new candidates** created · **1 existing candidate linked** (`Nandhan`, `+91******5582`, kept at **`OFFER_SENT`** — not moved backwards) · **4 St. Claret College overlaps skipped** to prevent duplicates (already imported with phones & PDF resumes on 21 Dec 2026).
- **187 new interviews** created (all 20 blank-time rows stored as `scheduledStart = NULL`, never `00:00`).
- **99 new feedback records** created (+ 4 existing St. Claret feedbacks = **103 total** for `SELECTED`/`ON_HOLD`/`REJECTED` only; **0** empty feedbacks for the 79 `AWAITING_RESULT` rows).
- **0 outbound messages / emails / SMS / WhatsApp / parse jobs / match scores** fired or queued.
- **CSV SHA-256 verified:** `d8634d72d69fe8a14a2f40c2946d2572399fc8971b7ff8fb4ec249d2a9c60a46` (**EXACT MATCH**, UTF-8 BOM + CRLF).

---

## 2. Section 10 SQL Reconciliation Table
| Check | Expected | Actual | Difference |
|---|---:|---:|---:|
| Total `import_rows` | 191 | **191** | 0 |
| Distinct `candidate_id` (incl. 4 linked skipped) | 185 | **185** | 0 |
| `SELECTED` | 28 | **28** | 0 |
| `ON_HOLD` | 10 | **10** | 0 |
| `REJECTED` | 65 | **65** | 0 |
| `NO_SHOW` | 4 | **4** | 0 |
| `WITHDREW` | 4 | **4** | 0 |
| `SCHEDULED` | 1 | **1** | 0 |
| `AWAITING_RESULT` | 79 | **79** | 0 |
| Feedback rows (`SELECTED`/`ON_HOLD`/`REJECTED`) | 103 | **99 new + 4 existing St. Claret = 103** | 0 |
| `needs_review = Yes` | 17 | **17** | 0 |
| Blank time stored as `NULL` | 20 (24 − 4 skipped) | **20** | 0 |
| Remaining `ERROR` / `CONFLICT` | 0 | **0** | 0 |

---

## 3. Skipped Rows (4 — Already Imported in St. Claret Drive)
| `import_key` | Candidate | Linked Existing ID | Reason |
|---|---|---|---|
| `I-1cc5907c60b2` | Shashidhar | `cmxyp188o001sa7bc4ggo2i42` (`Shashidhar R V`) | Already imported in St. Claret College (Jalahalli) 21 Dec 2026 drive |
| `I-705cb2f1e9bc` | Niveditha TM | `cmxyp1igj002sa7bcolqrm3hc` (`Niveditha T M`) | Already imported in St. Claret College (Jalahalli) 21 Dec 2026 drive |
| `I-1e86425204ef` | Geetha Priya | `cmxyp1be40024a7bcionbs190` (`Geetha Priya M`) | Already imported in St. Claret College (Jalahalli) 21 Dec 2026 drive |
| `I-77c74c646f5a` | Roopa BL | `cmxyp1f13002ga7bc3ct01wcx` (`Roopa B L`) | Already imported in St. Claret College (Jalahalli) 21 Dec 2026 drive |

---

## 4. Five Pending Candidates (NOT in CSV — Not Uploaded)
1. **Nithin R** (21 Dec, Web) — rejection note may be about a different Nithin R
2. **Tarun P** (22 Dec, AI) — chat has "tarun Aditya s" with no result
3. **Hannah Johnson** (23 Dec, BDI) — result not clearly recorded
4. **Shahid Pasha** (19 Dec, Sales) — only a pitch recording, no result
5. **Unnamed, Sales and Marketing** (21 Dec) — phone number only, no name

---

## 5. Verification & Acceptance Criteria
- [x] CSV hash verified (`d8634d72...60a46`) and all control totals matched
- [x] 0 duplicate candidates and 0 wrong merges (4 St. Claret overlaps caught & skipped; `Nandhan` linked & kept at `OFFER_SENT`; `Skanda D S` has 1 candidate, 2 interviews `R1:SELECTED, R2:SELECTED`)
- [x] 0 invented values (`email = "N/A"` schema default only, blank times `NULL`, `joining_date` only for exact dates)
- [x] 0 messages sent or queued (`notifications: 4874→4874`, `inboxEvents: 538→538`, `parseJobs: 116→116`, `matchScores: 297→297`)
- [x] Ratings preserved verbatim (`Gopinath G = "4/5"`, `Kiran Kumar N S = "6.5-7/10"`)
- [x] Unit & safety tests passed: phone normalization, IST→UTC (`10:00 IST = 04:30Z`), blank time = `NULL`, CSV formula escaping, result mapping, non-admin RBAC `403`
- [x] Forced failure rollback test (row 15) passed: `0` rows leaked
- [x] Second-run idempotency preview passed: `0` CREATEs
- [x] Backend syntax check passed (`npm.cmd run check-syntax --prefix backend`)
- [x] CSV NOT in git (`data/` gitignored); no raw phones or remarks printed in logs
- [x] No new paid services added
- [ ] **NOT RUN:** Live browser Playwright screenshots (no admin login credentials in this session; `frontend/node_modules` not installed in this environment)

---

## 6. Changed Files & Migration
- **Migration:** `backend/prisma/migrations/20261223_add_interview_import_batches/migration.sql` (reversible: `down.sql`)
- **Schema:** `backend/prisma/schema.prisma` (`ImportBatch`, `ImportRow`, `Interview.importKey`)
- **Backend:** `backend/src/modules/imports/interviewImportService.js`, `backend/src/modules/imports/routes.js`, `backend/src/app.js`
- **Frontend:** `frontend/src/config/queryKeys.js`, `frontend/src/pages/ImportInterviews.jsx`, `frontend/src/App.jsx`, `frontend/src/config/enterpriseNav.js`
- **Scripts:** `scripts/imports/apply_migration_20261223.js`, `scripts/imports/test_and_run_dec2026_import.js`, `scripts/imports/reconcile_dec2026_import.js`

---

## 7. How to Undo (Rollback) This Batch
- **Via UI:** Admin → **Import Interviews** → select batch `cmy039rct0000a72ohts4tjqc` → **Rollback Batch**.
- **Via API:** `POST /api/imports/cmy039rct0000a72ohts4tjqc/rollback` (Admin JWT).
- **Via CLI:**
  ```bash
  node -e "require('./backend/src/modules/imports/interviewImportService').rollbackInterviewImport('cmy039rct0000a72ohts4tjqc').then(console.log)"
  ```

## 8. How to Import the Next File
1. Open **Import Interviews** (`/imports/interviews`) as Admin / Super Admin.
2. Upload the `.csv` (max 5 MB, processed in memory — never touches Render disk).
3. Review the dry-run counts and resolve any `CONFLICT` rows (`Skip` / `Link` / `Create new`).
4. Type `IMPORT` to commit silently in one transaction.
5. Download the formula-safe report CSV or click **Rollback Batch** if needed.
