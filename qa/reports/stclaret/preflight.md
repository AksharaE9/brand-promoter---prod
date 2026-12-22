# St. Claret College (Autonomous), Jalahalli — Part 0 Preflight Report

**Generated:** 2026-12-22 IST  
**Mode:** Read-only Diagnosis Gate (0 writes performed)  
**Input CSV:** `backend/StClaret_Jalahalli_R1_injection_15.csv` (15 rows)  
**Input Resumes:** `StClaret_resumes.zip` (15 PDFs verified; `13_Saniya_S_resume.pdf` = 2 pages, all others = 1 page)

## 1. College & Drive Existence Check
- Search terms: `claret`, `scc`, `jalahalli` (case-insensitive)
- **Existing colleges found:** `0` → Will **create** `St. Claret College (Autonomous)` with `area = "Jalahalli"`, `location = "Bengaluru, Karnataka"`.
- **Existing drives found (matching `claret`, `scc`, or `2026-12-21`):** `0` → Will **create** `St. Claret College (Autonomous) — Jalahalli Campus Drive`, `dateFrom = "2026-12-21"`, `dateTo = "2026-12-21"`, `status = "COMPLETED"`, `notes = "Jalahalli, Bengaluru, Karnataka"`.
- **Frontend area support:** Schema `College` already has `area String?` and `location String?`. We also put `"Jalahalli"` in the drive title and college `location`/`notes` so it is visible everywhere in the College Drives list and drive header without any schema changes.

## 2. Candidate Deduplication Check (Phone & High-Confidence Email)
All 15 candidates were checked against `candidates` (`isDeleted = false`) by last-10 phone digits (`phone` and `phoneNormalized`) and exact case-insensitive `email` (only when `email_confidence = high`).

| Row | Full Name | Phone (E.164) | Email | Match Result |
|---:|---|---|---|---|
| 1 | Sandhya S | +918105861506 | sandhyasurya18@gmail.com | **NEW** |
| 2 | Hemavathi V | +918904991240 | *(NULL — blurred photo)* | **NEW** |
| 3 | Ramya Gowda M S | +918310450620 | ramyagowdams004@gmail.com | **NEW** |
| 4 | Sinchana M | +919900553751 | sinchanamgowda1226@gmail.com | **NEW** |
| 5 | Manya B | +918073363920 | manyabhaskar01@gmail.com | **NEW** |
| 6 | Shashidhar R V | +918123428184 | shashidharrv64@gmail.com | **NEW** |
| 7 | Geetha Priya M | +918867844018 | geethapriya3051@gmail.com | **NEW** |
| 8 | Roopa B L | +919036843660 | roopagowda1906@gmail.com | **NEW** |
| 9 | Niveditha T M | +917338532878 | nivedithatm25@gmail.com | **NEW** |
| 10 | Diksha Prasad | +916205337484 | diksha.pd1@gmail.com | **NEW** |
| 11 | Gagan B N | +918105410110 | bngagan68@gmail.com | **NEW** |
| 12 | Bindu Chavan | +918861362254 | binduchavan4@gmail.com | **NEW** |
| 13 | Saniya S | +919341701343 | saniya7sma@gmail.com | **NEW** |
| 14 | Mohammed Nouheed | +919741642315 | mohammednouheed2@gmail.com | **NEW** |
| 15 | Shivani Yadav K S | +919448123549 | ksshivaniyadav@gmail.com | **NEW** |

- **New:** 15 · **Existing linked:** 0 · **Identity conflicts:** 0.

## 3. Role & JD Resolution
- `resolveCandidateRole({ preferredRole: "business development intern" }, "defaultOrg")`:
  - **status:** `RESOLVED`
  - **jdId:** `cmvrs59rj0019tb4oq9pw16ab`
  - **jdTitle:** `Business Development Executive Intern`
  - **latestVersionId:** `cmvrs5a5o001btb4oz7rb7t9k` (version 1)
  - **resolutionKind:** `include`
  - **aliasMatched:** `"business development"`
- Bangalore `Job` records found: `7n1rvouZ1BFcmoKTaSJ5` (`"BDE INTERN"`, `BANGALORE`) and `iuQqpFWGPtuBVLQJarSw` (`"BDE intern"`, `bangalore`).

## 4. Panelist "Revanth" Resolution
- Users matching `revanth` (name or email): **0**
- **Action (per rule):** Do **not** create a new user. Use Super Admin placeholder `73783a2b-0045-431c-9b71-75aeab0b6840` (`Super Admin`, `admin.bcf349cd@talentos.secure`) for `createdById` / `submittedById`, store `panelist_name_text = "Revanth"`, `panelist_unconfirmed = true`, and `interviewerNames = "Revanth (unconfirmed)"` with `interviewerIds = []` so per-panelist analytics exclude placeholder attribution.

## 5. Field Mapping Table (CSV → Schema)

