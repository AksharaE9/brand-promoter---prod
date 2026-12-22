'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { PrismaClient } = require('@prisma/client');
const { resolveCandidateRole } = require('../src/modules/matching/roleResolver');

const prisma = new PrismaClient();

function last10(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

async function main() {
  const csvPath = path.resolve(__dirname, '../StClaret_Jalahalli_R1_injection_15.csv');
  const raw = fs.readFileSync(csvPath, 'utf-8');
  const rows = parse(raw, { columns: true, skip_empty_lines: true, trim: true });
  console.log(`CSV loaded: ${rows.length} rows\n`);

  // 1. Colleges matching claret / scc
  const colleges = await prisma.college.findMany({
    where: {
      OR: [
        { name: { contains: 'claret', mode: 'insensitive' } },
        { name: { contains: 'scc', mode: 'insensitive' } },
        { area: { contains: 'jalahalli', mode: 'insensitive' } },
        { location: { contains: 'jalahalli', mode: 'insensitive' } },
      ],
    },
  });
  console.log('=== 1A. COLLEGES MATCHING claret / scc / jalahalli ===');
  console.log(JSON.stringify(colleges, null, 2));

  const drives = await prisma.collegeDrive.findMany({
    where: {
      isDeleted: false,
      OR: [
        { title: { contains: 'claret', mode: 'insensitive' } },
        { title: { contains: 'scc', mode: 'insensitive' } },
        { dateFrom: '2026-12-21' },
      ],
    },
  });
  console.log('\n=== 1B. DRIVES MATCHING claret / scc / 2026-12-21 ===');
  console.log(JSON.stringify(drives, null, 2));

  // 2. Existing candidates lookup by phone & email
  console.log('\n=== 2. CANDIDATE DEDUPLICATION CHECK (PHONE + EMAIL) ===');
  for (const r of rows) {
    const p10 = last10(r.phone_e164);
    const phoneMatches = await prisma.candidate.findMany({
      where: {
        isDeleted: false,
        OR: [
          { phone: { contains: p10 } },
          { phoneNormalized: { contains: p10 } },
        ],
      },
      select: { id: true, fullName: true, phone: true, phoneNormalized: true, email: true, college: true, source: true, organizationId: true },
    });

    const isHighEmail = r.email && String(r.email_confidence).toLowerCase() === 'high';
    const emailMatches = isHighEmail
      ? await prisma.candidate.findMany({
          where: {
            isDeleted: false,
            email: { equals: r.email.trim(), mode: 'insensitive' },
          },
          select: { id: true, fullName: true, phone: true, phoneNormalized: true, email: true, college: true, source: true, organizationId: true },
        })
      : [];

    const phoneIds = new Set(phoneMatches.map(m => m.id));
    const emailIds = new Set(emailMatches.map(m => m.id));
    let status = 'NEW';
    if (phoneMatches.length > 0 && emailMatches.length > 0) {
      const overlap = [...phoneIds].filter(id => emailIds.has(id));
      status = overlap.length > 0 ? 'MATCH_BOTH' : 'IDENTITY_CONFLICT';
    } else if (phoneMatches.length > 0) {
      status = 'MATCH_PHONE';
    } else if (emailMatches.length > 0) {
      status = 'MATCH_EMAIL';
    }

    console.log(`Row ${r.row_no} | ${r.full_name} | ${r.phone_e164} | ${r.email || '(NULL)'} => ${status}`);
    if (phoneMatches.length) console.log('  phoneMatches:', JSON.stringify(phoneMatches));
    if (emailMatches.length) console.log('  emailMatches:', JSON.stringify(emailMatches));
  }

  // 3. Jobs & JDs
  console.log('\n=== 3A. JOBS MATCHING business dev / bde ===');
  const jobs = await prisma.job.findMany({
    where: {
      isActive: true,
      OR: [
        { title: { contains: 'business', mode: 'insensitive' } },
        { title: { contains: 'bde', mode: 'insensitive' } },
      ],
    },
    select: { id: true, title: true, organizationId: true, department: true, location: true },
  });
  console.log(JSON.stringify(jobs, null, 2));

  console.log('\n=== 3B. ALL ACTIVE JOB DESCRIPTIONS + ALIASES ===');
  const jds = await prisma.jobDescription.findMany({
    where: { status: 'active' },
    include: { aliases: true, versions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true } } },
  });
  console.log(JSON.stringify(jds.map(j => ({
    id: j.id,
    title: j.title,
    jobId: j.jobId,
    organizationId: j.organizationId,
    latestVersion: j.versions[0],
    aliases: j.aliases.filter(a => /bd|business|sales/i.test(a.alias)).map(a => `${a.alias} (${a.kind})`),
  })), null, 2));

  console.log('\n=== 3C. RESOLVE "business development intern" VIA roleResolver ===');
  const resRaw = await resolveCandidateRole({ preferredRole: 'business development intern', jobTitle: 'business development intern', applications: [] }, 'defaultOrg');
  console.log(JSON.stringify({
    status: resRaw.status,
    jdTitle: resRaw.jd?.title,
    jdId: resRaw.jd?.id,
    jdJobId: resRaw.jd?.jobId,
    resolutionKind: resRaw.resolutionKind,
    aliasMatched: resRaw.aliasMatched,
    reason: resRaw.reason,
  }, null, 2));

  // 4. Panelist Revanth & Super Admin
  console.log('\n=== 4. USERS MATCHING revanth & SUPER_ADMIN ===');
  const revanthUsers = await prisma.user.findMany({
    where: {
      isDeleted: false,
      OR: [
        { fullName: { contains: 'revanth', mode: 'insensitive' } },
        { email: { contains: 'revanth', mode: 'insensitive' } },
      ],
    },
    select: { id: true, fullName: true, email: true, role: true, status: true, isActive: true, organizationId: true },
  });
  console.log('Revanth matches:', JSON.stringify(revanthUsers, null, 2));

  const superAdmins = await prisma.user.findMany({
    where: { isDeleted: false, isActive: true, role: { in: ['SUPER_ADMIN', 'ADMIN'] } },
    select: { id: true, fullName: true, email: true, role: true, organizationId: true },
    orderBy: { createdAt: 'asc' },
    take: 5,
  });
  console.log('Admins/Super Admins:', JSON.stringify(superAdmins, null, 2));

  // 5. Organizations & baseline counts
  console.log('\n=== 5. ORGS & BASELINE QUEUE COUNTS ===');
  const orgs = await prisma.organization.findMany({ select: { id: true, name: true } });
  console.log('Organizations:', JSON.stringify(orgs, null, 2));
  const counts = {
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    drives: await prisma.collegeDrive.count({ where: { isDeleted: false } }),
    notifications: await prisma.notification.count(),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    fileMetas: await prisma.fileMeta.count(),
    matchScores: await prisma.matchScore.count(),
    parseJobs: await prisma.resumeParseJob.count(),
  };
  console.log('Baseline counts:', JSON.stringify(counts, null, 2));

  // 6. Recent drive example for convention alignment
  const latestDrive = await prisma.collegeDrive.findFirst({
    where: { isDeleted: false },
    orderBy: { createdAt: 'desc' },
  });
  console.log('\n=== 6. LATEST DRIVE IN DB ===');
  console.log(JSON.stringify(latestDrive, null, 2));

  await prisma.$disconnect();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
