'use strict';

const express = require('express');
const multer = require('multer');
const prisma = require('../../config/db');
const { auth, requireRoles } = require('../../middleware/auth');
const { asyncHandler, ApiError } = require('../../utils/errors');
const {
  maskPhone,
  previewInterviewImport,
  resolveImportRow,
  commitInterviewImport,
  rollbackInterviewImport,
  generateReportCsv,
} = require('./interviewImportService');

const router = express.Router();

// Admin-only enforced on the server for EVERY import endpoint
router.use(auth);
router.use(requireRoles('SUPER_ADMIN', 'ADMIN'));

// In-memory multer only (never write CSV to Render's ephemeral disk!)
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB max
  fileFilter: (_req, file, cb) => {
    if (!/\.csv$/i.test(file.originalname || '')) {
      return cb(new ApiError(400, 'Only .csv files are accepted'));
    }
    cb(null, true);
  },
});

// GET /api/imports — List recent batches
router.get('/', asyncHandler(async (req, res) => {
  const batches = await prisma.importBatch.findMany({
    where: { organizationId: req.user.organizationId || 'defaultOrg' },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
  res.json({ success: true, data: batches });
}));

// POST /api/imports/interviews/preview — Upload CSV in memory & dry run
router.post('/interviews/preview', uploadMemory.single('file'), asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) {
    throw new ApiError(400, 'CSV file is required (field name: file)');
  }
  const roleJobMap = req.body?.roleJobMap ? JSON.parse(req.body.roleJobMap) : undefined;
  const panelistUserMap = req.body?.panelistUserMap ? JSON.parse(req.body.panelistUserMap) : undefined;

  const result = await previewInterviewImport({
    buffer: req.file.buffer,
    sourceName: req.file.originalname || 'interview_import.csv',
    createdBy: req.user.id,
    organizationId: req.user.organizationId || 'defaultOrg',
    ...(roleJobMap ? { roleJobMap } : {}),
    ...(panelistUserMap ? { panelistUserMap } : {}),
  });

  res.status(201).json({ success: true, data: result });
}));

// GET /api/imports/:batchId — Batch summary + row details (masked phones)
router.get('/:batchId', asyncHandler(async (req, res) => {
  const batch = await prisma.importBatch.findUnique({
    where: { id: req.params.batchId },
    include: { rows: { orderBy: { createdAt: 'asc' } } },
  });
  if (!batch) throw new ApiError(404, 'Import batch not found');

  const safeRows = batch.rows.map(r => ({
    ...r,
    raw: {
      ...(r.raw || {}),
      phone_e164: maskPhone(r.raw?.phone_e164),
    },
  }));

  res.json({ success: true, data: { ...batch, rows: safeRows } });
}));

// PATCH /api/imports/:batchId/rows/:rowId — Resolve conflict (LINK | CREATE | SKIP)
router.patch('/:batchId/rows/:rowId', asyncHandler(async (req, res) => {
  const { resolution, candidateId, reason } = req.body || {};
  const updated = await resolveImportRow(req.params.batchId, req.params.rowId, {
    resolution,
    candidateId,
    reason,
  });
  res.json({ success: true, data: updated });
}));

// POST /api/imports/:batchId/commit — Commit approved batch silently in one transaction
router.post('/:batchId/commit', asyncHandler(async (req, res) => {
  const result = await commitInterviewImport(req.params.batchId, {
    committedBy: req.user.id,
  });
  res.json({ success: true, data: result });
}));

// POST /api/imports/:batchId/rollback — Undo a committed batch
router.post('/:batchId/rollback', asyncHandler(async (req, res) => {
  const result = await rollbackInterviewImport(req.params.batchId, {
    rolledBackBy: req.user.id,
  });
  res.json({ success: true, data: result });
}));

// GET /api/imports/:batchId/report.csv — Download formula-safe CSV report
router.get('/:batchId/report.csv', asyncHandler(async (req, res) => {
  const csv = await generateReportCsv(req.params.batchId);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="import-report-${req.params.batchId}.csv"`);
  res.send(csv);
}));

module.exports = router;
