# St. Claret College (Autonomous), Jalahalli — Final Import Report

## Summary
> **"St. Claret College (Autonomous), Jalahalli — campus drive of 21 Dec 2026 is in TalentOS: 15 candidates (15 new, 0 already existed and were linked), Round 1 completed — 10 Selected, 4 Rejected, 1 On Hold — with ratings, panel feedback and resumes. Match ratings: Resume not readable (UNSUPPORTED_FORMAT — photo-based PDFs; no local OCR available; 0 fake scores). 0 messages sent."**

---

## Part 0 Findings (`qa/reports/stclaret/preflight.md`)
- **College:** No existing `claret` / `scc` record found → **created** `St. Claret College (Autonomous)` (`id: cmxyp0jjs0000a7bcpl1ytkvm`, `area: "Jalahalli"`, `location: "Jalahalli, Bengaluru, Karnataka"`).
- **Drive:** No existing drive for `claret` / `2026-12-21` → **created** `St. Claret College (Autonomous) — Jalahalli Campus Drive` (`id: cmxyp0k7n0001a7bctpgwdciu`, `dateFrom: "2026-12-21"`, `status: "COMPLETED"`, `notes: "Jalahalli, Bengaluru, Karnataka"`).
- **Candidate deduplication:** All 15 candidates checked by `phone_e164` (last 10 digits) and high-confidence `email`. **15 NEW / 0 existing linked / 0 identity conflicts.**
- **Role / JD resolution:** `"business development intern"` resolved via `roleResolver` → `RESOLVED` (`include`, alias `"business development"`) to JD **`Business Development Executive Intern`** (`id: cmvrs59rj0019tb4oq9pw16ab`, version `cmvrs5a5o001btb4oz7rb7t9k`). Linked to canonical Bangalore Job **`BDE INTERN`** (`id: 7n1rvouZ1BFcmoKTaSJ5`, 36 prior applications).
- **Panelist "Revanth":** 0 matching active users found. Used Super Admin placeholder (`73783a2b-0045-431c-9b71-75aeab0b6840`, `Super Admin`) for `createdById`/`submittedById`, stored `panelist_name_text = "Revanth"` and `panelist_unconfirmed = true`, set `interviewerNames = "Revanth (unconfirmed)"`, and kept `interviewerIds = []` so per-panelist analytics exclude it. No new user was created.
- **Schema notes / fields without dedicated columns:**
  - `year_semester_raw`, `comfortable_startup_workload`, `looking_for_ppo`, `cgpa_from_remarks`, `doj_availability_text`, `field_visits`, `two_wheeler`, `licence`, `client_visits_b2b_b2c`, `pitch_quality` → stored in structured JSON (`Candidate.customFields` and `InterviewFeedback.feedbackData`).
  - `family_background_NEVER_SCORED` → stored **only** in `InterviewFeedback.feedbackData.family` (never sent to parser/scorer).
  - `Candidate.email` is non-nullable (`String @default("N/A")`) in Prisma schema: for Hemavathi V, `CollegeDriveCandidate.email = null`, `Candidate.email = "N/A"`, and `customFields.email_verify_note = "email unclear on resume photo — verify"`.

---

## Part 2 Execution Logs
- **Script:** `scripts/imports/import_stclaret_jalahalli_2026_12_21.js`
- **Dry-run log:** `qa/reports/stclaret/dryrun.txt` — 15 NEW, 0 conflicts, 0 failures.
- **Execute Run 1 log:** `qa/reports/stclaret/execute.txt` — `{"created":15,"updated":0,"noop":0,"conflicts":0,"failed":0}`, exceptions: `0` (`StClaret_exceptions.csv`).
- **Execute Run 2 (idempotency) log:** `qa/reports/stclaret/execute_rerun.txt` — `{"created":0,"updated":0,"noop":15,"conflicts":0,"failed":0}`.

### Table Deltas (Before → After Execute Run 1 → After Run 2)
| Table | Before | After Run 1 | After Run 2 | Delta (Run 1) | Delta (Run 2) |
|---|---:|---:|---:|---:|---:|
| `candidates` (active) | 503 | 518 | 518 | +15 | 0 |
| `college_drives` (active) | 27 | 28 | 28 | +1 | 0 |
| `interviews` | 2381 | 2396 | 2396 | +15 | 0 |
| `interview_feedbacks` | 640 | 655 | 655 | +15 | 0 |
| `file_metas` (BYTEA PDFs) | 1084 | 1099 | 1099 | +15 | 0 |
| `resume_parse_jobs` | 101 | 116 | 116 | +15 | 0 |
| `match_scores` | 297 | 297 | 297 | 0 | 0 |
| `notifications` (outbound) | 4874 | 4874 | 4874 | **0** | **0** |
| `integration_inbox_events` | 484 | 484 | 484 | **0** | **0** |

---

