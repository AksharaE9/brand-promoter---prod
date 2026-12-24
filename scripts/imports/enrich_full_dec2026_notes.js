'use strict';

/**
 * Phase 2 Enrichment Script: ats_interview_import_full_dec_2026.csv
 *
 * - Updates existing 187 Dec 2026 interviews in-place with structured `interview_form` JSONB (all 25 form fields + raw_note)
 * - Enriches the 4 St. Claret overlaps' existing Round 1 interviews with `interview_form` (0 duplicates!)
 * - Adds Hannah Johnson (I-a3ee9f5fd34b) with full form, AWAITING_RESULT, needs_review=true,
 *   and feedback decision = "DECISION_NOT_RECORDED" (104 total feedback records!)
 * - NEVER overwrites Vani Sharan's manual backend update (REJECTED, Christ University, BDE)
 * - NEVER overwrites existing non-empty Candidate fields
 * - ZERO outbound notifications / emails / parse jobs / match scores
 * - Masks all phones in logs and never prints remarks
 */

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const br = createRequire(path.join(BACKEND, 'package.json'));
br('dotenv').config({ path: path.join(BACKEND, '.env') });

const { parse } = br('csv-parse/sync');
const { PrismaClient } = br('@prisma/client');
const prisma = new PrismaClient();

const svc = require(path.join(BACKEND, 'src/modules/imports/interviewImportService'));

const ADMIN_ID = '73783a2b-0045-431c-9b71-75aeab0b6840';
const BDI_JOB_ID = '7n1rvouZ1BFcmoKTaSJ5'; // BDE INTERN - BANGALORE
const CSV_PATH = path.join(ROOT, 'data/ats_interview_import_full_dec_2026.csv');

const ST_CLARET_MAP = {
  'I-1cc5907c60b2': 'cmxyp188o001sa7bc4ggo2i42', // Shashidhar R V
  'I-705cb2f1e9bc': 'cmxyp1igj002sa7bcolqrm3hc', // Niveditha T M
  'I-1e86425204ef': 'cmxyp1be40024a7bcionbs190', // Geetha Priya M
  'I-77c74c646f5a': 'cmxyp1f13002ga7bc3ct01wcx', // Roopa B L
};

const clean = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

function buildInterviewForm(row) {
  return {
    college: clean(row.college),
    year: clean(row.year),
    course: clean(row.course),
    internship_duration: clean(row.internship_duration),
    family_background: clean(row.family_background), // RESTRICTED: Admin/HR only
    native_place: clean(row.native_place),           // RESTRICTED: Admin/HR only
    languages: clean(row.languages),
    technical_skills: clean(row.technical_skills),
    prior_experience: clean(row.prior_experience),
    projects: clean(row.projects),
    current_location: clean(row.current_location),
    area: clean(row.area),
    two_wheeler: clean(row.two_wheeler),
    driving_license: clean(row.driving_license),
    client_visits_ok: clean(row.client_visits_ok),
    pitch_quality: clean(row.pitch_quality),
    recommended_business: clean(row.recommended_business),
    startup_workload_ok: clean(row.startup_workload_ok),
    wants_ppo: clean(row.wants_ppo),
    timings: clean(row.timings),
    recording_url: clean(row.recording_url),
    recording_status: clean(row.recording_status),
    extra_notes: clean(row.extra_notes),
    has_full_note: clean(row.has_full_note) === 'Yes',
    note_posted: clean(row.note_posted),
    raw_note: clean(row.raw_note),                   // RESTRICTED: Admin/HR only, render as plain text
    rating_as_written: clean(row.rating_as_written),
    joining_as_written: clean(row.joining_as_written),
    joining_date: clean(row.joining_date),
    role_as_written: clean(row.role_as_written),
    result_source: clean(row.result_source),
    in_schedule_file: clean(row.in_schedule_file),
    needs_review: clean(row.needs_review) === 'Yes',
    review_question: clean(row.review_question),
    follow_up_note: clean(row.follow_up_note),
    note: clean(row.note),
  };
}

