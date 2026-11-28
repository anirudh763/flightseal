// hashwing-proof-v2: one inspection-support case inside the signed proof report (docs/designs/support-case.md).
// Pure functions: no storage, no network. proof-bundle.mjs calls validateSupportCase only after the report's
// signed digest matched; caseStatus runs only after the originals were compared with the signed manifest.
import { validCaseId } from './proof-bundle.mjs'; // a call-time cycle with proof-bundle.mjs, safe for functions

export const SUPPORT_FORMAT = 'hashwing-proof-v2';
export const CASE_TYPE = 'inspection-support';
export const CASE_ROLES = Object.freeze([
  { key: 'flight-export', label: 'Flight export' },
  { key: 'debug-log', label: 'Debug log' },
  { key: 'operator-note', label: 'Operator note' },
]);
export const CASE_LIMITS = Object.freeze({ softwareBuild: 120, observedBehavior: 500, reason: 200, findings: 30 });
const INSPECTION_SCHEMA = 'hashwing.capture-inspection.v1';
const FINDING_KINDS = new Set(['crc', 'unsupported', 'reject', 'gap', 'duplicate', 'reorder']);
const CAPTURE_LIMIT = 16 * 1024 * 1024; // mavlink/inspect.mjs CAPTURE_LIMIT
const COUNT_MAX = 2 ** 31 - 1;
// Control characters, plus invisible bidi controls and line/paragraph separators that could reorder or split
// operator text a reviewer reads.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const HEX64 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const isoTime = (v) => typeof v === 'string' && ISO.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const count = (v) => Number.isSafeInteger(v) && v >= 0 && v <= COUNT_MAX;

function text(value, label, limit) {
  if (typeof value !== 'string' || !value || value !== value.trim() || CONTROL.test(value) || LONE_SURROGATE.test(value) ||
      new TextEncoder().encode(value).length > limit) {
    throw new Error(`${label} must be 1–${limit} bytes of plain text without line breaks or leading or trailing spaces.`);
  }
  return value;
}

// Canonical object, keys in the documented order. The signed bytes must equal its serialisation exactly.
const serialise = (value) => JSON.stringify(value, null, 2) + '\n';

function inspectionFor(result, source) {
  const bad = () => { throw new Error('The inspection findings are not in the expected form. Inspect the capture again.'); };
  if (!result || typeof result !== 'object' || result.schema !== INSPECTION_SCHEMA || typeof result.parserRevision !== 'string' ||
      !/^[0-9a-f]{40}$/.test(result.parserRevision) || !Array.isArray(result.findings) || result.findings.length > CASE_LIMITS.findings ||
      !['frames', 'checksumFailures', 'unsupported', 'sequenceGaps', 'omitted'].every((k) => count(result[k]))) bad();
  const findings = result.findings.map((f) => {
    if (!f || !FINDING_KINDS.has(f.kind) || !Number.isSafeInteger(f.offset) || f.offset < 0 || f.offset >= CAPTURE_LIMIT) bad();
    return { kind: f.kind, offset: f.offset };
  });
  return { schema: INSPECTION_SCHEMA, parserRevision: result.parserRevision, source,
    frames: result.frames, checksumFailures: result.checksumFailures, unsupported: result.unsupported,
    sequenceGaps: result.sequenceGaps, omitted: result.omitted, findings };
}

function canonical({ caseId, softwareBuild, observedBehavior, flightEnded, sealedAt, artifacts, inspection }) {
  return { format: SUPPORT_FORMAT, caseId, caseType: CASE_TYPE, softwareBuild, observedBehavior, flightEnded, sealedAt, artifacts, inspection };
}

/**
 * The sealer side. items: the originals in manifest order (index i becomes item i + 1), each { sha256 }.
 * roles: three entries in CASE_ROLES order, { state: 'included', index } | { state: 'unavailable', reason } | { state: 'missing' }.
 * inspection: optional { result (inspectCapture output), index (the capture's position in items) }.
 */
