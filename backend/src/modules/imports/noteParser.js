'use strict';

/**
 * Plain-code WhatsApp Interview Note Parser (ZERO AI calls, ZERO cost).
 * Supports single or multiple pasted notes, loose label matching,
 * WhatsApp prefix stripping, cut-off warnings, and privacy redaction.
 */

const RESTRICTED_ROLES_ALLOWED = new Set(['SUPER_ADMIN', 'ADMIN', 'HR']);

/**
 * Removes family_background, native_place, and raw_note from interviewForm
 * for any user whose role is NOT Admin/HR.
 */
function stripRestrictedFormFields(interviewForm, role) {
  if (!interviewForm || typeof interviewForm !== 'object') return interviewForm;
  if (RESTRICTED_ROLES_ALLOWED.has(String(role || '').toUpperCase())) return interviewForm;
  const copy = { ...interviewForm };
  delete copy.family_background;
  delete copy.native_place;
  delete copy.raw_note;
  return copy;
}

const LABEL_PATTERNS = [
  ['name', /^(?:candidate\s+name|name)(?:\s*[:\-?]|\s{2,})(.*)$/i],
  ['college', /^(?:college|collage)\s*[:\-?]*\s*(.*)$/i],
  ['round', /^(?:round\s+number|round\s+no|round)\s*[:\-?]*\s*(.*)$/i],
  ['panelists', /^(?:panel+ist'?s?\s*names?|panelists?)\s*[:\-?]*\s*(.*)$/i],
  ['mode', /^mode(?:\s*\([^)]*\))?\s*[:\-?]*\s*(.*)$/i],
  ['role', /^role\s*[:\-?]*\s*(.*)$/i],
  ['year', /^year\s*[:\-?]*\s*(.*)$/i],
  ['course', /^course\s*[:\-?]*\s*(.*)$/i],
  ['internship_duration', /^(?:duration\s+of\s+internship|duration)\s*[:\-?]*\s*(.*)$/i],
  ['family_background', /^(?:parents\s+or\s+family|family\s+details|family|details)\s*[:\-?]*\s*(.*)$/i],
  ['native_place', /^(?:from\s+which\s+place|native\s+place|from)\s*[:\-?]*\s*(.*)$/i],
  ['languages', /^(?:speaking\s+languages?\s+known|languages?\s+known)\s*[:\-?]*\s*(.*)$/i],
  ['prior_experience', /^(?:prior\s+experience\??\s*(?:and\s+about\s+it|\/\s*about\s+it)?)\s*[:\-?]*\s*(.*)$/i],
  ['projects', /^projects?(?:\(s\))?\s*[:\-?]*\s*(.*)$/i],
  ['current_location', /^(?:location)\s*[:\-?]*\s*(.*)$/i],
  ['area', /^(?:area|currently\s+staying)\s*[:\-?]*\s*(.*)$/i],
  ['two_wheeler', /^two\s+wheeler\??\s*[:\-?]*\s*(.*)$/i],
  ['driving_license', /^licen[sc]e\??\s*[:\-?]*\s*(.*)$/i],
  ['client_visits_ok', /^comfortable\s+(?:doing|with)\s+client\s+visits.*?(?:\?|:|-)\s*(.*)$/i],
  ['pitch_quality', /^pitch\s+quality(?:\([^)]*\))?\s*[:\-?]*\s*(.*)$/i],
  ['recommended_business', /^recommended\s+(?:for\s+which\s+business(?:\s+according\s+to\s+you)?|business)\s*\??\s*[:\-?]*\s*(.*)$/i],
  ['startup_workload_ok', /^comfortable\s+working\s+in\s+(?:a\s+)?startup.*?(?:\?|:|-)\s*(.*)$/i],
  ['wants_ppo', /^looking\s+for\s+ppo\??\s*[:\-?]*\s*(.*)$/i],
  ['rating', /^(?:overall\s+rating|rating)\s*[:\-?]*\s*(.*)$/i],
  ['doj', /^doj\s*[:\-?]*\s*(.*)$/i],
  ['selection_status', /^selection\s+status\s*[:\-?]*\s*(.*)$/i],
  ['remarks', /^comments?(?:\s+and\s+(?:why\s+did\s+you\s+select\s+or\s+reject\s+the\s+candidate|reason\s+for\s*\/?(?:selection|rejection)(?:\/reject)?)|\s*\(reason\s+for\s+selection(?:\/reject)?\)?)?\s*[:\-?]*\s*(.*)$/i],
  ['other_remarks', /^any\s+other\s+remarks\s*[:\-?]*\s*(.*)$/i],
  ['recording', /^recordings?\s*[:\-?]*\s*(.*)$/i],
  ['timings', /^timings\s*[:\-?]*\s*(?:9\s*[: ]\s*30\s+to\s+7\s*[-–]?\s*comfortable\??\s*[:\-]?\s*)?(.*)$/i],
];