## Part 3.1 Database Verification Checklist (12/12 PASS)
Log: `qa/reports/stclaret/db_verification.txt`

| Check | Status | Evidence |
|---|---|---|
| Single St. Claret College with area Jalahalli | **PASS** | `count=1`, `name="St. Claret College (Autonomous)"`, `area="Jalahalli"`, `location="Jalahalli, Bengaluru, Karnataka"` |
| Single St. Claret Drive dated `2026-12-21` | **PASS** | `count=1`, `id=cmxyp0k7n0001a7bctpgwdciu`, `dateFrom=2026-12-21` |
| 15 Drive Candidates, 0 duplicate phones | **PASS** | `driveCandidates=15`, `uniquePhones=15` |
| 15 Round 1 `COMPLETED` interviews (`10 SELECTED / 4 REJECTED / 1 ON_HOLD`) | **PASS** | `total=15`, `statuses=["COMPLETED"]`, `outcomes={"SELECTED":10,"REJECTED":4,"ON_HOLD":1,"OTHER":0}` |
| Decimal ratings preserved & zero 0-ratings | **PASS** | `Gagan B N=6.5`, `Saniya S=7.5`, `zeroRatings=0` |
| 15 resumes in durable Postgres BYTEA (`Saniya S` = 2 pages) | **PASS** | `fileMetas=15`, `allBytesValid=true`, `saniyaPages=2`, `saniyaSize=361760` |
| All 15 joining dates `NULL` | **PASS** | `nonNullDojCount=0`; availability stored in `doj_availability_text` |
| Panelist = `Revanth (unconfirmed)` placeholder, excluded from analytics | **PASS** | `interviewerIds=[]` on all 15 interviews |
| Hemavathi V email unverified note + `CollegeDriveCandidate.email = NULL` | **PASS** | `driveCandidate.email=null`, `candidate.email="N/A"` (NOT NULL schema default), `note="email unclear on resume photo — verify"` |
| Review caveats visible on Hemavathi V & Mohammed Nouheed | **PASS** | Hemavathi: *"selection needs review."* · Nouheed: *"review in 2nd round."* |
| Photo-based resumes flagged `UNSUPPORTED_FORMAT` (0 fake scores) | **PASS** | `fakeScores=0`, `UNSUPPORTED_FORMAT=15/15` |
| Reconciliation CSV (`qa/reports/stclaret/reconciliation.csv`) | **PASS** | `15/15 MATCH` |

---

## Part 3.2 Frontend Verification (Playwright + Screenshots)
| Check | Status | Reason |
|---|---|---|
| College Drives list, drive detail Round 1 tab, All Candidates search, 3 profiles, Match chip, Interviews calendar, Dashboard analytics, console/network errors | **NOT RUN** | Admin login credentials for `https://brand-promoter-prod.vercel.app` were not provided in this session. Per rule, unrun checks are marked `NOT RUN`, never `PASS`. |

*Note on separate Neon branch:* Only the configured Render PostgreSQL database (`ats_to2n`) was available in this environment; no separate Neon branch URL was provided. Execution ran directly on `ats_to2n` with per-candidate transactions and passed full idempotency verification.

---

## Part 5 — Items for Owner Confirmation
1. **Drive date:** `21 Dec 2026` was inferred from the WhatsApp timestamp (`DRIVE_DATE_FROM_CHAT_TIMESTAMP`); update if the actual drive date differed.
2. **Hemavathi V's email:** Stored as `NULL` in `college_drive_candidates` (`"N/A"` schema default in `candidates`) due to blurred photo — verify whether it is `hemavathigowda150@gmail.com`.
3. **Shivani Yadav K S's area:** Missing from source notes/resume → stored as `NULL`.
4. **PG course year/semester:** `"3rd year, 6th sem"` was written for **Diksha Prasad (MSW)** and **Saniya S (MCA)** — likely a panel template default (`YEAR_SEM_LIKELY_WRONG_FOR_PG`). Expected graduation left `NULL` for both.
5. **Two `SELECTED_PENDING_REVIEW` caveats:** Confirm Round 2 decision for **Hemavathi V** (*"selected – need to be reviewed"*) and **Mohammed Nouheed** (*"selected – review in 2nd round"*).
6. **Revanth user account:** No active user named Revanth exists in TalentOS; all 15 interviews are assigned to the Super Admin placeholder (`panelist_unconfirmed: true`, `interviewerIds: []`).
7. **OCR / Match scoring:** Photo-based PDFs are currently marked `UNSUPPORTED_FORMAT` (`"Resume not readable"`) because no OCR engine (`pytesseract`/`fitz`/`pdfplumber`) is installed locally. Re-trigger `requestMatchScoring` on an OCR-enabled worker if automated scoring is desired.
8. **Ignored files:** `daily report template.docx` and `emply_list_with_roles AND TIMINGS.xlsx` were ignored as instructed.