| CSV Column | Target Model / Field | Notes |
|---|---|---|
| `full_name` | `Candidate.fullName`, `CollegeDriveCandidate.fullName`, `Interview.candidateName` | Exact resume name |
| `name_as_in_notes` | `Candidate.customFields.name_as_in_notes` | Alias for searchability |
| `phone_e164` | `Candidate.phone`, `Candidate.phoneNormalized`, `CollegeDriveCandidate.phone` | Identity key; last-10 normalized |
| `email` | `Candidate.email` (`"N/A"` only if schema default needed? **No:** check UI; schema has `@default("N/A")`), `CollegeDriveCandidate.email` (`null`) | Hemavathi V → `null` in `CollegeDriveCandidate.email` and `""`/verify note; Wait: check `Candidate.email` nullable/non-nullable in schema (`String @default("N/A")`) |
| `email_confidence` | `Candidate.customFields.email_confidence` + verify note | Hemavathi V flagged `EMAIL_UNVERIFIED` |
| `college` | `College.name`, `Candidate.college`, `InterviewFeedback.feedbackData.college` | `St. Claret College (Autonomous)` |
| `college_area` | `College.area`, `CollegeDrive.notes`, `Candidate.customFields.college_area` | `Jalahalli` |
| `city` | `Candidate.location`, `InterviewFeedback.feedbackData.location` | `Bengaluru` |
| `drive_name` | `CollegeDrive.title` | `St. Claret College (Autonomous) — Jalahalli Campus Drive` |
| `drive_date_ist` | `CollegeDrive.dateFrom`, `CollegeDrive.dateTo`, `Interview.scheduledStart` (`2026-12-21T04:30:00.000Z` = 10:00 IST) | Flagged `date_from_chat_timestamp` & `time_unknown` |
| `role_raw` | `Candidate.customFields.role_raw` | `business development intern` |
| `role_mapped` | `Candidate.preferredRole`, `Candidate.jobTitle`, `Application.jobId` | `BDE Intern` |
| `round_no` | `Interview.roundNo` (`1`), `Interview.round` (`"ROUND_1"`) | Completed |
| `mode` | `Interview.mode` (`"IN_PERSON"`), `Candidate.customFields.drive_mode` (`"Offline"`) | Offline |
| `panelist_name` | `Interview.interviewerNames`, `InterviewFeedback.feedbackData.panelists`, `customFields.panelist_name_text` | `Revanth`, `panelist_unconfirmed: true` |
| `rating_out_of_10` | `InterviewFeedback.overallRating` (`Float`), `feedbackData.overallRating` | Decimals preserved (`6.5`, `7.5`) |
| `selection_status_raw` | `Candidate.customFields.selection_status_raw`, `feedbackData.selectionStatusRaw` | Preserves `"selected - need to be reviewed"` etc. |
| `outcome` | `Interview.outcome`, `Interview.result`, `InterviewFeedback.selectionStatus` (`SELECTED`/`REJECTED`/`HOLD`), `Candidate.status`, `CollegeDriveCandidate.status` | 10 SELECTED / 4 REJECTED / 1 ON_HOLD |
| `year_semester_raw` | `Candidate.customFields.year_semester_raw` | No dedicated column; stored in `customFields` |
| `course_raw` | `Candidate.customFields.course_raw` | Preserved verbatim |
| `course_normalized` | `Candidate.course`, `feedbackData.course` | Normalized course |
| `expected_graduation` | `Candidate.graduationYear` | `2027` for UG; `null` for PG |
| `internship_duration` | `feedbackData.duration`, `customFields.internship_duration` | `3–6 months` |
| `current_area` | `Candidate.area`, `feedbackData.area` | Shivani Yadav K S → `null` |
| `languages` | `feedbackData.languagesKnown`, `customFields.languages` | Verbatim |
| `prior_experience` | `feedbackData.priorExperience`, `customFields.prior_experience` | Verbatim |
| `comfortable_startup_workload` | `customFields.comfortable_startup_workload`, `feedbackData.comfortableStartupWorkload` | No dedicated column; structured JSON |
| `looking_for_ppo` | `customFields.looking_for_ppo`, `feedbackData.lookingForPpo` | No dedicated column; structured JSON |
| `cgpa_from_remarks` | `customFields.cgpa`, `feedbackData.cgpa` | Blank → `null` |
| `doj_availability_text` | `customFields.doj_availability_text`, `feedbackData.dojAvailability` | **Never written to `Application.joiningDate` or `Candidate.doj` date parser** (`joiningDate = null`) |
| `timings_9_30_to_7` | `feedbackData.timings`, `customFields.timings` | Stored verbatim as text |
| `field_visits` | `customFields.field_visits`, `feedbackData.fieldVisits` | Blank → `null` |
| `two_wheeler` | `customFields.two_wheeler`, `feedbackData.twoWheeler` | Blank → `null` |
| `licence` | `customFields.licence`, `feedbackData.licence` | Blank → `null` |
| `client_visits_b2b_b2c` | `customFields.client_visits_b2b_b2c`, `feedbackData.clientVisitsB2bB2c` | Blank → `null` |
| `pitch_quality` | `customFields.pitch_quality`, `feedbackData.pitchQuality` | Blank → `null` |
| `family_background_NEVER_SCORED` | `feedbackData.family` | **ONLY in feedback template `"Family"`. Never passed to resume parser/scorer.** |
| `panel_comments` | `feedbackData.comments`, `Interview.notes` | Includes review caveats for rows 2 & 14 |
| `resume_files` | `FileMeta` (`db://<id>` BYTEA) + `Candidate.resumeFileId` | Uploaded from extracted PDFs; original JPEG names in `customFields.resume_files` |
| `flags` | `Candidate.customFields.flags` + `Interview.notes` metadata | Preserves all flags |

### Baseline Counts (Pre-Import)
- `candidates`: 503
- `drives`: 27
- `notifications`: 4874
- `interviews`: 2381
- `feedbacks`: 640
- `fileMetas`: 1084
- `matchScores`: 297
- `parseJobs`: 101
