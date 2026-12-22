'use strict';
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const br = createRequire(path.join(BACKEND, 'package.json'));
br('dotenv').config({ path: path.join(BACKEND, '.env') });
const { PrismaClient } = br('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const drive = await prisma.collegeDrive.findFirst({ where: { title: 'St. Claret College (Autonomous) — Jalahalli Campus Drive', isDeleted: false } });
  const dcs = await prisma.collegeDriveCandidate.findMany({ where: { driveId: drive.id } });
  const ids = dcs.map(x => x.candidateId);

  console.log('=== LISTING CHECK: ALL 15 CANDIDATES ===');
  const cands = await prisma.candidate.findMany({
    where: { id: { in: ids }, isDeleted: false },
    select: { id: true, fullName: true, phone: true, email: true, area: true, preferredRole: true, status: true, customFields: true },
    orderBy: { fullName: 'asc' },
  });
  console.log(`Found ${cands.length}/15 active St. Claret candidates:`);
  let allPass = cands.length === 15;

  for (const c of cands) {
    const alias = c.customFields?.name_as_in_notes || c.fullName;
    const byFull = await prisma.candidate.count({
      where: {
        isDeleted: false, id: { in: ids },
        OR: [
          { fullName: { contains: c.fullName, mode: 'insensitive' } },
          { customFields: { path: ['name_as_in_notes'], string_contains: c.fullName } },
        ],
      },
    });
    const byAlias = await prisma.candidate.count({
      where: {
        isDeleted: false, id: { in: ids },
        OR: [
          { fullName: { contains: alias, mode: 'insensitive' } },
          { customFields: { path: ['name_as_in_notes'], string_contains: alias } },
        ],
      },
    });
    const byAliasSql = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS cnt FROM candidates WHERE "isDeleted" = false AND id = ANY($1::text[]) AND ("fullName" ILIKE $2 OR email ILIKE $2 OR phone ILIKE $2 OR ("customFields"->>'name_as_in_notes') ILIKE $2)`,
      ids, `%${alias.toLowerCase()}%`
    );
    const ok = byFull >= 1 && byAlias >= 1 && byAliasSql[0].cnt >= 1;
    if (!ok) allPass = false;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${c.fullName.padEnd(18)} | alias="${alias.padEnd(18)}" | phone=${c.phone} | byFull=${byFull} | byAlias=${byAlias} | sqlLower=${byAliasSql[0].cnt}`);
  }

  console.log(`\nOVERALL SEARCH CHECK: ${allPass ? '15/15 PASS' : 'HAS FAILURES'}`);
  await prisma.$disconnect();
  if (!allPass) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
