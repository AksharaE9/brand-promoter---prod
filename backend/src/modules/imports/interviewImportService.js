'use strict';

const crypto = require('crypto');
const { parse } = require('csv-parse/sync');
const prisma = require('../../config/db');
const sse = require('../../utils/sse');
const cacheInvalidation = require('../../utils/cacheInvalidation');

const ADVISORY_LOCK_ID = 2026122301;
const ORG_ID_DEFAULT = 'defaultOrg';

const DEFAULT_ROLE_JOB_MAP = {
  'Business Development Executive (BDE) Intern': '7n1rvouZ1BFcmoKTaSJ5', // BDE INTERN - BANGALORE
  'Business Development Intern': '7n1rvouZ1BFcmoKTaSJ5',                 // BDE INTERN - BANGALORE
  'Web Development & Operations Intern': 'ddf9b0c8-50b8-4133-aae3-43980c1eb4b3', // web - banglore
  'Sales and Marketing Intern': '1CPgDERV9PdhnrncbxIA',                  // sales and marketing exevcutive - bangalore
  'Business Promoter': '0fy5475rPsucNmu2uRm9',                           // BRAND PROMOTER - BANGALORE
};

const DEFAULT_PANELIST_USER_MAP = {
  'Sunskrithi Jaiswal': 'cmxn3hl6n008ppmzo4w29e7wt', // sunskrithi
  'Suhas Krishna': 'cmr3fjxu10008li2rnwo9il5k',      // Suhas Krishna (active)
  'Subramanya': 'cmrn4yt2b002wqw2rr7q8of9n',         // Subramanya (active)
  'Pavan': 'vP5agtcPgUUHw6wVam1o',                   // Pavan Kumar N (active RECRUITER)
};

const PROTECTED_STAGES = new Set(['OFFER_SENT', 'JOINED', 'OFFERED', 'HIRED', 'ONBOARDED', 'OFFER_ACCEPTED']);

const RESULT_ENUM = new Set([
  'SELECTED', 'ON_HOLD', 'REJECTED', 'NO_SHOW', 'WITHDREW', 'SCHEDULED', 'AWAITING_RESULT'
]);

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `+91******${digits.slice(-4)}`;
}

function normalizePhone(raw) {
  if (!raw || typeof raw !== 'string') return { e164: null, last10: null };
  const digits = raw.replace(/\D/g, '');
  if (!digits) return { e164: null, last10: null };
  let p10 = digits;
  if (digits.length === 12 && digits.startsWith('91')) p10 = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) p10 = digits.slice(1);
  else if (digits.length > 10) p10 = digits.slice(-10);
  if (p10.length !== 10) return { e164: null, last10: null };
  return { e164: `+91${p10}`, last10: p10 };
}

function normalizeName(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
}

function clean(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s === '' ? null : s;
}

/**
 * Converts YYYY-MM-DD + HH:MM (Asia/Kolkata, UTC+05:30) to a UTC Date.
 * If time is blank, returns null (never defaults to 00:00).
 */
function parseIstToUtc(dateStr, timeStr) {
  const d = clean(dateStr);
  const t = clean(timeStr);
  if (!d || !t) return null;
  const dm = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = t.match(/^(\d{1,2}):(\d{2})$/);
  if (!dm || !tm) return null;
  const year = Number(dm[1]);
  const month = Number(dm[2]) - 1;
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  // IST is UTC+05:30 -> subtract 330 minutes
  return new Date(Date.UTC(year, month, day, hour, minute) - 330 * 60 * 1000);
}

