'use strict';
const path = require('path');
const { createRequire } = require('module');
const br = createRequire(path.resolve(__dirname, '../../backend/package.json'));
br('dotenv').config({ path: path.resolve(__dirname, '../../backend/.env') });
const { PrismaClient } = br('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const batchId = 'cmy039rct0000a72ohts4tjqc';
  // Clean up old failed/empty dry-run batch if present
  await prisma.importBatch.deleteMany({ where: { id: 'cmy036emn0000a7pwi8f6utiu', status: 'DRY_RUN' } });

  const rTotal = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1`, batchId);
  const rDistinct = await prisma.$queryRawUnsafe(`SELECT count(DISTINCT candidate_id)::int AS cnt FROM import_rows WHERE batch_id = $1 AND candidate_id IS NOT NULL`, batchId);
  const rByRes = await prisma.$queryRawUnsafe(`SELECT raw->>'result' AS result, count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 GROUP BY 1 ORDER BY 1`, batchId);
  const rFb = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND feedback_id IS NOT NULL`, batchId);
  const rErr = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND action IN ('ERROR','CONFLICT')`, batchId);
  const rSkip = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND action = 'SKIP'`, batchId);
  const rNr = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND raw->>'needs_review' = 'Yes'`, batchId);
  const rNoTime = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM interviews WHERE import_key IS NOT NULL AND "scheduledStart" IS NULL`, );

  console.log('=== SECTION 10 SQL RECONCILIATION (BATCH:', batchId, ') ===');
  console.log('Total import_rows              :', rTotal[0].cnt, '(expected: 191)');
  console.log('Distinct candidate_id (incl 4) :', rDistinct[0].cnt, '(expected: 185)');
  console.log('Feedback rows attached         :', rFb[0].cnt, '(expected: 99 committed + 4 St. Claret already in DB = 103)');
  console.log('Errors / Conflicts remaining   :', rErr[0].cnt, '(expected: 0)');
  console.log('Skipped (St. Claret overlaps)  :', rSkip[0].cnt, '(expected: 4)');
  console.log('Needs review rows              :', rNr[0].cnt, '(expected: 17)');
  console.log('Blank time stored as NULL      :', rNoTime[0].cnt);
  console.table(rByRes);

  await prisma.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