function cleanVal(v) {
  if (v === undefined || v === null) return null;
  let s = String(v).trim();
  // Remove leading/trailing template braces or lone punctuation
  s = s.replace(/^[}\s]+/, '').replace(/[{}\s]+$/, '').trim();
  if (!s || s === '--' || s === '/10' || s.toUpperCase() === 'NA' || s.toUpperCase() === 'N/A') return null;
  return s;
}

function normalizeMode(raw) {
  const s = String(raw || '').toLowerCase();
  if (!s) return null;
  // Ignore bare "(offline/online)" template label
  const stripped = s.replace(/\(\s*offline\s*\/\s*online\s*\)/g, '').replace(/[\-–:]/g, ' ').trim();
  if (!stripped) return null;
  if (/\bonline\b/.test(stripped) && !/\boffline\b/.test(stripped)) return 'ONLINE';
  if (/\boffline\b/.test(stripped) && !/\bonline\b/.test(stripped)) return 'OFFLINE';
  return null;
}

function normalizeSelectionStatus(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null; // NEVER default to Selected or Rejected!
  if (/^(yes|selected|select|pass)/.test(s)) return 'SELECTED';
  if (/hold/.test(s)) return 'ON_HOLD';
  if (/reject/.test(s)) return 'REJECTED';
  return null;
}

function parseRating(raw) {
  const s = cleanVal(raw);
  if (!s) return { rating_as_written: null, rating_value: null, rating_out_of: null, rating_normalised_10: null, rating_scale_assumed: false };
  const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+)$/);
  if (frac) {
    const val = parseFloat(frac[1]);
    const outOf = parseFloat(frac[2]);
    return {
      rating_as_written: s,
      rating_value: val,
      rating_out_of: outOf,
      rating_normalised_10: outOf > 0 ? Math.round((val / outOf) * 100) / 10 : null,
      rating_scale_assumed: false,
    };
  }
  const num = s.match(/^(\d+(?:\.\d+)?)$/);
  if (num) {
    const val = parseFloat(num[1]);
    return {
      rating_as_written: s,
      rating_value: val,
      rating_out_of: 10,
      rating_normalised_10: val,
      rating_scale_assumed: true,
    };
  }
  // Range like "6.5-7/10": keep verbatim text, numeric empty
  return { rating_as_written: s, rating_value: null, rating_out_of: null, rating_normalised_10: null, rating_scale_assumed: false };
}

function stripWhatsAppExtras(text) {
  let notePosted = null;
  const cleanedLines = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine;
    // Strip WhatsApp timestamp/sender prefix: "23/12/26, 12:19 - +91 ...: "
    const waMatch = line.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?:\s*[AP]M)?)\s*[-–]\s*[^:]+:\s*(.*)$/i);
    if (waMatch) {
      if (!notePosted) notePosted = `WhatsApp ${waMatch[1].trim()}`;
      line = waMatch[2];
    }
    line = line
      .replace(/<This message was edited>/gi, '')
      .replace(/<Media omitted>/gi, '')
      .trimEnd();
    cleanedLines.push(line);
  }
  return { text: cleanedLines.join('\n'), notePosted };
}

function splitNotes(rawPaste) {
  const lines = String(rawPaste || '').split(/\r?\n/);
  const chunks = [];
  let current = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const isNewNameStart = /^(?:candidate\s+name|name)(?:\s*[:\-]|\s{2,})/i.test(line);
    const isCollegeBeforeName = /^college\s*[:\-]/i.test(line) &&
      lines.slice(i + 1, i + 3).some(l => /^(?:candidate\s+name|name)(?:\s*[:\-]|\s{2,})/i.test(l.trim()));

    const hasExistingContent = current.some(l => /^(?:candidate\s+name|name)(?:\s*[:\-]|\s{2,})/i.test(l.trim()));
    if (hasExistingContent && (isNewNameStart || isCollegeBeforeName)) {
      if (isCollegeBeforeName && current.length && !current[current.length - 1].trim()) {
        // start fresh cleanly
      }
      if (!(isNewNameStart && current.slice(-2).some(l => /^college\s*[:\-]/i.test(l.trim())))) {
        chunks.push(current.join('\n').trim());
        current = [];
      }
    }
    current.push(lines[i]);
  }
  if (current.join('\n').trim()) chunks.push(current.join('\n').trim());
  return chunks.filter(Boolean);
}