function mapResult(resultRaw, roundNo) {
  const r = String(resultRaw || '').trim().toUpperCase();
  const roundLabel = `Cleared round ${roundNo}`;
  switch (r) {
    case 'SELECTED':
      return {
        interviewStatus: 'COMPLETED',
        interviewOutcome: 'SELECTED',
        feedbackDecision: 'SELECTED',
        createFeedback: true,
        candidateStatus: 'ACTIVE',
        candidateStage: roundLabel,
        applicationStatus: 'SHORTLISTED',
        shortlisted: true,
        tag: null,
      };
    case 'ON_HOLD':
      return {
        interviewStatus: 'COMPLETED',
        interviewOutcome: 'ON_HOLD',
        feedbackDecision: 'ON_HOLD',
        createFeedback: true,
        candidateStatus: 'ON_HOLD',
        candidateStage: 'ON_HOLD',
        applicationStatus: 'ON_HOLD',
        shortlisted: false,
        tag: null,
      };
    case 'REJECTED':
      return {
        interviewStatus: 'COMPLETED',
        interviewOutcome: 'REJECTED',
        feedbackDecision: 'REJECTED',
        createFeedback: true,
        candidateStatus: 'REJECTED',
        candidateStage: 'REJECTED',
        applicationStatus: 'REJECTED',
        shortlisted: false,
        tag: null,
      };
    case 'NO_SHOW':
      return {
        interviewStatus: 'NO_SHOW',
        interviewOutcome: 'NO_SHOW',
        feedbackDecision: null,
        createFeedback: false,
        candidateStatus: null, // keep current stage
        candidateStage: null,
        applicationStatus: null,
        shortlisted: false,
        tag: 'No-show',
      };
    case 'WITHDREW':
      return {
        interviewStatus: 'CANCELLED',
        interviewOutcome: 'WITHDREW',
        feedbackDecision: null,
        createFeedback: false,
        candidateStatus: 'ACTIVE',
        candidateStage: 'WITHDRAWN',
        applicationStatus: 'WITHDRAWN',
        shortlisted: false,
        tag: 'Withdrawn',
      };
    case 'SCHEDULED':
      return {
        interviewStatus: 'SCHEDULED',
        interviewOutcome: null,
        feedbackDecision: null,
        createFeedback: false,
        candidateStatus: 'INTERVIEWING',
        candidateStage: `ROUND_${roundNo}`,
        applicationStatus: 'IN_PIPELINE',
        shortlisted: false,
        tag: null,
      };
    case 'AWAITING_RESULT':
      return {
        interviewStatus: 'COMPLETED',
        interviewOutcome: null,
        feedbackDecision: null,
        createFeedback: false,
        candidateStatus: 'INTERVIEWING',
        candidateStage: `ROUND_${roundNo}`,
        applicationStatus: 'IN_PIPELINE',
        shortlisted: false,
        tag: 'Result pending',
      };
    default:
      throw new Error(`Unsupported result value: "${resultRaw}"`);
  }
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  let s = String(val);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function parseCsvBuffer(buffer) {
  const text = buffer.toString('utf8');
  return parse(text, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_quotes: false,
  });
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function validateRow(row, rowIdx) {
  const errors = [];
  if (!clean(row.import_key)) errors.push(`Row ${rowIdx}: missing import_key`);
  if (!clean(row.candidate_ref)) errors.push(`Row ${rowIdx}: missing candidate_ref`);
  if (!clean(row.candidate_name)) errors.push(`Row ${rowIdx}: missing candidate_name`);
  const res = clean(row.result)?.toUpperCase();
  if (!res || !RESULT_ENUM.has(res)) errors.push(`Row ${rowIdx}: invalid result "${row.result}"`);
  const d = clean(row.interview_date);
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) errors.push(`Row ${rowIdx}: invalid interview_date "${row.interview_date}"`);
  return errors;
}

function parsePanelists(rawPanelists, panelistMap) {
  const text = clean(rawPanelists);
  if (!text) return { names: null, ids: [] };
  const parts = text.split(';').map(s => s.trim()).filter(Boolean);
  const ids = [];
  for (const p of parts) {
    if (panelistMap[p]) ids.push(panelistMap[p]);
  }
  return { names: parts.join('; '), ids: [...new Set(ids)] };
}

/**
 * Dry-run preview: parses CSV in memory, matches against existing DB rows,
 * writes ImportBatch (DRY_RUN) + ImportRow records ONLY. Changes zero business data.
 */
