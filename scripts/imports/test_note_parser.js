'use strict';
const assert = require('assert');
const { parseInterviewNotes, stripRestrictedFormFields } = require('../../backend/src/modules/imports/noteParser');

const SRUSHTI_NOTE = `23/12/26, 11:57 - +91 9000000001: College: RVITM
Candidate Name- Test Candidate A
Round number: 1
Panelists name: Revanth
Mode: Online
Role: Web Development & Operations Intern
Year: Next year pass out from college
Course: MCA
Duration of internship: 3 months
Parents or family: Father- Hotel Business, Mother-Homemaker.
From which place: Mangalore
Speaking Languages known: English, Kannada, Tulu, Hindi
Prior experience? And about it : Internship- Software ( Lost & found project )
Location: Bangalore
Area: JP Nagar
{ If bde/marketing, ask these questions ->
Two wheeler?
License?
Comfortable doing client visits and getting b2b b2c orders right?
Pitch quality: } /10
Recommended for which business according to you? Tech
Comfortable working in a startup with a lot of work?: Yes
Looking for PPO?: Yes
Rating : 5/10
DOJ: 4th January 2027
Selection status : Rejected
Comments and why did you select or reject the candidate : Candidate was a bit nervous when answering questions.
Recording: https://meeting.zoho.in/meeting/videoprv?recordingId=abc
Timings: 9: 30 to 7 - comfortable? NA`;

const HANNAH_NOTE = `College: SJCC
Candidate Name- Test Candidate B
Round number: 1
Panelists name: Revanth
Mode: Offline
Role: Business Development Intern
Year: 2025-2028
Course: 2nd Year Bcom
Duration of internship: 3 months
Parents or family: Father- , Mother-Manager ( Fortis hospital ).
From which place: Bangalore
Speaking Languages known: English, Hindi, Tamil & Kannada
Prior experience? And about it : 2 interships
Location: Bangalore
Area: Coles Park
{ If bde/marketing, ask these questions ->
Two wheeler? No
License? No
Comfortable doing client visits and getting b2b b2c orders right? Yes
Pitch quality: } /10
Recommended for which business according to you? Digital Footprint
Comfortable working in a startup with a lot of work?: Yes
Looking for PPO?: No
Rating : 6.5/10
DOJ: 28th December 2026
Selection status :
Comments and why did you select or reject the candidate : Candidate has good communication, confident as well.
Recording: Uploaded
Timings: 9: 30 to 7 - comfortable? No can do 12pm till 7pm.`;

// 1. Multi-note paste gives 2 forms
const parsed = parseInterviewNotes(`${SRUSHTI_NOTE}\n\n${HANNAH_NOTE}`);
assert.strictEqual(parsed.length, 2, `Expected 2 notes, got ${parsed.length}`);

// 2. Worked example A (Srushti pattern)
const a = parsed[0];
assert.strictEqual(a.college, 'RVITM');
assert.strictEqual(a.mode, 'ONLINE');
assert.strictEqual(a.course, 'MCA');
assert.strictEqual(a.recommended_business, 'Tech');
assert.strictEqual(a.rating_as_written, '5/10');
assert.strictEqual(a.result, 'REJECTED');
assert.strictEqual(a.recording_status, 'Link');
assert.strictEqual(a.timings, null); // NA -> null
assert.ok(a.note_posted && a.note_posted.includes('23/12/26'));
console.log('[PASS] Worked example A (multi-note, WhatsApp prefix stripped, NA->null)');

// 3. Worked example B (Hannah pattern — empty status stays NULL!)
const b = parsed[1];
assert.strictEqual(b.college, 'SJCC');
assert.strictEqual(b.mode, 'OFFLINE');
assert.strictEqual(b.two_wheeler, 'No');
assert.strictEqual(b.driving_license, 'No');
assert.strictEqual(b.client_visits_ok, 'Yes');
assert.strictEqual(b.rating_as_written, '6.5/10');
assert.strictEqual(b.result, null, 'Empty Selection status MUST remain null!');
assert.strictEqual(b.needs_review, true);
assert.strictEqual(b.recording_status, 'Uploaded in WhatsApp');
assert.strictEqual(b.timings, 'No can do 12pm till 7pm.');
console.log('[PASS] Worked example B (empty result stays NULL, timings extracted cleanly)');

// 4. Cut-off note warning
const cutoff = parseInterviewNotes('Name: Partial Candidate\nCollege: BMS…');
assert.strictEqual(cutoff[0].warnings.some(w => w.includes('incomplete')), true);
console.log('[PASS] Cut-off note warning triggered');

// 5. Bare Mode: (offline/online) -> null
const bareMode = parseInterviewNotes('Name: Mode Test\nMode: (offline/online)\nRating: 5/10\nSelection status: Selected');
assert.strictEqual(bareMode[0].mode, null);
console.log('[PASS] Bare Mode: (offline/online) parsed as NULL');

// 6. Privacy guard strips family_background, native_place, raw_note for non-Admin/HR
const redacted = stripRestrictedFormFields(a, 'INTERVIEWER');
assert.strictEqual('family_background' in redacted, false);
assert.strictEqual('native_place' in redacted, false);
assert.strictEqual('raw_note' in redacted, false);
const adminView = stripRestrictedFormFields(a, 'ADMIN');
assert.strictEqual('family_background' in adminView, true);
assert.strictEqual('raw_note' in adminView, true);
console.log('[PASS] API privacy guard strips family_background, native_place, raw_note for INTERVIEWER');

console.log('\nALL NOTE PARSER & PRIVACY TESTS PASSED (6/6)');