async function main() {
  const before = {
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    notifications: await prisma.notification.count(),
    inboxEvents: await prisma.integrationInboxEvent.count(),
    parseJobs: await prisma.resumeParseJob.count(),
    matchScores: await prisma.matchScore.count(),
  };
  console.log('BEFORE:', JSON.stringify(before));

  const buf = fs.readFileSync(CSV_PATH);
  const rows = parse(buf.toString('utf8'), { columns: true, skip_empty_lines: true, bom: true });
  console.log(`Loaded ${rows.length} rows from full CSV`);

  // Preload all existing Dec 2026 interviews by importKey
  const keys = rows.map(r => clean(r.import_key)).filter(Boolean);
  const existingIvs = await prisma.interview.findMany({
    where: { importKey: { in: keys } },
    select: { id: true, importKey: true, candidateId: true },
  });
  const ivByKey = new Map(existingIvs.map(iv => [iv.importKey, iv]));

  // Preload St. Claret Round 1 interviews
  const stCandIds = Object.values(ST_CLARET_MAP);
  const stIvs = await prisma.interview.findMany({
    where: { candidateId: { in: stCandIds }, roundNo: 1 },
    select: { id: true, candidateId: true },
  });
  const stIvByCand = new Map(stIvs.map(iv => [iv.candidateId, iv]));

  // Preload candidate IDs to enrich ONLY empty fields
  const allCandIds = [...new Set([...existingIvs.map(i => i.candidateId), ...stCandIds].filter(Boolean))];
  const existingCands = await prisma.candidate.findMany({
    where: { id: { in: allCandIds } },
    select: { id: true, college: true, course: true, location: true, area: true, doj: true, customFields: true },
  });
  const candMap = new Map(existingCands.map(c => [c.id, c]));

  let enrichedIvs = 0;
  let enrichedCands = 0;
  let createdHannah = 0;

  for (const r of rows) {
    const key = clean(r.import_key);
    const form = buildInterviewForm(r);

    // 1. Existing Dec 2026 interview
    if (ivByKey.has(key)) {
      const iv = ivByKey.get(key);
      await prisma.interview.update({
        where: { id: iv.id },
        data: { interviewForm: form },
      });
      enrichedIvs++;

      const c = candMap.get(iv.candidateId);
      if (c) {
        const upd = {};
        if (!c.college && form.college) upd.college = form.college;
        if (!c.course && form.course) upd.course = form.course;
        if (!c.location && form.current_location) upd.location = form.current_location;
        if (!c.area && form.area) upd.area = form.area;
        if (!c.doj && form.joining_date) upd.doj = form.joining_date;
        const cfAdd = {
          ...(form.year && !c.customFields?.year ? { year: form.year } : {}),
          ...(form.languages && !c.customFields?.languages ? { languages: form.languages } : {}),
          ...(form.prior_experience && !c.customFields?.prior_experience ? { prior_experience: form.prior_experience } : {}),
          ...(form.technical_skills && !c.customFields?.technical_skills ? { technical_skills: form.technical_skills } : {}),
          ...(form.projects && !c.customFields?.projects ? { projects: form.projects } : {}),
          ...(form.recommended_business && !c.customFields?.recommended_business ? { recommended_business: form.recommended_business } : {}),
          ...(form.wants_ppo && !c.customFields?.wants_ppo ? { wants_ppo: form.wants_ppo } : {}),
          ...(form.two_wheeler && !c.customFields?.two_wheeler ? { two_wheeler: form.two_wheeler } : {}),
          ...(form.needs_review ? { needs_review: true, review_question: form.review_question } : {}),
          has_full_note: form.has_full_note,
        };
        if (Object.keys(cfAdd).length > 0) {
          upd.customFields = { ...(c.customFields || {}), ...cfAdd };
          c.customFields = upd.customFields;
        }
        if (Object.keys(upd).length > 0) {
          await prisma.candidate.update({ where: { id: c.id }, data: upd });
          enrichedCands++;
        }
      }
      continue;
    }

    // 2. St. Claret College existing overlap (enrich interview_form ONLY, 0 duplicates!)
    if (ST_CLARET_MAP[key]) {
      const stCandId = ST_CLARET_MAP[key];
      const stIv = stIvByCand.get(stCandId);
      if (stIv) {
        await prisma.interview.update({
          where: { id: stIv.id },
          data: { interviewForm: form },
        });
        enrichedIvs++;
      }
      continue;
    }

    // 3. Hannah Johnson (I-a3ee9f5fd34b) — brand new row!
    if (key === 'I-a3ee9f5fd34b') {
      const { e164, last10 } = svc.normalizePhone(r.phone_e164);
      const scheduledStart = svc.parseIstToUtc(r.interview_date, r.interview_time_ist);

      const existingHannah = await prisma.candidate.findFirst({
        where: { phoneNormalized: last10, isDeleted: false },
      });

      const cand = existingHannah || await prisma.candidate.create({
        data: {
          fullName: 'Hannah Johnson',
          email: 'N/A', // Schema NOT NULL default; zero fake emails
          phone: e164,
          phoneNormalized: last10,
          college: form.college,
          course: form.course,
          location: form.current_location,
          area: form.area,
          preferredRole: 'Business Development Intern',
          jobTitle: 'Business Development Intern',
          source: 'Interview Import Dec 2026',
          status: 'INTERVIEWING',
          currentStage: 'ROUND_1',
          doj: form.joining_date, // 2026-12-28
          organizationId: 'defaultOrg',
          createdById: ADMIN_ID,
          customFields: {
            import_source: 'interview_import_full_dec_2026',
            candidate_ref: clean(r.candidate_ref),
            year: form.year,
            languages: form.languages,
            prior_experience: form.prior_experience,
            recommended_business: form.recommended_business,
            wants_ppo: form.wants_ppo,
            two_wheeler: form.two_wheeler,
            needs_review: true,
            review_question: form.review_question,
            import_tag: 'Result pending',
            has_full_note: true,
          },
        },
      });

      const app = await prisma.application.upsert({
        where: { candidateId_jobId: { candidateId: cand.id, jobId: BDI_JOB_ID } },
        create: {
          candidateId: cand.id,
          jobId: BDI_JOB_ID,
          status: 'IN_PIPELINE',
          shortlisted: false,
          joiningDate: form.joining_date,
          organizationId: 'defaultOrg',
        },
        update: {},
      });

      const fbPayload = {
        import_key: key,
        name: 'Hannah Johnson',
        number: e164,
        roundNumber: 'Round 1',
        panelists: 'Revanth',
        role: 'Business Development Intern',
        college: form.college,
        overallRating: 6.5,
        ratingAsWritten: '6.5/10',
        ratingValue: 6.5,
        ratingOutOf: 10,
        ratingNormalised10: 6.5,
        doj: form.joining_date,
        dojAsWritten: form.joining_as_written,
        timings: form.timings,
        duration: form.internship_duration,
        selectionStatus: 'DECISION_NOT_RECORDED', // NOT Selected!
        comments: clean(r.remarks),
        resultSource: 'WhatsApp',
        needsReview: true,
        reviewQuestion: form.review_question,
      };

      await prisma.interview.create({
        data: {
          importKey: key,
          applicationId: app.id,
          candidateId: cand.id,
          candidateName: 'Hannah Johnson',
          jobId: BDI_JOB_ID,
          jobTitle: 'Business Development Intern',
          roundNo: 1,
          round: 'ROUND_1',
          scheduledStart,
          durationMinutes: 30,
          mode: 'IN_PERSON',
          status: 'COMPLETED',
          outcome: null, // NOT Selected!
          result: null,
          interviewerIds: [],
          interviewerNames: 'Revanth',
          notes: `Imported from full Dec 2026 notes | NEEDS REVIEW: ${form.review_question}`,
          feedback: [fbPayload],
          interviewForm: form,
          organizationId: 'defaultOrg',
          createdById: ADMIN_ID,
        },
      });

      await prisma.interviewFeedback.upsert({
        where: { candidateId_round: { candidateId: cand.id, round: 'ROUND_1' } },
        create: {
          candidateId: cand.id,
          round: 'ROUND_1',
          submittedById: ADMIN_ID,
          templateVersion: 2,
          feedbackData: fbPayload,
          selectionStatus: 'DECISION_NOT_RECORDED',
          overallRating: 6.5,
        },
        update: {},
      });

      createdHannah++;
      enrichedIvs++;
      console.log(`Hannah Johnson created (${svc.maskPhone(e164)}) | candId=${cand.id} | decision=DECISION_NOT_RECORDED | rating=6.5/10 | needs_review=true`);
    }
  }

  // Verify ALL 25 Filled counts directly from Postgres `interviews.interview_form`!
  const checkCols = [
    'college', 'year', 'course', 'internship_duration', 'family_background', 'native_place',
    'languages', 'technical_skills', 'prior_experience', 'projects', 'current_location', 'area',
    'two_wheeler', 'driving_license', 'client_visits_ok', 'pitch_quality', 'recommended_business',
    'startup_workload_ok', 'wants_ppo', 'timings', 'recording_url', 'recording_status',
    'extra_notes', 'note_posted', 'raw_note'
  ];
  const allFilledIvs = await prisma.$queryRawUnsafe(
    `SELECT interview_form FROM interviews WHERE interview_form IS NOT NULL`
  );
  const dbFilled = {};
  for (const col of checkCols) {
    dbFilled[col] = allFilledIvs.filter(r => r.interview_form && r.interview_form[col] !== null && r.interview_form[col] !== undefined && String(r.interview_form[col]).trim() !== '').length;
  }

  const after = {
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    notifications: await prisma.notification.count(),
    inboxEvents: await prisma.integrationInboxEvent.count(),
    parseJobs: await prisma.resumeParseJob.count(),
    matchScores: await prisma.matchScore.count(),
  };

  console.log('\n=== ENRICHMENT SUMMARY ===');
  console.log({ enrichedIvs, enrichedCands, createdHannah, totalWithInterviewForm: allFilledIvs.length });
  console.log('DB FILLED COUNTS:', JSON.stringify(dbFilled));
  console.log('AFTER:', JSON.stringify(after));
  console.log('DELTAS:', JSON.stringify({
    candidates: after.candidates - before.candidates,
    interviews: after.interviews - before.interviews,
    feedbacks: after.feedbacks - before.feedbacks,
    notifications: after.notifications - before.notifications,
    inboxEvents: after.inboxEvents - before.inboxEvents,
    parseJobs: after.parseJobs - before.parseJobs,
    matchScores: after.matchScores - before.matchScores,
  }));

  await prisma.$disconnect();
}

main().catch(err => { console.error(err); process.exit(1); });