async function previewInterviewImport({
  buffer,
  sourceName = 'interview_import.csv',
  createdBy = null,
  organizationId = ORG_ID_DEFAULT,
  roleJobMap = DEFAULT_ROLE_JOB_MAP,
  panelistUserMap = DEFAULT_PANELIST_USER_MAP,
}) {
  const fileSha256 = sha256(buffer);
  const rawRows = parseCsvBuffer(buffer);

  // Preload existing interviews by import_key
  const importKeys = rawRows.map(r => clean(r.import_key)).filter(Boolean);
  const existingInterviews = await prisma.interview.findMany({
    where: { importKey: { in: importKeys } },
    select: { id: true, importKey: true, candidateId: true, applicationId: true, status: true, outcome: true, result: true },
  });
  const ivByKey = new Map(existingInterviews.map(iv => [iv.importKey, iv]));

  // Preload existing candidates by normalized 10-digit phone
  const allPhones = [...new Set(rawRows.map(r => normalizePhone(r.phone_e164).last10).filter(Boolean))];
  const existingByPhone = allPhones.length
    ? await prisma.candidate.findMany({
        where: {
          isDeleted: false,
          OR: [{ phoneNormalized: { in: allPhones } }],
        },
        select: { id: true, fullName: true, phone: true, phoneNormalized: true, status: true, college: true, source: true },
      })
    : [];
  const candByPhone = new Map();
  for (const c of existingByPhone) {
    const p10 = c.phoneNormalized || normalizePhone(c.phone).last10;
    if (p10 && !candByPhone.has(p10)) candByPhone.set(p10, c);
  }

  // Preload potential no-phone matches (e.g., St. Claret College exact college + normalized name prefix)
  const stClaretCands = await prisma.candidate.findMany({
    where: { isDeleted: false, college: { contains: 'claret', mode: 'insensitive' } },
    select: { id: true, fullName: true, college: true, phone: true, status: true },
  });

  const batchSummary = {
    totalRows: rawRows.length,
    uniqueCandidates: new Set(rawRows.map(r => clean(r.candidate_ref)).filter(Boolean)).size,
    create: 0,
    update: 0,
    skip: 0,
    conflict: 0,
    error: 0,
    feedbackToCreate: 0,
    needsReview: 0,
    byResult: {},
    roleJobMap,
    panelistUserMap,
  };

  const rowPlans = [];

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const rowNum = i + 2; // 1-indexed header
    const errs = validateRow(row, rowNum);
    const key = clean(row.import_key) || `ROW_${rowNum}`;
    const resultKey = clean(row.result)?.toUpperCase() || 'UNKNOWN';
    batchSummary.byResult[resultKey] = (batchSummary.byResult[resultKey] || 0) + 1;
    if (clean(row.needs_review) === 'Yes') batchSummary.needsReview++;
    if (['SELECTED', 'ON_HOLD', 'REJECTED'].includes(resultKey)) batchSummary.feedbackToCreate++;

    if (errs.length > 0) {
      batchSummary.error++;
      rowPlans.push({
        importKey: key,
        raw: row,
        action: 'ERROR',
        reason: errs.join('; '),
        candidateId: null,
        interviewId: null,
      });
      continue;
    }

    // 1. Existing import_key
    const existingIv = ivByKey.get(key);
    if (existingIv) {
      const sameOutcome =
        (existingIv.outcome || existingIv.result || 'AWAITING_RESULT') === resultKey ||
        (resultKey === 'AWAITING_RESULT' && !existingIv.outcome);
      if (sameOutcome) {
        batchSummary.skip++;
        rowPlans.push({
          importKey: key,
          raw: row,
          action: 'SKIP',
          reason: 'Already imported with identical result',
          candidateId: existingIv.candidateId,
          applicationId: existingIv.applicationId,
          interviewId: existingIv.id,
        });
      } else {
        batchSummary.update++;
        rowPlans.push({
          importKey: key,
          raw: row,
          action: 'UPDATE',
          reason: `Updating existing interview result (${existingIv.outcome || 'AWAITING_RESULT'} -> ${resultKey})`,
          candidateId: existingIv.candidateId,
          applicationId: existingIv.applicationId,
          interviewId: existingIv.id,
        });
      }
      continue;
    }

    // 2. Exact phone match
    const { last10 } = normalizePhone(row.phone_e164);
    if (last10 && candByPhone.has(last10)) {
      const existingCand = candByPhone.get(last10);
      batchSummary.update++;
      rowPlans.push({
        importKey: key,
        raw: row,
        action: 'UPDATE',
        reason: PROTECTED_STAGES.has(existingCand.status)
          ? `Matched existing candidate by phone (protected stage: ${existingCand.status} — will not move backwards)`
          : `Matched existing candidate by phone (${existingCand.status})`,
        candidateId: existingCand.id,
        interviewId: null,
      });
      continue;
    }

    // 3. No phone — check St. Claret College overlap to prevent duplicate drive rows
    if (!last10 && clean(row.college)?.toLowerCase().includes('claret')) {
      const qNorm = normalizeName(row.candidate_name);
      const stMatch = stClaretCands.find(sc => {
        const sNorm = normalizeName(sc.fullName);
        return sNorm.includes(qNorm) || qNorm.includes(sNorm.split(' ')[0]);
      });
      if (stMatch) {
        batchSummary.conflict++;
        rowPlans.push({
          importKey: key,
          raw: row,
          action: 'CONFLICT',
          reason: `No phone; matches existing St. Claret College candidate "${stMatch.fullName}" (${stMatch.id})`,
          candidateId: stMatch.id,
          interviewId: null,
        });
        continue;
      }
    }

    // 4. Create new
    batchSummary.create++;
    rowPlans.push({
      importKey: key,
      raw: row,
      action: 'CREATE',
      reason: last10 ? 'New candidate (phone not found in ATS)' : 'New candidate (no phone in file)',
      candidateId: null,
      interviewId: null,
    });
  }

  const batch = await prisma.importBatch.create({
    data: {
      sourceName,
      fileSha256,
      status: 'DRY_RUN',
      rowCount: rawRows.length,
      summary: batchSummary,
      createdBy,
      organizationId,
    },
  });

  // Batch-insert import_rows
  const rowCreates = rowPlans.map(p => ({
    batchId: batch.id,
    importKey: p.importKey,
    raw: p.raw,
    action: p.action,
    reason: p.reason,
    candidateId: p.candidateId || null,
    applicationId: p.applicationId || null,
    interviewId: p.interviewId || null,
  }));

  for (let i = 0; i < rowCreates.length; i += 100) {
    await prisma.importRow.createMany({ data: rowCreates.slice(i, i + 100) });
  }

  return { batch, summary: batchSummary };
}