function parseSingleNote(noteText) {
  const { text: stripped, notePosted } = stripWhatsAppExtras(noteText);
  const lines = stripped.split(/\r?\n/);
  const fields = {};
  const extraNotes = [];
  let lastKey = null;
  let seenTimings = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // Ignore template boilerplate lines
    if (/^\s*\{?\s*if\s+bde\/marketing/i.test(line)) continue;
    if (/^\(\s*add\s+resume\s+picture/i.test(line)) continue;
    if (/^interview\s+notes\s+format\s*->/i.test(line)) continue;
    if (/^}$/.test(line)) continue;

    // Handle inline college + details split (e.g. "Collage: bms details: father(...)")
    let matched = false;
    for (const [key, regex] of LABEL_PATTERNS) {
      const m = line.match(regex);
      if (m) {
        let val = m[1] || '';
        if (key === 'timings') {
          seenTimings = true;
          // Extract only the answer after "9: 30 to 7 - comfortable?"
          val = val.replace(/^9\s*[: ]\s*30\s+to\s+7\s*[-–]?\s*comfortable\??\s*[:\-]?\s*/i, '');
        }
        fields[key] = fields[key] ? `${fields[key]}\n${val.trim()}` : val.trim();
        lastKey = key;
        matched = true;
        break;
      }
    }

    if (!matched) {
      if (seenTimings) {
        extraNotes.push(line);
      } else if (lastKey && ['prior_experience', 'projects', 'family_background', 'remarks', 'other_remarks'].includes(lastKey)) {
        fields[lastKey] = `${fields[lastKey]}\n${line}`.trim();
      } else if (/^[A-Za-z][^:]{1,40}:/.test(line)) {
        // Unknown label — never drop it!
        extraNotes.push(line);
      }
    }
  }

  const rating = parseRating(fields.rating);
  const mode = normalizeMode(fields.mode);
  const result = normalizeSelectionStatus(fields.selection_status);
  const recRaw = cleanVal(fields.recording);
  const recordingUrl = recRaw && /^https?:\/\//i.test(recRaw) ? recRaw : null;
  const recordingStatus = recordingUrl
    ? 'Link'
    : recRaw && /whatsapp|uploaded/i.test(recRaw)
      ? 'Uploaded in WhatsApp'
      : recRaw;

  const warnings = [];
  if (noteText.trim().endsWith('…') || (!fields.rating && !fields.selection_status)) {
    warnings.push('This note looks incomplete. In WhatsApp, tap Read more and copy it again.');
  }
  if (!result) {
    warnings.push('Result not written. Please choose.');
  }

  const roundMatch = String(fields.round || '').match(/(\d+)/);
  const roundNo = roundMatch ? parseInt(roundMatch[1], 10) : 1;

  return {
    candidate_name: cleanVal(fields.name),
    college: cleanVal(fields.college),
    round: roundNo,
    round_assumed: !roundMatch,
    panelists: cleanVal(fields.panelists),
    mode,
    role: cleanVal(fields.role),
    year: cleanVal(fields.year),
    course: cleanVal(fields.course),
    internship_duration: cleanVal(fields.internship_duration),
    family_background: cleanVal(fields.family_background),
    native_place: cleanVal(fields.native_place),
    languages: cleanVal(fields.languages),
    prior_experience: cleanVal(fields.prior_experience),
    projects: cleanVal(fields.projects),
    current_location: cleanVal(fields.current_location),
    area: cleanVal(fields.area),
    two_wheeler: cleanVal(fields.two_wheeler),
    driving_license: cleanVal(fields.driving_license),
    client_visits_ok: cleanVal(fields.client_visits_ok),
    pitch_quality: cleanVal(fields.pitch_quality),
    recommended_business: cleanVal(fields.recommended_business),
    startup_workload_ok: cleanVal(fields.startup_workload_ok),
    wants_ppo: cleanVal(fields.wants_ppo),
    timings: cleanVal(fields.timings),
    joining_as_written: cleanVal(fields.doj),
    result,
    remarks: cleanVal(fields.remarks),
    other_remarks: cleanVal(fields.other_remarks),
    recording_url: recordingUrl,
    recording_status: recordingStatus,
    extra_notes: extraNotes.length ? extraNotes.join('\n') : null,
    note_posted: notePosted,
    raw_note: noteText.trim(),
    ...rating,
    warnings,
    needs_review: !result || warnings.length > 0,
  };
}

function parseInterviewNotes(rawPaste) {
  const chunks = splitNotes(rawPaste);
  return chunks.map(parseSingleNote);
}

module.exports = {
  parseInterviewNotes,
  parseSingleNote,
  stripRestrictedFormFields,
  normalizeMode,
  normalizeSelectionStatus,
  parseRating,
};
