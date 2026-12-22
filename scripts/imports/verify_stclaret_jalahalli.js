'use strict';

/**
 * scripts/imports/verify_stclaret_jalahalli.js
 *
 * Part 3.1 (Database Verification) + Part 3.3 (Reconciliation CSV) for:
 *   St. Claret College (Autonomous), Jalahalli — 21 Dec 2026 Campus Drive
 */

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const backendRequire = createRequire(path.join(BACKEND, 'package.json'));

backendRequire('dotenv').config({ path: path.join(BACKEND, '.env') });
const { parse } = backendRequire('csv-parse/sync');
const { PrismaClient } = backendRequire('@prisma/client');

const prisma = new PrismaClient();

const IMPORT_SOURCE = 'stclaret_jalahalli_2026_12_21';
const DRIVE_TITLE = 'St. Claret College (Autonomous) — Jalahalli Campus Drive';
const CSV_PATH = path.join(BACKEND, 'StClaret_Jalahalli_R1_injection_15.csv');
const RECON_CSV_PATH = path.join(ROOT, 'qa', 'reports', 'stclaret', 'reconciliation.csv');

function clean(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function escapeCsv(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function countPdfPages(buffer) {
  const str = buffer.toString('latin1');
  const m = str.match(/\/Type\s*\/Page\b(?!s)/g);
  return m ? m.length : 0;
}

async function main() {
  console.log('================================================================');
  console.log('PART 3.1 — ST. CLARET DATABASE VERIFICATION & RECONCILIATION');
  console.log('================================================================\n');

  const checks = [];
  function check(name, passed, evidence) {
    checks.push({ Check: name, Status: passed ? 'PASS' : 'FAIL', Evidence: evidence });
    console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}: ${evidence}`);
  }

  // 1. College & Drive
  const colleges = await prisma.college.findMany({
    where: { name: { contains: 'claret', mode: 'insensitive' } },
  });
  check(
    'Single St. Claret College with area Jalahalli',
    colleges.length === 1 && colleges[0].area === 'Jalahalli' && colleges[0].location.includes('Jalahalli'),
    `count=${colleges.length}, name="${colleges[0]?.name}", area="${colleges[0]?.area}", location="${colleges[0]?.location}"`
  );

  const drives = await prisma.collegeDrive.findMany({
    where: { title: DRIVE_TITLE, isDeleted: false },
  });
  check(
    'Single St. Claret Drive dated 2026-12-21',
    drives.length === 1 && drives[0].dateFrom === '2026-12-21',
    `count=${drives.length}, id=${drives[0]?.id}, dateFrom=${drives[0]?.dateFrom}`
  );

  const drive = drives[0];
  if (!drive) {
    console.error('Drive not found — stopping verification.');
    await prisma.$disconnect();
    process.exit(1);
  }

  // 2. Drive candidates
  const driveCandidates = await prisma.collegeDriveCandidate.findMany({
    where: { driveId: drive.id },
  });
  const phones = new Set(driveCandidates.map(dc => dc.phone));
  check(
    '15 Drive Candidates with 0 duplicate phones',
    driveCandidates.length === 15 && phones.size === 15,
    `driveCandidates=${driveCandidates.length}, uniquePhones=${phones.size}`
  );

  const candidateIds = driveCandidates.map(dc => dc.candidateId);
  const candidates = await prisma.candidate.findMany({
    where: { id: { in: candidateIds } },
    include: {
      applications: true,
      interviewFeedbacks: { where: { round: 'ROUND_1' } },
      resumeParseJobs: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });

  const interviews = await prisma.interview.findMany({
    where: { candidateId: { in: candidateIds }, roundNo: 1 },
  });

  const fileMetaIds = candidates.map(c => c.resumeFileId).filter(Boolean);
  const fileMetas = await prisma.fileMeta.findMany({
    where: { id: { in: fileMetaIds } },
    select: { id: true, originalName: true, mimeType: true, sizeBytes: true, storageKey: true, fileData: true },
  });
  const fileMetaMap = new Map(fileMetas.map(fm => [fm.id, fm]));

  // 3. Outcomes
  const outcomeCounts = { SELECTED: 0, REJECTED: 0, ON_HOLD: 0, OTHER: 0 };
  for (const iv of interviews) {
    if (iv.outcome === 'SELECTED') outcomeCounts.SELECTED++;
    else if (iv.outcome === 'REJECTED') outcomeCounts.REJECTED++;
    else if (iv.outcome === 'ON_HOLD') outcomeCounts.ON_HOLD++;
    else outcomeCounts.OTHER++;
  }
  check(
    '15 Round 1 COMPLETED interviews with 10 SELECTED / 4 REJECTED / 1 ON_HOLD',
    interviews.length === 15 &&
      interviews.every(iv => iv.status === 'COMPLETED') &&
      outcomeCounts.SELECTED === 10 &&
      outcomeCounts.REJECTED === 4 &&
      outcomeCounts.ON_HOLD === 1 &&
      outcomeCounts.OTHER === 0,
    `total=${interviews.length}, statuses=${JSON.stringify([...new Set(interviews.map(i => i.status))])}, outcomes=${JSON.stringify(outcomeCounts)}`
  );

  // 4. Ratings
  const zeroRatings = candidates.filter(c => c.interviewFeedbacks[0]?.overallRating === 0);
  const gagan = candidates.find(c => c.fullName === 'Gagan B N');
  const saniya = candidates.find(c => c.fullName === 'Saniya S');
  check(
    'Decimal ratings preserved (Gagan=6.5, Saniya=7.5) and zero 0-ratings',
    gagan?.interviewFeedbacks[0]?.overallRating === 6.5 &&
      saniya?.interviewFeedbacks[0]?.overallRating === 7.5 &&
      zeroRatings.length === 0,
    `Gagan=${gagan?.interviewFeedbacks[0]?.overallRating}, Saniya=${saniya?.interviewFeedbacks[0]?.overallRating}, zeroRatings=${zeroRatings.length}`
  );

  // 5. Resumes
  const saniyaFm = saniya ? fileMetaMap.get(saniya.resumeFileId) : null;
  const saniyaPages = saniyaFm?.fileData ? countPdfPages(Buffer.from(saniyaFm.fileData)) : 0;
  const allResumesOk = candidates.every(c => {
    const fm = fileMetaMap.get(c.resumeFileId);
    return fm && fm.storageKey?.startsWith('db://') && fm.mimeType === 'application/pdf' && fm.fileData && fm.fileData.length === fm.sizeBytes && fm.sizeBytes > 0;
  });
  check(
    '15 resumes in durable Postgres BYTEA store (Saniya S = 2 pages)',
    allResumesOk && fileMetas.length === 15 && saniyaPages === 2,
    `fileMetas=${fileMetas.length}, allBytesValid=${allResumesOk}, saniyaPages=${saniyaPages}, saniyaSize=${saniyaFm?.sizeBytes}`
  );

  // 6. Joining date NULL
  const badDoj = candidates.filter(c => c.doj !== null || c.applications.some(a => a.joiningDate !== null));
  check(
    'All 15 joining dates NULL (availability stored separately)',
    badDoj.length === 0 && candidates.every(c => 'doj_availability_text' in (c.customFields || {})),
    `nonNullDojCount=${badDoj.length}`
  );

  // 7. Panelist placeholder & analytics exclusion
  const allPlaceholderOk = interviews.every(iv => Array.isArray(iv.interviewerIds) && iv.interviewerIds.length === 0 && iv.interviewerNames === 'Revanth (unconfirmed)');
  check(
    'Panelist = Revanth (unconfirmed) placeholder, excluded from per-panelist analytics',
    allPlaceholderOk,
    `interviewerIdsEmpty=${allPlaceholderOk}, names="${interviews[0]?.interviewerNames}"`
  );

  // 8. Hemavathi V email note
  const hemavathi = candidates.find(c => c.fullName === 'Hemavathi V');
  const hemavathiDc = driveCandidates.find(dc => dc.candidateId === hemavathi?.id);
  check(
    'Hemavathi V email unverified note + DriveCandidate.email NULL',
    hemavathiDc?.email === null && Boolean(hemavathi?.customFields?.email_verify_note),
    `driveCandidate.email=${hemavathiDc?.email}, candidate.email="${hemavathi?.email}" (NOT NULL schema default), note="${hemavathi?.customFields?.email_verify_note}"`
  );

  // 9. Caveats on Hemavathi V & Mohammed Nouheed
  const nouheed = candidates.find(c => c.fullName === 'Mohammed Nouheed');
  check(
    'Review caveats visible on Hemavathi V & Mohammed Nouheed',
    hemavathi?.interviewFeedbacks[0]?.feedbackData?.comments?.includes('needs review') &&
      nouheed?.interviewFeedbacks[0]?.feedbackData?.comments?.includes('review in 2nd round'),
    `Hemavathi="${hemavathi?.interviewFeedbacks[0]?.feedbackData?.comments}", Nouheed="${nouheed?.interviewFeedbacks[0]?.feedbackData?.comments}"`
  );

  // 10. Parse job status (no fake scores)
  const fakeScores = await prisma.matchScore.count({ where: { candidateId: { in: candidateIds } } });
  const unsupportedJobs = candidates.filter(c => c.resumeParseJobs[0]?.status === 'UNSUPPORTED_FORMAT').length;
  check(
    'Photo-based resumes flagged UNSUPPORTED_FORMAT (0 fake scores)',
    fakeScores === 0 && unsupportedJobs === 15,
    `fakeScores=${fakeScores}, UNSUPPORTED_FORMAT=${unsupportedJobs}/15`
  );

  // 11. Reconciliation CSV
  const rows = parse(fs.readFileSync(CSV_PATH, 'utf-8'), { columns: true, skip_empty_lines: true, trim: true });
  const reconHeader = [
    'row_no', 'full_name', 'phone_e164', 'csv_email', 'db_dc_email', 'db_cand_email',
    'csv_course', 'db_course', 'csv_area', 'db_area', 'csv_outcome', 'db_outcome',
    'csv_rating', 'db_rating', 'csv_doj_avail', 'db_doj_avail', 'db_joining_date',
    'csv_panelist', 'db_panelist', 'db_resume_pages', 'status', 'notes'
  ];
  const reconLines = [reconHeader.join(',')];
  let matchCount = 0;

  for (const r of rows) {
    const c = candidates.find(x => x.phone === clean(r.phone_e164));
    const dc = c ? driveCandidates.find(x => x.candidateId === c.id) : null;
    const iv = c ? interviews.find(x => x.candidateId === c.id) : null;
    const fb = c?.interviewFeedbacks[0];
    const fm = c ? fileMetaMap.get(c.resumeFileId) : null;
    const pages = fm?.fileData ? countPdfPages(Buffer.from(fm.fileData)) : 0;

    const csvRating = clean(r.rating_out_of_10) !== null ? parseFloat(r.rating_out_of_10) : null;
    const dbRating = fb?.overallRating ?? null;
    const csvEmail = clean(r.email);
    const dbDcEmail = dc?.email ?? null;
    const csvArea = clean(r.current_area);
    const dbArea = c?.area ?? null;
    const csvDojAvail = clean(r.doj_availability_text);
    const dbDojAvail = c?.customFields?.doj_availability_text ?? null;
    const dbJoiningDate = c?.doj ?? null;

    const issues = [];
    if (!c) issues.push('missing_candidate');
    if (c && c.fullName !== clean(r.full_name)) issues.push('name_mismatch');
    if (dbDcEmail !== csvEmail) issues.push('dc_email_mismatch');
    if (c?.course !== clean(r.course_normalized)) issues.push('course_mismatch');
    if (dbArea !== csvArea) issues.push('area_mismatch');
    if (iv?.outcome !== clean(r.outcome)) issues.push('outcome_mismatch');
    if (dbRating !== csvRating) issues.push('rating_mismatch');
    if (dbDojAvail !== csvDojAvail) issues.push('doj_avail_mismatch');
    if (dbJoiningDate !== null) issues.push('joining_date_not_null');
    if (pages < 1) issues.push('resume_missing');

    const status = issues.length === 0 ? 'MATCH' : 'MISMATCH';
    if (status === 'MATCH') matchCount++;

    const note = !csvEmail
      ? 'Candidate.email="N/A" (NOT NULL schema default); CollegeDriveCandidate.email=NULL; email_verify_note set'
      : (issues.join('; ') || 'OK');

    reconLines.push([
      r.row_no, r.full_name, r.phone_e164, csvEmail || '', dbDcEmail || '', c?.email || '',
      r.course_normalized, c?.course || '', csvArea || '', dbArea || '',
      r.outcome, iv?.outcome || '', csvRating ?? '', dbRating ?? '',
      csvDojAvail || '', dbDojAvail || '', dbJoiningDate ?? 'NULL',
      r.panelist_name, iv?.interviewerNames || '', pages, status, note
    ].map(escapeCsv).join(','));
  }

  fs.writeFileSync(RECON_CSV_PATH, reconLines.join('\n') + '\n', 'utf-8');
  check(
    'Reconciliation CSV 15/15 MATCH',
    matchCount === 15,
    `MATCH=${matchCount}/15 -> ${RECON_CSV_PATH}`
  );

  const failed = checks.filter(c => c.Status === 'FAIL').length;
  console.log(`\nVerification Summary: ${checks.length - failed}/${checks.length} PASS, ${failed} FAIL`);
  console.table(checks.map(c => ({ Check: c.Check, Status: c.Status })));

  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
