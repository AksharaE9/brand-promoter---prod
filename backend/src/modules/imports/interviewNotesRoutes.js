'use strict';

const express = require('express');
const crypto = require('crypto');
const prisma = require('../../config/db');
const { auth, requireRoles } = require('../../middleware/auth');
const { asyncHandler, ApiError } = require('../../utils/errors');
const { parseInterviewNotes, stripRestrictedFormFields } = require('./noteParser');
const { normalizePhone, DEFAULT_ROLE_JOB_MAP } = require('./interviewImportService');

const router = express.Router();
router.use(auth);
router.use(requireRoles('SUPER_ADMIN', 'ADMIN'));

// POST /api/interview-notes/parse — Parse one or many pasted WhatsApp notes (saves nothing!)
router.post('/parse', asyncHandler(async (req, res) => {
  const rawText = req.body?.text;
  if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
    throw new ApiError(400, 'Please paste at least one interview note (field: text)');
  }
  const parsed = parseInterviewNotes(rawText);
  const safeNotes = parsed.map(n => stripRestrictedFormFields(n, req.user.role));
  res.json({ success: true, count: safeNotes.length, data: safeNotes });
}));

// POST /api/interview-notes — Save one checked interview note silently (0 outbound messages!)
router.post('/', asyncHandler(async (req, res) => {
  const note = req.body?.note || req.body;
  if (!note || !note.candidate_name) {
    throw new ApiError(400, 'candidate_name is required');
  }

  const { e164, last10 } = normalizePhone(note.phone_e164 || note.phone || '');
  const roundNo = Number(note.round) || 1;
  const roundCode = roundNo === 2 ? 'ROUND_2' : roundNo >= 3 ? 'FINAL_ROUND' : 'ROUND_1';
  const resultCode = note.result ? String(note.result).toUpperCase() : null;
  const importKey = note.import_key || `N-${crypto.randomBytes(6).toString('hex')}`;

  const saved = await prisma.$transaction(async (tx) => {
    let candidate = null;
    if (note.candidateId) {
      candidate = await tx.candidate.findUnique({ where: { id: note.candidateId } });
    } else if (last10) {
      candidate = await tx.candidate.findFirst({ where: { phoneNormalized: last10, isDeleted: false } });
    }

    if (!candidate) {
      candidate = await tx.candidate.create({
        data: {
          fullName: String(note.candidate_name).trim(),
          email: 'N/A',
          phone: e164,
          phoneNormalized: last10,
          college: note.college || null,
          course: note.course || null,
          location: note.current_location || null,
          area: note.area || null,
          preferredRole: note.role || null,
          jobTitle: note.role || null,
          source: 'Paste Interview Note',
          status: resultCode === 'REJECTED' ? 'REJECTED' : resultCode === 'ON_HOLD' ? 'ON_HOLD' : 'INTERVIEWING',
          currentStage: resultCode === 'SELECTED' ? `Cleared round ${roundNo}` : resultCode || `ROUND_${roundNo}`,
          organizationId: req.user.organizationId || 'defaultOrg',
          createdById: req.user.id,
        },
      });
    }

    const mappedJobId = note.role && DEFAULT_ROLE_JOB_MAP[note.role] ? DEFAULT_ROLE_JOB_MAP[note.role] : null;
    let application = null;
    if (mappedJobId) {
      application = await tx.application.upsert({
        where: { candidateId_jobId: { candidateId: candidate.id, jobId: mappedJobId } },
        create: {
          candidateId: candidate.id,
          jobId: mappedJobId,
          status: resultCode === 'REJECTED' ? 'REJECTED' : resultCode === 'ON_HOLD' ? 'ON_HOLD' : 'IN_PIPELINE',
          organizationId: req.user.organizationId || 'defaultOrg',
        },
        update: {},
      });
    }

    const fbPayload = {
      import_key: importKey,
      name: candidate.fullName,
      number: e164,
      roundNumber: `Round ${roundNo}`,
      panelists: note.panelists || 'Not provided',
      role: note.role || 'Not provided',
      college: note.college || null,
      overallRating: note.rating_normalised_10 ?? null,
      ratingAsWritten: note.rating_as_written || null,
      timings: note.timings || 'Not recorded',
      selectionStatus: resultCode || 'DECISION_NOT_RECORDED',
      comments: note.remarks || null,
    };

    const interview = await tx.interview.create({
      data: {
        importKey,
        applicationId: application?.id || null,
        candidateId: candidate.id,
        candidateName: candidate.fullName,
        jobId: mappedJobId,
        jobTitle: note.role || null,
        roundNo,
        round: roundCode,
        mode: note.mode === 'ONLINE' ? 'ONLINE' : 'IN_PERSON',
        status: 'COMPLETED',
        outcome: resultCode,
        result: resultCode,
        interviewerIds: [],
        interviewerNames: note.panelists || null,
        notes: note.remarks || null,
        feedback: [fbPayload],
        interviewForm: note,
        organizationId: req.user.organizationId || 'defaultOrg',
        createdById: req.user.id,
      },
    });

    const feedback = await tx.interviewFeedback.upsert({
      where: { candidateId_round: { candidateId: candidate.id, round: roundCode } },
      create: {
        candidateId: candidate.id,
        round: roundCode,
        submittedById: req.user.id,
        templateVersion: 2,
        feedbackData: fbPayload,
        selectionStatus: resultCode || 'DECISION_NOT_RECORDED',
        overallRating: note.rating_normalised_10 ?? null,
      },
      update: {},
    });

    return { candidateId: candidate.id, interviewId: interview.id, feedbackId: feedback.id };
  });

  res.status(201).json({ success: true, data: saved });
}));

module.exports = router;