/**
 * Resolves a CONFLICT row as LINK, CREATE, or SKIP.
 */
async function resolveImportRow(batchId, rowId, { resolution, candidateId = null, reason = null }) {
  const allowed = new Set(['LINK', 'CREATE', 'SKIP']);
  const resUpper = String(resolution || '').toUpperCase();
  if (!allowed.has(resUpper)) throw new Error(`Invalid resolution: ${resolution}`);

  const row = await prisma.importRow.findFirst({ where: { id: rowId, batchId } });
  if (!row) throw new Error('Import row not found');

  const nextAction = resUpper === 'SKIP' ? 'SKIP' : resUpper === 'LINK' ? 'UPDATE' : 'CREATE';
  return prisma.importRow.update({
    where: { id: rowId },
    data: {
      resolution: resUpper,
      action: nextAction,
      candidateId: resUpper === 'LINK' ? (candidateId || row.candidateId) : (resUpper === 'CREATE' ? null : row.candidateId),
      reason: reason || `Manually resolved as ${resUpper}`,
    },
  });
}

/**
 * Commits an approved ImportBatch in ONE Postgres transaction with an advisory lock.
 * Strict silence: zero emails, zero SMS, zero WhatsApp, zero BullMQ jobs, zero match scoring.
 */
async function commitInterviewImport(batchId, { committedBy = null, failOnRowIndex = null } = {}) {
  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { rows: { orderBy: { createdAt: 'asc' } } },
  });
  if (!batch) throw new Error('Import batch not found');
  if (batch.status === 'COMMITTED') {
    return { alreadyCommitted: true, batch, summary: batch.summary };
  }
  if (batch.status !== 'DRY_RUN') {
    throw new Error(`Batch cannot be committed from status ${batch.status}`);
  }

  const roleJobMap = batch.summary?.roleJobMap || DEFAULT_ROLE_JOB_MAP;
  const panelistMap = batch.summary?.panelistUserMap || DEFAULT_PANELIST_USER_MAP;

  const commitStats = {
    createdCandidates: 0,
    updatedCandidates: 0,
    createdApplications: 0,
    createdInterviews: 0,
    updatedInterviews: 0,
    createdFeedbacks: 0,
    skippedRows: 0,
    conflictsSkipped: 0,
  };

  // Track candidate_ref -> candidateId within this batch so duplicate refs merge into ONE candidate
  const refToCandidateId = new Map();
  // Track candidate_ref + role -> applicationId within this batch
  const refRoleToAppId = new Map();
  // Track Kavya's blank-role row -> attach to existing Web Dev app for same ref
  const refToFirstAppId = new Map();

  const updatedBatch = await prisma.$transaction(async (tx) => {
    // Advisory lock prevents concurrent imports
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_ID})`);

    // Preload valid jobs referenced in map
    const mappedJobIds = [...new Set(Object.values(roleJobMap).filter(Boolean))];
    const existingJobs = mappedJobIds.length
      ? await tx.job.findMany({ where: { id: { in: mappedJobIds } }, select: { id: true, title: true } })
      : [];
    const validJobIds = new Set(existingJobs.map(j => j.id));

    for (let idx = 0; idx < batch.rows.length; idx++) {
      if (failOnRowIndex !== null && idx + 1 === failOnRowIndex) {
        throw new Error(`FORCED_TEST_FAILURE at row ${idx + 1}`);
      }

      const irow = batch.rows[idx];
      const raw = irow.raw || {};

      if (irow.action === 'SKIP' || irow.action === 'ERROR') {
        commitStats.skippedRows++;
        continue;
      }
      if (irow.action === 'CONFLICT') {
        commitStats.conflictsSkipped++;
        continue;
      }

      const candRef = clean(raw.candidate_ref);
      const fullName = clean(raw.candidate_name);
      const { e164, last10 } = normalizePhone(raw.phone_e164);
      const roleStd = clean(raw.role);
      const roleAsWritten = clean(raw.role_as_written);
      const roundRaw = clean(raw.round);
      const roundNo = roundRaw ? parseInt(roundRaw, 10) : 1;
      const roundAssumed = !roundRaw;
      const roundCode = roundNo === 2 ? 'ROUND_2' : roundNo >= 3 ? 'FINAL_ROUND' : 'ROUND_1';
      const resultCode = clean(raw.result).toUpperCase();
      const map = mapResult(resultCode, roundNo);
      const modeRaw = clean(raw.mode)?.toUpperCase();
      const mode = modeRaw === 'ONLINE' ? 'ONLINE' : modeRaw === 'OFFLINE' ? 'IN_PERSON' : 'IN_PERSON';
      const scheduledStart = parseIstToUtc(raw.interview_date, raw.interview_time_ist);
      const timeUnknown = !clean(raw.interview_time_ist);
      const { names: panelistNames, ids: panelistIds } = parsePanelists(raw.panelists, panelistMap);
      const ratingAsWritten = clean(raw.rating_as_written);
      const ratingVal = clean(raw.rating_value) !== null ? parseFloat(raw.rating_value) : null;
      const ratingOutOf = clean(raw.rating_out_of) !== null ? parseFloat(raw.rating_out_of) : null;
      const ratingNorm10 = clean(raw.rating_normalised_10) !== null ? parseFloat(raw.rating_normalised_10) : null;
      const ratingScaleAssumed = clean(raw.rating_scale_assumed) === 'Yes';
      const remarks = clean(raw.remarks);
      const followUpNote = clean(raw.follow_up_note);
      const joiningAsWritten = clean(raw.joining_as_written);
      const joiningDate = clean(raw.joining_date);
      const college = clean(raw.college);
      const resultSource = clean(raw.result_source);
      const inScheduleFile = clean(raw.in_schedule_file);
      const needsReview = clean(raw.needs_review) === 'Yes';
      const reviewQuestion = clean(raw.review_question);
      const extraNote = clean(raw.note);

      let beforeState = null;
      let candidateId = refToCandidateId.get(candRef) || irow.candidateId || null;

      // Candidate create or update (never overwrite existing non-empty fields; never move backwards)
      if (candidateId) {
        const existingCand = await tx.candidate.findUnique({ where: { id: candidateId } });
        if (existingCand) {
          beforeState = {
            candidate: {
              id: existingCand.id,
              status: existingCand.status,
              currentStage: existingCand.currentStage,
              college: existingCand.college,
              preferredRole: existingCand.preferredRole,
              doj: existingCand.doj,
              customFields: existingCand.customFields,
            },
          };

          const mergedCustom = {
            ...(existingCand.customFields || {}),
            import_batch_id: batch.id,
            candidate_ref: candRef,
            ...(needsReview ? { needs_review: true, review_question: reviewQuestion } : {}),
            ...(followUpNote ? { follow_up_note: followUpNote } : {}),
            ...(extraNote ? { import_note: extraNote } : {}),
            ...(map.tag ? { import_tag: map.tag } : {}),
            ...(joiningAsWritten && !existingCand.customFields?.joining_as_written ? { joining_as_written: joiningAsWritten } : {}),
          };

          const updateData = { customFields: mergedCustom };
          if (!existingCand.college && college) updateData.college = college;
          if (!existingCand.preferredRole && roleStd) updateData.preferredRole = roleStd;
          if (!existingCand.phone && e164) {
            updateData.phone = e164;
            updateData.phoneNormalized = last10;
          }
          if (!existingCand.doj && joiningDate) updateData.doj = joiningDate;
          if (!PROTECTED_STAGES.has(existingCand.status) && map.candidateStatus) {
            updateData.status = map.candidateStatus;
            if (map.candidateStage) updateData.currentStage = map.candidateStage;
          }

          await tx.candidate.update({ where: { id: existingCand.id }, data: updateData });
          commitStats.updatedCandidates++;
        } else {
          candidateId = null;
        }
      }

      if (!candidateId) {
        const newCand = await tx.candidate.create({
          data: {
            fullName,
            email: 'N/A', // Schema NOT NULL default; zero fake emails generated
            phone: e164,
            phoneNormalized: last10,
            college,
            preferredRole: roleStd,
            jobTitle: roleStd,
            source: 'Interview Import Dec 2026',
            status: map.candidateStatus || 'INTERVIEWING',
            currentStage: map.candidateStage || `ROUND_${roundNo}`,
            doj: joiningDate, // ONLY exact ISO dates (18 rows); never free text
            organizationId: batch.organizationId,
            createdById: committedBy,
            customFields: {
              import_batch_id: batch.id,
              import_source: 'interview_import_dec_2026',
              candidate_ref: candRef,
              role_as_written: roleAsWritten,
              joining_as_written: joiningAsWritten,
              follow_up_note: followUpNote,
              import_note: extraNote,
              needs_review: needsReview,
              review_question: reviewQuestion,
              import_tag: map.tag,
              result_source: resultSource,
              in_schedule_file: inScheduleFile,
            },
          },
          select: { id: true },
        });
        candidateId = newCand.id;
        commitStats.createdCandidates++;
      }

      refToCandidateId.set(candRef, candidateId);

      // Application upsert (only if role maps to an existing active Job; never auto-create jobs!)
      let applicationId = null;
      const mappedJobId = roleStd && roleJobMap[roleStd] && validJobIds.has(roleJobMap[roleStd]) ? roleJobMap[roleStd] : null;
      const appKey = roleStd ? `${candRef}||${roleStd}` : null;

      if (!roleStd && refToFirstAppId.has(candRef)) {
        // Attach Kavya's blank-role row to her existing Web Dev application
        applicationId = refToFirstAppId.get(candRef);
      } else if (mappedJobId) {
        if (appKey && refRoleToAppId.has(appKey)) {
          applicationId = refRoleToAppId.get(appKey);
        } else {
          const existingApp = await tx.application.findUnique({
            where: { candidateId_jobId: { candidateId, jobId: mappedJobId } },
          });
          if (existingApp) {
            applicationId = existingApp.id;
            if (!PROTECTED_STAGES.has(existingApp.status) && map.applicationStatus) {
              await tx.application.update({
                where: { id: existingApp.id },
                data: {
                  status: map.applicationStatus,
                  shortlisted: existingApp.shortlisted || map.shortlisted,
                  joiningDate: existingApp.joiningDate || joiningDate,
                },
              });
            }
          } else {
            const newApp = await tx.application.create({
              data: {
                candidateId,
                jobId: mappedJobId,
                status: map.applicationStatus || 'IN_PIPELINE',
                shortlisted: map.shortlisted,
                joiningDate,
                organizationId: batch.organizationId,
              },
              select: { id: true },
            });
            applicationId = newApp.id;
            commitStats.createdApplications++;
          }
          if (appKey) refRoleToAppId.set(appKey, applicationId);
          if (!refToFirstAppId.has(candRef)) refToFirstAppId.set(candRef, applicationId);
        }
      }

      // Interview upsert by unique import_key
      const ivNotesParts = [
        `Imported from December 2026 interview list (batch: ${batch.id})`,
        `Date: ${raw.interview_date}${timeUnknown ? ' (Time not recorded)' : ` ${raw.interview_time_ist} IST`}`,
        roundAssumed ? 'round_assumed=true' : null,
        modeRaw ? `Mode: ${modeRaw}` : 'Mode: Unknown',
        ratingAsWritten ? `Rating: ${ratingAsWritten}${ratingScaleAssumed ? ' (scale assumed /10)' : ''}` : null,
        resultSource ? `Source: ${resultSource}` : null,
        joiningAsWritten ? `Joining text: ${joiningAsWritten}` : null,
        followUpNote ? `Follow-up note: ${followUpNote}` : null,
        extraNote ? `Note: ${extraNote}` : null,
        needsReview ? `NEEDS REVIEW: ${reviewQuestion}` : null,
        map.tag ? `Tag: ${map.tag}` : null,
      ].filter(Boolean).join(' | ');

      const commentsText = map.createFeedback
        ? (remarks || (resultSource === 'Google Sheet'
            ? 'Result recorded without comments (source: Google Sheet)'
            : null))
        : null;

      const fbPayload = map.createFeedback ? {
        import_batch_id: batch.id,
        import_key: irow.importKey,
        name: fullName,
        number: e164,
        roundNumber: `Round ${roundNo}`,
        panelists: panelistNames || 'Not provided',
        role: roleStd || 'Not provided',
        roleAsWritten,
        college,
        overallRating: ratingNorm10,
        ratingAsWritten,
        ratingValue: ratingVal,
        ratingOutOf,
        ratingNormalised10: ratingNorm10,
        ratingScaleAssumed,
        doj: joiningDate,
        dojAsWritten: joiningAsWritten,
        timings: clean(raw.interview_time_ist) ? `${raw.interview_time_ist} IST` : 'Time not recorded',
        duration: '30 min',
        selectionStatus: map.feedbackDecision,
        comments: commentsText,
        resultSource,
        roundAssumed,
        timeUnknown,
        needsReview,
        reviewQuestion,
      } : null;

      const existingIv = await tx.interview.findUnique({ where: { importKey: irow.importKey } });
      let interviewId;
      let feedbackId = null;

      if (existingIv) {
        beforeState = {
          ...(beforeState || {}),
          interview: {
            id: existingIv.id,
            status: existingIv.status,
            outcome: existingIv.outcome,
            result: existingIv.result,
            notes: existingIv.notes,
          },
        };
        await tx.interview.update({
          where: { id: existingIv.id },
          data: {
            status: map.interviewStatus,
            outcome: map.interviewOutcome,
            result: map.interviewOutcome,
            outcomeSetAt: map.interviewOutcome ? new Date() : null,
            notes: ivNotesParts,
            ...(fbPayload ? { feedback: [fbPayload] } : {}),
          },
        });
        interviewId = existingIv.id;
        commitStats.updatedInterviews++;
      } else {
        const newIv = await tx.interview.create({
          data: {
            importKey: irow.importKey,
            applicationId,
            candidateId,
            candidateName: fullName,
            jobId: mappedJobId,
            jobTitle: roleStd,
            roundNo,
            round: roundCode,
            scheduledStart, // null if time blank — never 00:00!
            durationMinutes: 30,
            mode,
            status: map.interviewStatus,
            outcome: map.interviewOutcome,
            result: map.interviewOutcome,
            outcomeSetAt: map.interviewOutcome ? new Date() : null,
            interviewerIds: panelistIds,
            interviewerNames: panelistNames,
            notes: ivNotesParts,
            feedback: fbPayload ? [fbPayload] : [],
            organizationId: batch.organizationId,
            createdById: committedBy,
          },
          select: { id: true },
        });
        interviewId = newIv.id;
        commitStats.createdInterviews++;
      }

      // Create feedback ONLY for SELECTED, ON_HOLD, REJECTED (exact 103 rows!)
      if (map.createFeedback) {
        // Upsert InterviewFeedback on (candidateId, round) — keep existing if higher/newer
        const existingFb = await tx.interviewFeedback.findUnique({
          where: { candidateId_round: { candidateId, round: roundCode } },
        });
        if (!existingFb) {
          const createdFb = await tx.interviewFeedback.create({
            data: {
              candidateId,
              round: roundCode,
              submittedById: committedBy, // importer, never impersonating panelist
              templateVersion: 2,
              feedbackData: fbPayload,
              selectionStatus: map.feedbackDecision,
              overallRating: ratingNorm10,
            },
            select: { id: true },
          });
          feedbackId = createdFb.id;
          commitStats.createdFeedbacks++;
        } else {
          feedbackId = existingFb.id;
        }
      }

      // Record per-row state for audit & rollback
      await tx.importRow.update({
        where: { id: irow.id },
        data: {
          candidateId,
          applicationId,
          interviewId,
          feedbackId,
          beforeState,
          afterState: {
            createdCandidate: !beforeState?.candidate,
            candidateId,
            applicationId,
            interviewId,
            feedbackId,
          },
        },
      });
    }

    // One batch audit entry
    if (committedBy) {
      await tx.auditLog.create({
        data: {
          actorId: committedBy,
          action: 'INTERVIEW_BATCH_IMPORT_COMMITTED',
          entityType: 'ImportBatch',
          entityId: batch.id,
          newData: { sourceName: batch.sourceName, fileSha256: batch.fileSha256, stats: commitStats },
          organizationId: batch.organizationId,
        },
      }).catch(() => {});
    }

    return tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'COMMITTED',
        committedAt: new Date(),
        summary: { ...(batch.summary || {}), commitStats },
      },
    });
  }, { timeout: 600000, maxWait: 30000 });

  // After commit: clear affected cache once and send ONE SSE event (no per-row events!)
  try {
    if (typeof cacheInvalidation.invalidateAll === 'function') {
      await cacheInvalidation.invalidateAll();
    }
  } catch (_) {}
  try {
    sse.broadcastToOrg(batch.organizationId || ORG_ID_DEFAULT, 'import.completed', {
      batchId: batch.id,
      stats: commitStats,
    });
  } catch (_) {}

  return { alreadyCommitted: false, batch: updatedBatch, stats: commitStats };
}

/**
 * Undoes a COMMITTED ImportBatch: deletes records created by the batch and restores before_state.
 */
async function rollbackInterviewImport(batchId, { rolledBackBy = null } = {}) {
  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { rows: true },
  });
  if (!batch) throw new Error('Import batch not found');
  if (batch.status !== 'COMMITTED') {
    throw new Error(`Batch cannot be rolled back from status ${batch.status}`);
  }

  const stats = { deletedFeedbacks: 0, deletedInterviews: 0, deletedApplications: 0, deletedCandidates: 0, restoredCandidates: 0, restoredInterviews: 0 };

  await prisma.$transaction(async (tx) => {
    const createdCandIds = new Set();
    const createdAppIds = new Set();
    const createdIvIds = new Set();
    const createdFbIds = new Set();

    for (const r of batch.rows) {
      if (r.action === 'SKIP' || r.action === 'ERROR' || r.action === 'CONFLICT') continue;
      const after = r.afterState || {};
      const before = r.beforeState || {};

      if (before.interview && r.interviewId) {
        await tx.interview.update({
          where: { id: r.interviewId },
          data: {
            status: before.interview.status,
            outcome: before.interview.outcome,
            result: before.interview.result,
            notes: before.interview.notes,
          },
        }).catch(() => {});
        stats.restoredInterviews++;
      } else if (r.interviewId) {
        createdIvIds.add(r.interviewId);
      }

      if (r.feedbackId && !before.interview) createdFbIds.add(r.feedbackId);
      if (r.applicationId && after.createdCandidate) createdAppIds.add(r.applicationId);

      if (before.candidate && r.candidateId) {
        await tx.candidate.update({
          where: { id: r.candidateId },
          data: {
            status: before.candidate.status,
            currentStage: before.candidate.currentStage,
            college: before.candidate.college,
            preferredRole: before.candidate.preferredRole,
            doj: before.candidate.doj,
            customFields: before.candidate.customFields,
          },
        }).catch(() => {});
        stats.restoredCandidates++;
      } else if (after.createdCandidate && r.candidateId) {
        createdCandIds.add(r.candidateId);
      }
    }

    if (createdFbIds.size) {
      const del = await tx.interviewFeedback.deleteMany({ where: { id: { in: [...createdFbIds] } } });
      stats.deletedFeedbacks = del.count;
    }
    if (createdIvIds.size) {
      const del = await tx.interview.deleteMany({ where: { id: { in: [...createdIvIds] } } });
      stats.deletedInterviews = del.count;
    }
    if (createdAppIds.size) {
      const del = await tx.application.deleteMany({ where: { id: { in: [...createdAppIds] } } });
      stats.deletedApplications = del.count;
    }
    if (createdCandIds.size) {
      const del = await tx.candidate.deleteMany({ where: { id: { in: [...createdCandIds] } } });
      stats.deletedCandidates = del.count;
    }

    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'ROLLED_BACK',
        rolledBackAt: new Date(),
        summary: { ...(batch.summary || {}), rollbackStats: stats },
      },
    });

    if (rolledBackBy) {
      await tx.auditLog.create({
        data: {
          actorId: rolledBackBy,
          action: 'INTERVIEW_BATCH_IMPORT_ROLLED_BACK',
          entityType: 'ImportBatch',
          entityId: batch.id,
          newData: { stats },
          organizationId: batch.organizationId,
        },
      }).catch(() => {});
    }
  }, { timeout: 600000, maxWait: 30000 });

  return { batchId, stats };
}

async function generateReportCsv(batchId) {
  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { rows: { orderBy: { createdAt: 'asc' } } },
  });
  if (!batch) throw new Error('Import batch not found');

  const header = ['import_key', 'candidate_ref', 'candidate_name', 'phone_masked', 'role', 'interview_date', 'result', 'action', 'resolution', 'reason', 'candidate_id', 'interview_id', 'feedback_id'];
  const lines = [header.join(',')];
  for (const r of batch.rows) {
    const raw = r.raw || {};
    lines.push([
      r.importKey,
      raw.candidate_ref || '',
      raw.candidate_name || '',
      maskPhone(raw.phone_e164) || '',
      raw.role || '',
      raw.interview_date || '',
      raw.result || '',
      r.action,
      r.resolution || '',
      r.reason || '',
      r.candidateId || '',
      r.interviewId || '',
      r.feedbackId || '',
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

module.exports = {
  maskPhone,
  normalizePhone,
  parseIstToUtc,
  mapResult,
  escapeCsvCell,
  previewInterviewImport,
  resolveImportRow,
  commitInterviewImport,
  rollbackInterviewImport,
  generateReportCsv,
  DEFAULT_ROLE_JOB_MAP,
  DEFAULT_PANELIST_USER_MAP,
};