export function makeSupportCaseReport({ caseId, flightEnded = null, sealedAt, softwareBuild, observedBehavior, roles, items, inspection = null }) {
  if (!validCaseId(caseId)) throw new Error('Use a case ID with 1–64 letters, digits, periods, underscores or hyphens.');
  if ((flightEnded !== null && !isoTime(flightEnded)) || !isoTime(sealedAt)) throw new Error('Enter a valid flight end time.');
  text(softwareBuild, 'Software build', CASE_LIMITS.softwareBuild);
  text(observedBehavior, 'Observed behavior', CASE_LIMITS.observedBehavior);
  if (!Array.isArray(roles) || roles.length !== CASE_ROLES.length) throw new Error('A support case lists exactly three artifacts.');
  const used = new Set();
  const artifacts = roles.map((entry, r) => {
    const role = CASE_ROLES[r].key;
    if (entry?.state === 'missing') return { role, state: 'missing' };
    if (entry?.state === 'unavailable') return { role, state: 'unavailable', reason: text(entry.reason, `Why the ${CASE_ROLES[r].label.toLowerCase()} is unavailable`, CASE_LIMITS.reason) };
    if (entry?.state !== 'included' || !Number.isSafeInteger(entry.index) || !items?.[entry.index] || !HEX64.test(items[entry.index].sha256)) {
      throw new Error(`Choose a selected file for the ${CASE_ROLES[r].label.toLowerCase()}, or mark it missing or unavailable.`);
    }
    if (used.has(entry.index)) throw new Error('Each selected file can fill only one role.');
    used.add(entry.index);
    return { role, state: 'included', item: entry.index + 1, sha256: items[entry.index].sha256 };
  });
  let bound = null;
  if (inspection) {
    const source = items?.[inspection.index];
    if (!source || source.sha256 !== inspection.result?.sha256) throw new Error('The capture changed since it was inspected, or is no longer selected. Inspect it again before sealing.');
    bound = inspectionFor(inspection.result, { item: inspection.index + 1, sha256: source.sha256 });
  }
  return new File([serialise(canonical({ caseId, softwareBuild, observedBehavior, flightEnded, sealedAt, artifacts, inspection: bound }))],
    'report.json', { type: 'application/json' });
}

/**
 * The recipient side, after the report digest matched the signed manifest. bytes: the signed report bytes, or null
 * when they are not valid UTF-8. manifest: the verified manifest, whose last item is the report.
 */
export function validateSupportCase(value, bytes, manifest) {
  const fail = (why) => { throw new Error(`The signed case details are not valid (${why}). Request a new proof ZIP.`); };
  if (bytes === null) fail('not UTF-8');
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('not an object');
  const originals = manifest.items.slice(0, -1);
  let artifacts, inspection = null;
  try {
    if (!validCaseId(value.caseId) || value.caseType !== CASE_TYPE || (value.flightEnded !== null && !isoTime(value.flightEnded)) || !isoTime(value.sealedAt)) fail('case fields');
    text(value.softwareBuild, 'Software build', CASE_LIMITS.softwareBuild);
    text(value.observedBehavior, 'Observed behavior', CASE_LIMITS.observedBehavior);
    if (!Array.isArray(value.artifacts) || value.artifacts.length !== CASE_ROLES.length) fail('artifact list');
    const used = new Set();
    artifacts = value.artifacts.map((a, r) => {
      const role = CASE_ROLES[r].key;
      if (a?.role !== role) fail('roles');
      if (a.state === 'missing') return { role, state: 'missing' };
      if (a.state === 'unavailable') return { role, state: 'unavailable', reason: text(a.reason, 'Reason', CASE_LIMITS.reason) };
      if (a.state !== 'included' || !Number.isSafeInteger(a.item) || a.item < 1 || a.item > originals.length || used.has(a.item) ||
          originals[a.item - 1].sha256 !== a.sha256) fail('item reference');
      used.add(a.item);
      return { role, state: 'included', item: a.item, sha256: a.sha256 };
    });
    if (value.inspection !== null) {
      const s = value.inspection?.source;
      if (!s || !Number.isSafeInteger(s.item) || s.item < 1 || s.item > originals.length || originals[s.item - 1].sha256 !== s.sha256) fail('inspection source');
      inspection = inspectionFor(value.inspection, { item: s.item, sha256: s.sha256 });
    }
  } catch (cause) {
    if (/signed case details/.test(cause.message)) throw cause;
    fail('field bounds');
  }
  const normal = canonical({ ...value, artifacts, inspection });
  const expected = new TextEncoder().encode(serialise(normal)); // bytes, not decoded text: a decoder would drop a BOM
  if (expected.length !== bytes.length || expected.some((b, i) => b !== bytes[i])) fail('not in canonical form');
  return normal;
}

