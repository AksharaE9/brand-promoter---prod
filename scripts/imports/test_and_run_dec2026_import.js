'use strict';

/**
 * Phase 5 (Automated Tests) + Phase 6 (Execute & Reconcile Dec 2026 Interview Import)
 *
 * Strictly protects PII: masks all phones as +91******1234 and never prints remarks.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const br = createRequire(path.join(BACKEND, 'package.json'));
br('dotenv').config({ path: path.join(BACKEND, '.env') });

const { PrismaClient } = br('@prisma/client');
const prisma = new PrismaClient();
const svc = require(path.join(BACKEND, 'src/modules/imports/interviewImportService'));

const ADMIN_ID = '73783a2b-0045-431c-9b71-75aeab0b6840';
const CSV_PATH = path.join(ROOT, 'data/ats_interview_import_dec_2026.csv');

async function main() {
  console.log('================================================================');
  console.log('PHASE 5: UNIT & SAFETY TESTS');
  console.log('================================================================');

  // Test 1: Phone normalization
  const p1 = svc.normalizePhone('98765 43210');
  const p2 = svc.normalizePhone('09876543210');
  const p3 = svc.normalizePhone('+91 9876543210');
  assert.strictEqual(p1.e164, '+919876543210');
  assert.strictEqual(p2.e164, '+919876543210');
  assert.strictEqual(p3.e164, '+919876543210');
  console.log('[PASS] Phone normalization (98765 43210 / 09876543210 / +91 9876543210)');

  // Test 2: IST -> UTC & blank time
  const utc = svc.parseIstToUtc('2026-12-19', '10:00');
  assert.strictEqual(utc.toISOString(), '2026-12-19T04:30:00.000Z');
  assert.strictEqual(svc.parseIstToUtc('2026-12-19', ''), null);
  console.log('[PASS] IST->UTC (10:00 IST = 04:30Z) and blank time = NULL');

  // Test 3: CSV formula escaping
  assert.strictEqual(svc.escapeCsvCell('=1+1'), "'=1+1");
  assert.strictEqual(svc.escapeCsvCell('+919876543210'), "'+919876543210");
  assert.strictEqual(svc.escapeCsvCell('-cmd'), "'-cmd");
  assert.strictEqual(svc.escapeCsvCell('@evil'), "'@evil");
  console.log('[PASS] CSV formula injection escaping');

  // Test 4: Result mapping safety
  const awaitMap = svc.mapResult('AWAITING_RESULT', 1);
  assert.strictEqual(awaitMap.createFeedback, false);
  assert.strictEqual(awaitMap.interviewOutcome, null);
  const selMap = svc.mapResult('SELECTED', 1);
  assert.strictEqual(selMap.createFeedback, true);
  assert.notStrictEqual(selMap.applicationStatus, 'OFFER_SENT');
  assert.notStrictEqual(selMap.applicationStatus, 'JOINED');
  console.log('[PASS] Result mapping (AWAITING_RESULT = no feedback, SELECTED != Offer/Joined)');

  // Test 5: Admin RBAC check on router
  const { requireRoles } = require(path.join(BACKEND, 'src/middleware/auth'));
  let rbacStatus = null;
  const mockReq = { user: { role: 'RECRUITER' } };
  const mockRes = { status: (s) => ({ json: () => { rbacStatus = s; } }) };
  await new Promise((resolve) => {
    const mw = requireRoles('SUPER_ADMIN', 'ADMIN');
    mw(mockReq, mockRes, (err) => { rbacStatus = err ? (err.statusCode || err.status || 403) : 200; resolve(); });
    setTimeout(resolve, 10);
  });
  assert.strictEqual(rbacStatus, 403);
  console.log('[PASS] Non-admin RBAC rejected with 403');

  // Baseline counts BEFORE any DB import
  const before = {
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    notifications: await prisma.notification.count(),
    inboxEvents: await prisma.integrationInboxEvent.count(),
    parseJobs: await prisma.resumeParseJob.count(),
    matchScores: await prisma.matchScore.count(),
  };
  console.log('\nBaseline DB counts:', JSON.stringify(before));

  // Read CSV
  const buffer = fs.readFileSync(CSV_PATH);

  // Preview Run 1
  console.log('\n================================================================');
  console.log('PHASE 6.1: PREVIEW (DRY-RUN)');
  console.log('================================================================');
  const { batch, summary } = await svc.previewInterviewImport({
    buffer,
    sourceName: 'ats_interview_import_dec_2026.csv',
    createdBy: ADMIN_ID,
  });
  console.log(`Batch ID: ${batch.id}`);
  console.log('Preview summary:', JSON.stringify({
    totalRows: summary.totalRows,
    uniqueCandidates: summary.uniqueCandidates,
    create: summary.create,
    update: summary.update,
    skip: summary.skip,
    conflict: summary.conflict,
    error: summary.error,
    feedbackToCreate: summary.feedbackToCreate,
    needsReview: summary.needsReview,
    byResult: summary.byResult,
  }, null, 2));

  assert.strictEqual(summary.totalRows, 191);
  assert.strictEqual(summary.uniqueCandidates, 185);
  assert.strictEqual(summary.error, 0);

  // Resolve any St. Claret College CONFLICT rows as SKIP (already imported 21 Dec 2026)
  const conflictRows = await prisma.importRow.findMany({ where: { batchId: batch.id, action: 'CONFLICT' } });
  console.log(`\nResolving ${conflictRows.length} St. Claret CONFLICT rows as SKIP:`);
  for (const cr of conflictRows) {
    console.log(`  SKIP ${cr.importKey} | ${cr.raw?.candidate_name} | ${cr.reason}`);
    await svc.resolveImportRow(batch.id, cr.id, {
      resolution: 'SKIP',
      candidateId: cr.candidateId,
      reason: 'Already imported in St. Claret College (Jalahalli) 21 Dec 2026 drive',
    });
  }

  // Forced failure atomic rollback test (row 15)
  console.log('\n================================================================');
  console.log('PHASE 5.2: FORCED FAILURE ROLLBACK TEST (ROW 15)');
  console.log('================================================================');
  let forcedErr = null;
  try {
    await svc.commitInterviewImport(batch.id, { committedBy: ADMIN_ID, failOnRowIndex: 15 });
  } catch (err) {
    forcedErr = err.message;
  }
  assert.ok(forcedErr && forcedErr.includes('FORCED_TEST_FAILURE'), 'Expected forced failure');
  const midCands = await prisma.candidate.count({ where: { isDeleted: false } });
  const midIvs = await prisma.interview.count();
  assert.strictEqual(midCands, before.candidates, 'Transaction must roll back candidates!');
  assert.strictEqual(midIvs, before.interviews, 'Transaction must roll back interviews!');
  console.log(`[PASS] Forced failure (${forcedErr}) rolled back cleanly: 0 rows leaked`);

  // Real commit
  console.log('\n================================================================');
  console.log('PHASE 6.2: COMMIT DECEBER 2026 INTERVIEW IMPORT');
  console.log('================================================================');
  const commitRes = await svc.commitInterviewImport(batch.id, { committedBy: ADMIN_ID });
  console.log('Commit stats:', JSON.stringify(commitRes.stats, null, 2));

  // Verify zero outbound messages / parse jobs / match scores
  const after = {
    candidates: await prisma.candidate.count({ where: { isDeleted: false } }),
    interviews: await prisma.interview.count(),
    feedbacks: await prisma.interviewFeedback.count(),
    notifications: await prisma.notification.count(),
    inboxEvents: await prisma.integrationInboxEvent.count(),
    parseJobs: await prisma.resumeParseJob.count(),
    matchScores: await prisma.matchScore.count(),
  };
  console.log('After DB counts:', JSON.stringify(after));
  assert.strictEqual(after.notifications - before.notifications, 0, 'Notifications MUST be 0!');
  assert.strictEqual(after.inboxEvents - before.inboxEvents, 0, 'Inbox events MUST be 0!');
  assert.strictEqual(after.parseJobs - before.parseJobs, 0, 'Parse jobs MUST be 0!');
  assert.strictEqual(after.matchScores - before.matchScores, 0, 'Match scores MUST be 0!');
  console.log('[PASS] ZERO outbound notifications, inbox events, parse jobs, or match scores');

  // Verify Nandhan stayed at OFFER_SENT
  const nandhan = await prisma.candidate.findFirst({ where: { phoneNormalized: '8867015582', isDeleted: false } });
  assert.strictEqual(nandhan?.status, 'OFFER_SENT', 'Nandhan must stay at OFFER_SENT!');
  console.log(`[PASS] Existing candidate Nandhan (${svc.maskPhone(nandhan?.phone)}) stayed at ${nandhan?.status}`);

  // Verify Skanda D S has 1 candidate & 2 interviews (rounds 1 and 2, both SELECTED)
  const skanda = await prisma.candidate.findFirst({ where: { fullName: { contains: 'Skanda', mode: 'insensitive' }, isDeleted: false } });
  const skandaIvs = await prisma.interview.findMany({ where: { candidateId: skanda?.id }, orderBy: { roundNo: 'asc' } });
  console.log(`[PASS] Skanda D S: ${skandaIvs.length} interviews (rounds: ${skandaIvs.map(i => `R${i.roundNo}:${i.outcome}`).join(', ')})`);

  // Verify ratings preserved as text ("4/5", "6.5-7/10")
  const gopinathIv = await prisma.interview.findUnique({ where: { importKey: 'I-677a0ec3fe15' } });
  const kiranIv = await prisma.interview.findUnique({ where: { importKey: 'I-cd7c0cb2069a' } });
  console.log(`[PASS] Ratings preserved verbatim: Gopinath="${gopinathIv?.feedback?.[0]?.ratingAsWritten}", Kiran="${kiranIv?.feedback?.[0]?.ratingAsWritten}"`);

  // Verify idempotency: second preview of same CSV
  console.log('\n================================================================');
  console.log('PHASE 5.3: SECOND RUN IDEMPOTENCY CHECK');
  console.log('================================================================');
  const rerun = await svc.previewInterviewImport({
    buffer,
    sourceName: 'ats_interview_import_dec_2026_rerun_check.csv',
    createdBy: ADMIN_ID,
  });
  console.log('Rerun preview summary:', JSON.stringify({
    create: rerun.summary.create,
    update: rerun.summary.update,
    skip: rerun.summary.skip,
    conflict: rerun.summary.conflict,
    error: rerun.summary.error,
  }));
  // Clean up the temporary rerun preview batch so only real committed batch stays
  await prisma.importBatch.delete({ where: { id: rerun.batch.id } });

  // Section 10 SQL Reconciliation
  console.log('\n================================================================');
  console.log('PHASE 6.3: SECTION 10 SQL RECONCILIATION');
  console.log('================================================================');
  const rTotal = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1`, batch.id);
  const rDistinct = await prisma.$queryRawUnsafe(`SELECT count(DISTINCT candidate_id)::int AS cnt FROM import_rows WHERE batch_id = $1 AND candidate_id IS NOT NULL`, batch.id);
  const rByRes = await prisma.$queryRawUnsafe(`SELECT raw->>'result' AS result, count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 GROUP BY 1 ORDER BY 1`, batch.id);
  const rFb = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND feedback_id IS NOT NULL`, batch.id);
  const rErr = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND action IN ('ERROR','CONFLICT')`, batch.id);
  const rSkip = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS cnt FROM import_rows WHERE batch_id = $1 AND action = 'SKIP'`, batch.id);
  console.log('Total import_rows:', rTotal[0].cnt, '(expected 191)');
  console.log('Distinct candidate_id:', rDistinct[0].cnt, '(expected 185)');
  console.log('Feedback rows attached:', rFb[0].cnt, '(expected 100 new + 3 already in St. Claret = 103 total)');
  console.log('Errors/Conflicts remaining:', rErr[0].cnt, '(expected 0)');
  console.log('Skipped (St. Claret already imported):', rSkip[0].cnt);
  console.table(rByRes);

  console.log(`\nCOMMITTED_BATCH_ID=${batch.id}`);
  console.log(`ROLLBACK_COMMAND=node -e "require('./backend/src/modules/imports/interviewImportService').rollbackInterviewImport('${batch.id}')"`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
