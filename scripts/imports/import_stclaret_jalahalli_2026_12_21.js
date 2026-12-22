'use strict';

/**
 * scripts/imports/import_stclaret_jalahalli_2026_12_21.js
 *
 * Idempotent, transaction-per-candidate import script for:
 *   St. Claret College (Autonomous), Jalahalli, Bengaluru — Campus Drive (21 Dec 2026)
 *
 * Modes:
 *   --dry-run   (default) Read-only preview; writes nothing to DB.
 *   --execute   Executes import in one transaction per candidate, uploads PDFs to Postgres BYTEA (file_metas),
 *               and records exceptions (if any) in StClaret_exceptions.csv.
 *
 * Zero outbound messages: never calls notificationService / email / SMS / WhatsApp dispatchers.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');

const { createRequire } = require('module');
const backendRequire = createRequire(path.join(BACKEND, 'package.json'));
backendRequire('dotenv').config({ path: path.join(BACKEND, '.env') });
const { parse } = backendRequire('csv-parse/sync');
const { PrismaClient } = backendRequire('@prisma/client');

const prisma = new PrismaClient();

const IMPORT_SOURCE = 'stclaret_jalahalli_2026_12_21';
const ORG_ID = 'defaultOrg';
const COLLEGE_NAME = 'St. Claret College (Autonomous)';
const COLLEGE_AREA = 'Jalahalli';
const COLLEGE_LOCATION = 'Jalahalli, Bengaluru, Karnataka';
const DRIVE_TITLE = 'St. Claret College (Autonomous) — Jalahalli Campus Drive';
const DRIVE_DATE = '2026-12-21';
// 10:00 IST = 04:30 UTC (flagged time_unknown)
const INTERVIEW_SCHEDULED_START = new Date('2026-12-21T04:30:00.000Z');
const CANONICAL_JOB_ID = '7n1rvouZ1BFcmoKTaSJ5'; // BDE INTERN - BANGALORE (36 existing apps)
const CANONICAL_ROLE_DISPLAY = 'BDE Intern';
const PLACEHOLDER_ADMIN_ID = '73783a2b-0045-431c-9b71-75aeab0b6840'; // Super Admin placeholder
const PANELIST_NAME_RAW = 'Revanth';
const PANELIST_DISPLAY = 'Revanth (unconfirmed)';
const JD_ID = 'cmvrs59rj0019tb4oq9pw16ab'; // Business Development Executive Intern
const JD_VERSION_ID = 'cmvrs5a5o001btb4oz7rb7t9k';

const CSV_PATH = path.join(BACKEND, 'StClaret_Jalahalli_R1_injection_15.csv');
const RESUMES_DIR = path.join(BACKEND, 'uploads', 'stclaret_resumes', 'StClaret_resumes');
const EXCEPTIONS_CSV_PATH = path.join(ROOT, 'StClaret_exceptions.csv');

const EXECUTE = process.argv.includes('--execute');

function clean(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s) return null;
  return s;
}

function last10(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function extractPdfFilename(resumeFilesCol) {
  const s = String(resumeFilesCol || '').trim();
  const m = s.match(/([0-9]+_[^\s()]+\.pdf)/i);
  return m ? m[1] : null;
}

function mapOutcome(outcomeRaw) {
  const o = String(outcomeRaw || '').trim().toUpperCase();
  if (o === 'SELECTED') {
    return {
      outcome: 'SELECTED',
      feedbackStatus: 'SELECTED',
      candidateStatus: 'ACTIVE',
      candidateStage: 'ROUND_1_SELECTED',
      driveCandidateStatus: 'SHORTLISTED',
      applicationStatus: 'SHORTLISTED',
      shortlisted: true,
    };
  }
  if (o === 'REJECTED') {
    return {
      outcome: 'REJECTED',
      feedbackStatus: 'REJECTED',
      candidateStatus: 'REJECTED',
      candidateStage: 'REJECTED',
      driveCandidateStatus: 'REJECTED',
      applicationStatus: 'REJECTED',
      shortlisted: false,
    };
  }
  if (o === 'ON_HOLD' || o === 'HOLD') {
    return {
      outcome: 'ON_HOLD',
      feedbackStatus: 'ON_HOLD',
      candidateStatus: 'ON_HOLD',
      candidateStage: 'ON_HOLD',
      driveCandidateStatus: 'INTERVIEWED',
      applicationStatus: 'ON_HOLD',
      shortlisted: false,
    };
  }
  throw new Error(`Unknown outcome: "${outcomeRaw}"`);
}

function countPdfPages(buffer) {
  const str = buffer.toString('latin1');
  const m = str.match(/\/Type\s*\/Page\b(?!s)/g);
  return m ? m.length : 0;
}

function escapeCsv(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

async function main() {
  console.log('================================================================');
  console.log(`ST. CLARET COLLEGE (JALAHALLI) IMPORT — MODE: ${EXECUTE ? 'EXECUTE' : 'DRY-RUN'}`);
  console.log('================================================================\n');

  const rawCsv = fs.readFileSync(CSV_PATH, 'utf-8');
  const rows = parse(rawCsv, { columns: true, skip_empty_lines: true, trim: true });
  console.log(`Loaded ${rows.length} CSV rows from ${CSV_PATH}`);

  // Verify outbound baseline counts
  const beforeCounts = {
    notifications: await prisma.notification.count(),
    inboxEvents: await prisma.integrationInboxEvent.count(),
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    drives: await prisma.collegeDrive.count({ where: { isDeleted: false } }),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    fileMetas: await prisma.fileMeta.count(),
    parseJobs: await prisma.resumeParseJob.count(),
    matchScores: await prisma.matchScore.count(),
  };
  console.log('Before counts:', JSON.stringify(beforeCounts));

  // Verify canonical job exists
  const job = await prisma.job.findUnique({ where: { id: CANONICAL_JOB_ID } });
  if (!job) throw new Error(`Canonical BDE Intern job ${CANONICAL_JOB_ID} not found`);
  console.log(`Canonical Job: ${job.id} (${job.title} | ${job.location})`);

  // Verify placeholder admin exists
  const admin = await prisma.user.findUnique({ where: { id: PLACEHOLDER_ADMIN_ID } });
  if (!admin) throw new Error(`Placeholder admin ${PLACEHOLDER_ADMIN_ID} not found`);
  console.log(`Placeholder Panelist Admin: ${admin.id} (${admin.fullName} | ${admin.email}) — Revanth not found, flagged panelist_unconfirmed`);

  // Step 1: Resolve or create College & Drive
  let college = await prisma.college.findFirst({
    where: {
      OR: [
        { name: { contains: 'claret', mode: 'insensitive' } },
        { name: { contains: 'scc', mode: 'insensitive' } },
      ],
    },
  });

  if (college) {
    console.log(`College REUSED: ${college.id} ("${college.name}")`);
  } else if (EXECUTE) {
    college = await prisma.college.create({
      data: {
        name: COLLEGE_NAME,
        location: COLLEGE_LOCATION,
        area: COLLEGE_AREA,
        year: '2026',
        role: CANONICAL_ROLE_DISPLAY,
        course: 'B.Com / B.Sc / BBA / MSW / MCA',
        createdById: PLACEHOLDER_ADMIN_ID,
      },
    });
    console.log(`College CREATED: ${college.id} ("${college.name}" | area: ${college.area} | location: ${college.location})`);
  } else {
    console.log(`[DRY-RUN] Would CREATE College: "${COLLEGE_NAME}" | area: "${COLLEGE_AREA}" | location: "${COLLEGE_LOCATION}"`);
    college = { id: 'DRY_RUN_COLLEGE_ID', name: COLLEGE_NAME };
  }

  let drive = await prisma.collegeDrive.findFirst({
    where: {
      isDeleted: false,
      OR: [
        { title: DRIVE_TITLE },
        ...(college.id !== 'DRY_RUN_COLLEGE_ID' ? [{ collegeId: college.id, dateFrom: DRIVE_DATE }] : []),
      ],
    },
  });

  if (drive) {
    console.log(`Drive REUSED: ${drive.id} ("${drive.title}" | ${drive.dateFrom})`);
  } else if (EXECUTE) {
    drive = await prisma.collegeDrive.create({
      data: {
        title: DRIVE_TITLE,
        collegeId: college.id,
        dateFrom: DRIVE_DATE,
        dateTo: DRIVE_DATE,
        status: 'COMPLETED',
        description: `Campus Recruitment Drive at St. Claret College (Autonomous), Jalahalli, Bengaluru on 21 Dec 2026 (date_from_chat_timestamp). Role: BDE Intern. Round 1 conducted offline by Revanth (panelist_unconfirmed placeholder).`,
        notes: COLLEGE_LOCATION,
        ownerId: PLACEHOLDER_ADMIN_ID,
        organizationId: ORG_ID,
        recruiters: [],
        linkedJobs: [CANONICAL_JOB_ID],
      },
    });
    console.log(`Drive CREATED: ${drive.id} ("${drive.title}" | ${drive.dateFrom})`);
  } else {
    console.log(`[DRY-RUN] Would CREATE Drive: "${DRIVE_TITLE}" | dateFrom: ${DRIVE_DATE} | notes: "${COLLEGE_LOCATION}"`);
    drive = { id: 'DRY_RUN_DRIVE_ID', title: DRIVE_TITLE };
  }

  console.log('\n--- Processing 15 Candidate Rows ---\n');

  const stats = { created: 0, updated: 0, noop: 0, conflicts: 0, failed: 0 };
  const exceptions = [];

  for (const r of rows) {
    const rowNo = Number(r.row_no);
    const fullName = clean(r.full_name);
    const phoneE164 = clean(r.phone_e164);
    const p10 = last10(phoneE164);
    const emailRaw = clean(r.email);
    const emailConf = clean(r.email_confidence);
    const isHighEmail = emailRaw && String(emailConf || '').toLowerCase() === 'high';
    const pdfName = extractPdfFilename(r.resume_files);
    const pdfPath = pdfName ? path.join(RESUMES_DIR, pdfName) : null;

    if (!pdfPath || !fs.existsSync(pdfPath)) {
      const msg = `Missing resume PDF: ${pdfPath}`;
      console.error(`[ROW ${rowNo} FAIL] ${fullName}: ${msg}`);
      stats.failed++;
      exceptions.push({ row_no: rowNo, full_name: fullName, phone_e164: phoneE164, reason: msg });
      continue;
    }

    const pdfBuf = fs.readFileSync(pdfPath);
    const pdfPages = countPdfPages(pdfBuf);
    const ratingVal = clean(r.rating_out_of_10) !== null ? parseFloat(r.rating_out_of_10) : null;
    const outcomeMap = mapOutcome(r.outcome);
    const flags = clean(r.flags) ? clean(r.flags).split(';').map(f => f.trim()).filter(Boolean) : [];
    const hasEmailUnverified = flags.includes('EMAIL_UNVERIFIED');
    const hasPendingReview = flags.includes('SELECTED_PENDING_REVIEW');

    // Candidate lookup (never by name!)
    const phoneMatches = await prisma.candidate.findMany({
      where: {
        isDeleted: false,
        OR: [{ phone: { contains: p10 } }, { phoneNormalized: { contains: p10 } }],
      },
      select: { id: true, fullName: true, phone: true, email: true, resumeFileId: true, customFields: true },
    });

    const emailMatches = isHighEmail
      ? await prisma.candidate.findMany({
          where: { isDeleted: false, email: { equals: emailRaw, mode: 'insensitive' } },
          select: { id: true, fullName: true, phone: true, email: true, resumeFileId: true, customFields: true },
        })
      : [];

    const phoneIds = new Set(phoneMatches.map(m => m.id));
    const emailIds = new Set(emailMatches.map(m => m.id));
    if (phoneMatches.length > 0 && emailMatches.length > 0 && [...phoneIds].filter(id => emailIds.has(id)).length === 0) {
      const msg = 'IDENTITY_CONFLICT: phone and email match different candidates';
      console.error(`[ROW ${rowNo} CONFLICT] ${fullName}: ${msg}`);
      stats.conflicts++;
      exceptions.push({ row_no: rowNo, full_name: fullName, phone_e164: phoneE164, reason: msg });
      continue;
    }

    const existing = phoneMatches[0] || emailMatches[0] || null;
    const customFieldsPayload = {
      import_source: IMPORT_SOURCE,
      idempotency_key: `${drive.id}:${phoneE164}`,
      name_as_in_notes: clean(r.name_as_in_notes),
      college_area: COLLEGE_AREA,
      drive_name: DRIVE_TITLE,
      drive_date_ist: DRIVE_DATE,
      drive_mode: 'Offline',
      date_from_chat_timestamp: true,
      time_unknown: true,
      role_raw: clean(r.role_raw),
      role_mapped: clean(r.role_mapped),
      panelist_name_text: PANELIST_NAME_RAW,
      panelist_unconfirmed: true,
      selection_status_raw: clean(r.selection_status_raw),
      selected_pending_review: hasPendingReview,
      year_semester_raw: clean(r.year_semester_raw),
      course_raw: clean(r.course_raw),
      internship_duration: clean(r.internship_duration),
      languages: clean(r.languages),
      prior_experience: clean(r.prior_experience),
      comfortable_startup_workload: clean(r.comfortable_startup_workload),
      looking_for_ppo: clean(r.looking_for_ppo),
      cgpa: clean(r.cgpa_from_remarks),
      doj_availability_text: clean(r.doj_availability_text),
      timings: clean(r.timings_9_30_to_7),
      field_visits: clean(r.field_visits),
      two_wheeler: clean(r.two_wheeler),
      licence: clean(r.licence),
      client_visits_b2b_b2c: clean(r.client_visits_b2b_b2c),
      pitch_quality: clean(r.pitch_quality),
      email_confidence: emailConf,
      ...(hasEmailUnverified ? { email_verify_note: 'email unclear on resume photo — verify' } : {}),
      resume_files: clean(r.resume_files),
      resume_page_count: pdfPages,
      flags,
      // Note: family_background_NEVER_SCORED is stored ONLY in InterviewFeedback.feedbackData.family
    };

    const feedbackDataPayload = {
      import_source: IMPORT_SOURCE,
      name: fullName,
      number: phoneE164,
      roundNumber: 'Round 1',
      panelists: PANELIST_DISPLAY,
      panelistNameText: PANELIST_NAME_RAW,
      panelistUnconfirmed: true,
      role: CANONICAL_ROLE_DISPLAY,
      roleRaw: clean(r.role_raw),
      course: clean(r.course_normalized),
      college: COLLEGE_NAME,
      collegeArea: COLLEGE_AREA,
      location: clean(r.city),
      area: clean(r.current_area),
      languagesKnown: clean(r.languages),
      priorExperience: clean(r.prior_experience),
      overallRating: ratingVal,
      doj: null, // Never put availability text into joining date
      dojAvailability: clean(r.doj_availability_text),
      timings: clean(r.timings_9_30_to_7),
      duration: clean(r.internship_duration),
      selectionStatus: outcomeMap.feedbackStatus,
      selectionStatusRaw: clean(r.selection_status_raw),
      selectedPendingReview: hasPendingReview,
      comments: clean(r.panel_comments),
      cgpa: clean(r.cgpa_from_remarks),
      comfortableStartupWorkload: clean(r.comfortable_startup_workload),
      lookingForPpo: clean(r.looking_for_ppo),
      fieldVisits: clean(r.field_visits),
      twoWheeler: clean(r.two_wheeler),
      licence: clean(r.licence),
      clientVisitsB2bB2c: clean(r.client_visits_b2b_b2c),
      pitchQuality: clean(r.pitch_quality),
      family: clean(r.family_background_NEVER_SCORED), // NEVER sent to parser/scorer
      flags,
    };

    if (!EXECUTE) {
      console.log(
        `[DRY-RUN Row ${String(rowNo).padStart(2, '0')}] ${existing ? `EXISTING(${existing.id})` : 'NEW'} | ` +
        `${fullName} (alias: "${clean(r.name_as_in_notes)}") | ${phoneE164} | email: ${emailRaw || 'NULL (verify note)'} | ` +
        `area: ${clean(r.current_area) || 'NULL'} | course: ${clean(r.course_normalized)} | grad: ${clean(r.expected_graduation) || 'NULL'} | ` +
        `outcome: ${outcomeMap.outcome} | rating: ${ratingVal} | doj_avail: ${clean(r.doj_availability_text) || 'NULL'} (joiningDate=NULL) | ` +
        `pdf: ${pdfName} (${pdfBuf.length}B, ${pdfPages}p)`
      );
      stats.created++;
      continue;
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        // 1. Check if this row was already imported identically (idempotency no-op check)
        if (existing) {
          const existingCd = await tx.collegeDriveCandidate.findFirst({
            where: { driveId: drive.id, candidateId: existing.id },
          });
          const existingFb = await tx.interviewFeedback.findUnique({
            where: { candidateId_round: { candidateId: existing.id, round: 'ROUND_1' } },
          });
          const existingIv = await tx.interview.findFirst({
            where: { candidateId: existing.id, roundNo: 1, jobId: CANONICAL_JOB_ID },
          });
          if (
            existingCd &&
            existingFb &&
            existingIv &&
            existing.customFields?.import_source === IMPORT_SOURCE &&
            existing.resumeFileId
          ) {
            return { action: 'NOOP', candidateId: existing.id, fileMetaId: existing.resumeFileId };
          }
        }

        // 2. Upload resume PDF into durable Postgres BYTEA store (file_metas) if missing
        let fileMetaId = existing?.resumeFileId || null;
        if (!fileMetaId) {
          const createdMeta = await tx.fileMeta.create({
            data: {
              storageKey: `pending:${pdfName}`,
              originalName: pdfName,
              mimeType: 'application/pdf',
              sizeBytes: pdfBuf.length,
              uploadedById: PLACEHOLDER_ADMIN_ID,
              fileData: pdfBuf,
            },
            select: { id: true },
          });
          fileMetaId = createdMeta.id;
          await tx.fileMeta.update({
            where: { id: fileMetaId },
            data: { storageKey: `db://${fileMetaId}` },
          });
        }

        // 3. Create or update Candidate (never null into non-nullable email column; schema default is 'N/A')
        const candidateData = {
          fullName,
          email: isHighEmail ? emailRaw : 'N/A', // Hemavathi V stored as 'N/A' due to NOT NULL schema constraint + CollegeDriveCandidate.email = null
          phone: phoneE164,
          phoneNormalized: p10,
          location: clean(r.city),
          area: clean(r.current_area),
          course: clean(r.course_normalized),
          graduationYear: clean(r.expected_graduation),
          college: COLLEGE_NAME,
          preferredRole: CANONICAL_ROLE_DISPLAY,
          jobTitle: CANONICAL_ROLE_DISPLAY,
          source: 'Campus drive',
          status: outcomeMap.candidateStatus,
          currentStage: outcomeMap.candidateStage,
          organizationId: ORG_ID,
          resumeFileId: fileMetaId,
          doj: null, // Never store availability text in joining date field
          createdById: PLACEHOLDER_ADMIN_ID,
          customFields: customFieldsPayload,
        };

        let candidate;
        let action = 'CREATED';
        if (existing) {
          candidate = await tx.candidate.update({
            where: { id: existing.id },
            data: candidateData,
          });
          action = 'UPDATED';
        } else {
          candidate = await tx.candidate.create({ data: candidateData });
        }

        // 4. Upsert Application (canonical BDE Intern job)
        const application = await tx.application.upsert({
          where: { candidateId_jobId: { candidateId: candidate.id, jobId: CANONICAL_JOB_ID } },
          create: {
            candidateId: candidate.id,
            jobId: CANONICAL_JOB_ID,
            shortlisted: outcomeMap.shortlisted,
            status: outcomeMap.applicationStatus,
            joiningDate: null,
            organizationId: ORG_ID,
          },
          update: {
            shortlisted: outcomeMap.shortlisted,
            status: outcomeMap.applicationStatus,
            joiningDate: null,
          },
        });

        // 5. Upsert CollegeDriveCandidate (nullable email -> null for Hemavathi V!)
        const existingDriveCand = await tx.collegeDriveCandidate.findFirst({
          where: { driveId: drive.id, candidateId: candidate.id },
        });
        if (existingDriveCand) {
          await tx.collegeDriveCandidate.update({
            where: { id: existingDriveCand.id },
            data: {
              fullName,
              email: isHighEmail ? emailRaw : null,
              phone: phoneE164,
              status: outcomeMap.driveCandidateStatus,
            },
          });
        } else {
          await tx.collegeDriveCandidate.create({
            data: {
              driveId: drive.id,
              candidateId: candidate.id,
              fullName,
              email: isHighEmail ? emailRaw : null,
              phone: phoneE164,
              status: outcomeMap.driveCandidateStatus,
            },
          });
        }

        // 6. Upsert Round 1 Interview (COMPLETED, Offline -> IN_PERSON, time_unknown)
        const interviewNotesParts = [
          `Drive: ${DRIVE_TITLE}`,
          `College: ${COLLEGE_NAME} (${COLLEGE_AREA})`,
          `Mode: Offline`,
          `Panelist: ${PANELIST_DISPLAY}`,
          `time_unknown (default slot 10:00 IST)`,
          `date_from_chat_timestamp (21 Dec 2026)`,
          clean(r.panel_comments) ? `Comments: ${clean(r.panel_comments)}` : null,
          hasEmailUnverified ? `Note: email unclear on resume photo — verify` : null,
          hasPendingReview ? `Caveat: ${clean(r.selection_status_raw)}` : null,
        ].filter(Boolean).join(' | ');

        const existingInterview = await tx.interview.findFirst({
          where: { candidateId: candidate.id, roundNo: 1, jobId: CANONICAL_JOB_ID },
        });
        if (existingInterview) {
          await tx.interview.update({
            where: { id: existingInterview.id },
            data: {
              applicationId: application.id,
              candidateName: fullName,
              jobTitle: CANONICAL_ROLE_DISPLAY,
              round: 'ROUND_1',
              scheduledStart: INTERVIEW_SCHEDULED_START,
              durationMinutes: 30,
              mode: 'IN_PERSON',
              status: 'COMPLETED',
              result: outcomeMap.outcome,
              outcome: outcomeMap.outcome,
              outcomeSetAt: INTERVIEW_SCHEDULED_START,
              interviewerIds: [], // Excluded from per-panelist analytics because Revanth is unconfirmed placeholder
              interviewerNames: PANELIST_DISPLAY,
              notes: interviewNotesParts,
              feedback: [feedbackDataPayload],
            },
          });
        } else {
          await tx.interview.create({
            data: {
              applicationId: application.id,
              candidateId: candidate.id,
              candidateName: fullName,
              jobId: CANONICAL_JOB_ID,
              jobTitle: CANONICAL_ROLE_DISPLAY,
              roundNo: 1,
              round: 'ROUND_1',
              scheduledStart: INTERVIEW_SCHEDULED_START,
              durationMinutes: 30,
              mode: 'IN_PERSON',
              status: 'COMPLETED',
              result: outcomeMap.outcome,
              outcome: outcomeMap.outcome,
              outcomeSetAt: INTERVIEW_SCHEDULED_START,
              interviewerIds: [], // Excluded from per-panelist analytics because Revanth is unconfirmed placeholder
              interviewerNames: PANELIST_DISPLAY,
              notes: interviewNotesParts,
              feedback: [feedbackDataPayload],
              organizationId: ORG_ID,
              createdById: PLACEHOLDER_ADMIN_ID,
            },
          });
        }

        // 7. Upsert InterviewFeedback (templateVersion 2, decimal overallRating preserved)
        await tx.interviewFeedback.upsert({
          where: { candidateId_round: { candidateId: candidate.id, round: 'ROUND_1' } },
          create: {
            candidateId: candidate.id,
            round: 'ROUND_1',
            submittedById: PLACEHOLDER_ADMIN_ID,
            templateVersion: 2,
            feedbackData: feedbackDataPayload,
            selectionStatus: outcomeMap.feedbackStatus,
            overallRating: ratingVal,
          },
          update: {
            submittedById: PLACEHOLDER_ADMIN_ID,
            templateVersion: 2,
            feedbackData: feedbackDataPayload,
            selectionStatus: outcomeMap.feedbackStatus,
            overallRating: ratingVal,
          },
        });

        // 8. Record ResumeParseJob as UNSUPPORTED_FORMAT (photo-based PDF; no local OCR available)
        const idempotencyKey = crypto
          .createHash('sha256')
          .update(`${candidate.id}:${fileMetaId}:${JD_VERSION_ID}:1.0.0`)
          .digest('hex');

        await tx.resumeParseJob.upsert({
          where: { idempotencyKey },
          create: {
            candidateId: candidate.id,
            fileMetaId,
            idempotencyKey,
            status: 'UNSUPPORTED_FORMAT',
            attempts: 1,
            maxAttempts: 3,
            lastError: 'Photo-based PDF resume — no OCR engine installed locally; shown as Resume not readable (UNSUPPORTED_FILE). No fake score generated.',
            completedAt: new Date(),
          },
          update: {},
        });

        return { action, candidateId: candidate.id, fileMetaId };
      }, { timeout: 30000 });

      if (result.action === 'CREATED') stats.created++;
      else if (result.action === 'UPDATED') stats.updated++;
      else stats.noop++;

      console.log(`[ROW ${String(rowNo).padStart(2, '0')} ${result.action}] ${fullName} | candId=${result.candidateId} | fileMetaId=${result.fileMetaId} | ${outcomeMap.outcome} | rating=${ratingVal}`);
    } catch (err) {
      stats.failed++;
      console.error(`[ROW ${String(rowNo).padStart(2, '0')} FAIL] ${fullName}:`, err.message);
      exceptions.push({ row_no: rowNo, full_name: fullName, phone_e164: phoneE164, reason: err.message });
    }
  }

  // Write exceptions CSV (always, even if empty with header)
  const excLines = ['row_no,full_name,phone_e164,reason'];
  for (const e of exceptions) {
    excLines.push([e.row_no, e.full_name, e.phone_e164, e.reason].map(escapeCsv).join(','));
  }
  fs.writeFileSync(EXCEPTIONS_CSV_PATH, excLines.join('\n') + '\n', 'utf-8');

  const afterCounts = {
    notifications: await prisma.notification.count(),
    inboxEvents: await prisma.integrationInboxEvent.count(),
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    drives: await prisma.collegeDrive.count({ where: { isDeleted: false } }),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    fileMetas: await prisma.fileMeta.count(),
    parseJobs: await prisma.resumeParseJob.count(),
    matchScores: await prisma.matchScore.count(),
  };

  console.log('\n================================================================');
  console.log(`SUMMARY (${EXECUTE ? 'EXECUTE' : 'DRY-RUN'})`);
  console.log('================================================================');
  console.log('Stats:', JSON.stringify(stats));
  console.log('Exceptions written to:', EXCEPTIONS_CSV_PATH, `(${exceptions.length} row(s))`);
  console.log('Before counts:', JSON.stringify(beforeCounts));
  console.log('After counts: ', JSON.stringify(afterCounts));
  console.log(`Outbound Notifications Delta: ${afterCounts.notifications - beforeCounts.notifications} (MUST be 0)`);
  console.log(`Outbound Inbox Events Delta:  ${afterCounts.inboxEvents - beforeCounts.inboxEvents} (MUST be 0)`);
  console.log(`JD ID resolved: ${JD_ID} (Business Development Executive Intern)`);

  await prisma.$disconnect();
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