const label = (role) => CASE_ROLES.find((r) => r.key === role).label;

/** comparison: pairFiles output for the originals. Returns the Case completeness view. */
export function caseStatus(report, comparison) {
  const byId = new Map(comparison.items.map((item) => [item.id, item]));
  const roles = report.artifacts.map((a) => {
    const name = label(a.role);
    if (a.state === 'unavailable') return { role: a.role, label: name, status: 'unavailable', text: 'Unavailable when sealed', instruction: `Operator reported: “${a.reason}”. Nothing to request unless it becomes available; a later copy needs a new seal.` };
    if (a.state === 'missing') return { role: a.role, label: name, status: 'not-provided', text: 'Not provided when sealed', instruction: 'Request it from the operator, with a new seal if the case needs it.' };
    const item = byId.get(a.item);
    const ref = `item ${a.item}${item?.name ? ` (${item.name})` : ''}`;
    if (item?.status === 'match') return { role: a.role, label: name, status: 'delivered', item: a.item, text: `Delivered · matches ${ref}`, instruction: '' };
    if (item?.status === 'bytes-differ') return { role: a.role, label: name, status: 'differs', item: a.item, text: `Delivered copy differs from ${ref}`, instruction: `Request the exact sealed copy of ${ref}. An export or re-save can change its bytes.` };
    return { role: a.role, label: name, status: 'not-delivered', item: a.item, text: `Included when sealed as ${ref} · not delivered`, instruction: `Request ${ref} from the sender. No delivered file matches it.` };
  });
  const delivered = roles.filter((r) => r.status === 'delivered').length;
  const kind = delivered === roles.length ? 'ok' : 'warn';
  const summary = `${delivered === roles.length ? 'Complete' : 'Incomplete'}: ${delivered} of ${roles.length} expected artifacts delivered and matching`;
  let inspection = null;
  if (report.inspection) {
    const source = byId.get(report.inspection.source.item);
    inspection = source?.status === 'match'
      ? { shown: true, text: `${report.inspection.findings.length} finding${report.inspection.findings.length === 1 ? '' : 's'} from item ${report.inspection.source.item} (parser result, signed)`, findings: report.inspection.findings }
      : { shown: false, text: `Findings withheld: their source capture (item ${report.inspection.source.item}) was not delivered or differs.`, findings: [] };
  }
  return { roles, summary, kind, inspection };
}

/** Plain-text lines for the downloaded reports. Operator claims keep their source label. */
export function caseReportLines(report, status) {
  return [
    `Case type: ${CASE_TYPE}`,
    `Software build: ${report.softwareBuild} (operator reported)`,
    `Observed behavior: ${report.observedBehavior} (operator reported)`,
    `Case completeness: ${status.summary}`,
    ...status.roles.map((r) => `  ${r.label}: ${r.text}${r.instruction ? `. ${r.instruction}` : ''}`),
    ...(status.inspection ? [`Inspection: ${status.inspection.text}`, ...status.inspection.findings.map((f) => `  ${f.kind} at byte ${f.offset}`)] : []),
  ];
}
