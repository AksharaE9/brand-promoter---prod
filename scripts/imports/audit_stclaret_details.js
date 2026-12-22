'use strict';

const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const backendRequire = createRequire(path.join(BACKEND, 'package.json'));

backendRequire('dotenv').config({ path: path.join(BACKEND, '.env') });
const { PrismaClient } = backendRequire('@prisma/client');
const { determineCandidateMatchState } = require(path.join(BACKEND, 'src/modules/matching/scoringService'));

const prisma = new PrismaClient();
const DRIVE_TITLE = 'St. Claret College (Autonomous) — Jalahalli Campus Drive';

async function main() {
  console.log('=== 1. DB ENUM / VALUE CONVENTIONS ===');
  console.log('interview_feedbacks.selectionStatus:', await prisma.interviewFeedback.groupBy({ by: ['selectionStatus'], _count: { _all: true } }));
  console.log('interviews.outcome:', await prisma.interview.groupBy({ by: ['outcome'], _count: { _all: true } }));
  console.log('interviews.result:', await prisma.interview.groupBy({ by: ['result'], _count: { _all: true } }));
  console.log('interviews.mode:', await prisma.interview.groupBy({ by: ['mode'], _count: { _all: true } }));
  console.log('candidates.status:', await prisma.candidate.groupBy({ by: ['status'], _count: { _all: true } }));
  console.log('applications.status:', await prisma.application.groupBy({ by: ['status'], _count: { _all: true } }));
  console.log('college_drive_candidates.status:', await prisma.collegeDriveCandidate.groupBy({ by: ['status'], _count: { _all: true } }));
  console.log('top candidates.source:', await prisma.candidate.groupBy({ by: ['source'], _count: { _all: true }, orderBy: { _count: { source: 'desc' } }, take: 10 }));

  console.log('\n=== 2. ST. CLARET DRIVE + ALL 15 ROWS DETAILED CHECK ===');
  const drive = await prisma.collegeDrive.findFirst({ where: { title: DRIVE_TITLE, isDeleted: false } });
  const college = await prisma.college.findUnique({ where: { id: drive.collegeId } });
  console.log('College:', JSON.stringify(college, null, 2));
  console.log('Drive:', JSON.stringify(drive, null, 2));

  const dcs = await prisma.collegeDriveCandidate.findMany({ where: { driveId: drive.id } });
  const ids = dcs.map(x => x.candidateId);
  const cands = await prisma.candidate.findMany({
    where: { id: { in: ids } },
    include: {
      applications: { include: { job: true } },
      interviewFeedbacks: true,
      resumeFile: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, storageKey: true } },
      matchScores: true,
      resumeParseJobs: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
    orderBy: { createdAt: 'asc' },
  });
  const ivs = await prisma.interview.findMany({ where: { candidateId: { in: ids } }, orderBy: { createdAt: 'asc' } });

  let issues = [];
  console.log('\n--- Checking Match State via scoringService.determineCandidateMatchState ---');
  for (const c of cands) {
    const ms = await determineCandidateMatchState(c);
    const iv = ivs.find(x => x.candidateId === c.id);
    const fb = c.interviewFeedbacks[0];
    const dc = dcs.find(x => x.candidateId === c.id);
    const cf = c.customFields || {};
    const fd = fb?.feedbackData || {};

    // Check family_background leak into customFields
    if ('family' in cf || 'family_background' in cf || 'family_background_NEVER_SCORED' in cf) {
      issues.push(`${c.fullName}: family leaked into customFields`);
    }
    // Check joiningDate / doj
    if (c.doj !== null || c.applications.some(a => a.joiningDate !== null)) {
      issues.push(`${c.fullName}: non-null doj/joiningDate`);
    }
    // Check "-" / "NA" / "" placeholders in nullable fields
    for (const [k, v] of Object.entries(cf)) {
      if (v === '' || v === '-' || v === 'NA' || v === 'N/A') {
        issues.push(`${c.fullName}: placeholder value in customFields.${k} = "${v}"`);
      }
    }
    // Check resume parse state
    if (ms.state !== 'UNSUPPORTED_FILE') {
      issues.push(`${c.fullName}: determineCandidateMatchState returned "${ms.state}" (expected UNSUPPORTED_FILE)`);
    }
    // Check feedbackData.doj is null
    if (fd.doj !== null) {
      issues.push(`${c.fullName}: feedbackData.doj is "${fd.doj}" (expected null)`);
    }
    // Check zero rating
    if (fb?.overallRating === 0 || fb?.overallRating === null) {
      issues.push(`${c.fullName}: unexpected overallRating=${fb?.overallRating}`);
    }
    // Check duplicate interviews / feedbacks
    const ivCount = ivs.filter(x => x.candidateId === c.id).length;
    if (ivCount !== 1) issues.push(`${c.fullName}: expected 1 interview, found ${ivCount}`);
    if (c.interviewFeedbacks.length !== 1) issues.push(`${c.fullName}: expected 1 feedback, found ${c.interviewFeedbacks.length}`);

    console.log(
      `${c.fullName.padEnd(18)} | email=${String(c.email).padEnd(28)} | area=${String(c.area ?? 'NULL').padEnd(15)} | ` +
      `cand=${c.status.padEnd(8)} | dc=${dc.status.padEnd(11)} | iv=${iv.outcome.padEnd(8)} | fb=${fb.selectionStatus.padEnd(8)} | ` +
      `rate=${String(fb.overallRating).padEnd(3)} | matchState=${ms.state} | job=${c.applications[0]?.job?.title} | pdf=${c.resumeFile?.originalName} (${c.resumeFile?.sizeBytes}B)`
    );
  }

  console.log('\n=== 3. CHECK CANDIDATE SEARCH ("Gagan BN" vs "Gagan B N", "Sinchana", phone) ===');
  for (const term of ['Gagan B N', 'Gagan BN', 'Sinchana', '+918105410110', '8105410110']) {
    const hits = await prisma.candidate.findMany({
      where: {
        isDeleted: false,
        id: { in: ids },
        OR: [
          { fullName: { contains: term, mode: 'insensitive' } },
          { email: { contains: term, mode: 'insensitive' } },
          { phone: { contains: term } },
        ],
      },
      select: { fullName: true },
    });
    console.log(`Search "${term}": ${hits.length} hit(s) -> ${hits.map(h => h.fullName).join(', ') || '(NONE)'}`);
    if (hits.length === 0) issues.push(`Search "${term}" returns 0 hits in candidates.routes.js (customFields.name_as_in_notes not indexed in search OR)`);
  }

  console.log('\n=== 4. CHECK HEMAVATHI V & NOUHEED & SANIYA & SHIVANI DETAILS ===');
  for (const name of ['Hemavathi V', 'Mohammed Nouheed', 'Saniya S', 'Shivani Yadav K S', 'Gagan B N', 'Diksha Prasad']) {
    const c = cands.find(x => x.fullName === name);
    const fb = c.interviewFeedbacks[0];
    console.log(`\n-- ${name} --`);
    console.log('  email:', c.email, '| dc.email:', dcs.find(x => x.candidateId === c.id)?.email, '| verify_note:', c.customFields?.email_verify_note || null);
    console.log('  area:', c.area, '| course:', c.course, '| grad:', c.graduationYear, '| year_sem:', c.customFields?.year_semester_raw);
    console.log('  rating:', fb.overallRating, '| doj:', c.doj, '| doj_avail:', c.customFields?.doj_availability_text, '| timings:', c.customFields?.timings);
    console.log('  comments:', fb.feedbackData?.comments);
    console.log('  family (in feedbackData ONLY):', fb.feedbackData?.family);
    console.log('  family in customFields?:', 'family' in (c.customFields || {}) || 'family_background_NEVER_SCORED' in (c.customFields || {}));
    console.log('  flags:', c.customFields?.flags);
  }

  console.log('\n=== 5. AUDIT ISSUES FOUND ===');
  if (issues.length === 0) {
    console.log('ZERO ISSUES FOUND!');
  } else {
    issues.forEach((it, idx) => console.log(`${idx + 1}. [ISSUE] ${it}`));
  }

  await prisma.$disconnect();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
