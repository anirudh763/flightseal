import assert from 'node:assert/strict';
import test from 'node:test';
import { CASE_ROLES, caseStatus, makeSupportCaseReport, validateSupportCase } from '../src/support-case.mjs';
import { makeProofReport, proofReportItem, readSignedReport } from '../src/proof-bundle.mjs';
import { pairFiles, verdict } from '../src/recipient-trust.mjs';

const sha = (c) => c.repeat(64);
const sealedAt = '2026-11-28T12:00:00.000Z';
// Three originals; the report item is appended as the reserved last item, as ManifestSeal does.
const originals = [
  { bytes: 10, sha256: sha('a'), name: 'flight.tlog', note: '' },
  { bytes: 20, sha256: sha('b'), name: 'photo.jpg', note: '' },
  { bytes: 30, sha256: sha('c'), name: 'photo.jpg', note: '' },
];
const inspectionResult = {
  schema: 'hashwing.capture-inspection.v1', parserRevision: 'e31bca666ecda6b921ade84b4ef176220dca0887', sha256: sha('a'), bytes: 10,
  tracks: [{ sender: '1:1 · GPS', points: [{ lat: 47.1, lon: 8.5, altitudeM: 400, offset: 0 }] }],
  frames: 5, checksumFailures: 1, unsupported: 0, sequenceGaps: 1, omitted: 0, findings: [{ kind: 'crc', offset: 7 }],
};
const base = {
  caseId: 'HW-TRIAL-001', flightEnded: null, sealedAt, softwareBuild: 'PX4 v1.15.2 (synthetic)', observedBehavior: 'Unexpected landing during a roof pass.',
  roles: [{ state: 'included', index: 0 }, { state: 'unavailable', reason: 'The debug log was overwritten on the next flight.' }, { state: 'missing' }],
  items: originals,
};
async function sealed(overrides = {}) {
  const report = makeSupportCaseReport({ ...base, ...overrides });
  const manifest = { items: [...originals, { id: 4, ...(await proofReportItem(report)) }].map((item, i) => ({ id: i + 1, ...item })) };
  return { report, manifest };
}
const bytesOf = async (blob) => new TextDecoder().decode(await blob.arrayBuffer());
async function resigned(manifest, text) { // a report re-signed by the operator: the digest matches, so only the schema can reject it
  const report = new File([text], 'report.json');
  return { report, manifest: { items: [...manifest.items.slice(0, -1), { id: manifest.items.length, ...(await proofReportItem(report)) }] } };
}

test('a v2 case round-trips through the signed-report check', async () => {
  const { report, manifest } = await sealed();
  const value = await readSignedReport(report, manifest);
  assert.equal(value.format, 'hashwing-proof-v2');
  assert.deepEqual(value.artifacts.map((a) => a.role), CASE_ROLES.map((r) => r.key));
  assert.deepEqual(value.artifacts[0], { role: 'flight-export', state: 'included', item: 1, sha256: sha('a') });
});

test('an incomplete case can be sealed', async () => {
  const { report, manifest } = await sealed({ roles: [{ state: 'missing' }, { state: 'missing' }, { state: 'missing' }] });
  assert.equal((await readSignedReport(report, manifest)).artifacts.every((a) => a.state === 'missing'), true);
});

test('roles bind to item identity, so two same-name originals stay distinct', async () => {
  const { report, manifest } = await sealed({ roles: [{ state: 'included', index: 1 }, { state: 'missing' }, { state: 'included', index: 2 }] });
  const value = await readSignedReport(report, manifest);
  assert.deepEqual([value.artifacts[0].item, value.artifacts[2].item], [2, 3]);
  assert.throws(() => makeSupportCaseReport({ ...base, roles: [{ state: 'included', index: 1 }, { state: 'included', index: 1 }, { state: 'missing' }] }), /one role/);
});

test('malformed UTF-8, duplicate keys, extra fields and unknown versions are rejected', async () => {
  const { manifest } = await sealed();
  const good = await bytesOf((await sealed()).report);
  const dup = good.replace('"caseType": "inspection-support",', '"caseType": "inspection-support",\n  "caseType": "inspection-support",');
  const extra = good.replace('"caseType"', '"extra": 1,\n  "caseType"');
  const v3 = good.replace('hashwing-proof-v2', 'hashwing-proof-v3');
  for (const text of [dup, extra, v3, good.replace('\n}', '}'), good.replace('"debug-log"', '"crash-dump"')]) {
    const r = await resigned(manifest, text);
    await assert.rejects(readSignedReport(r.report, r.manifest), /signed (case details|report format)/);
  }
  const bom = await resigned(manifest, new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(good)]));
  await assert.rejects(readSignedReport(bom.report, bom.manifest), /signed case details/);
  const bad = new Uint8Array([...new TextEncoder().encode(good.slice(0, 40)), 0xff, ...new TextEncoder().encode(good.slice(40))]);
  const r = await resigned(manifest, bad);
  await assert.rejects(readSignedReport(r.report, r.manifest), /signed case details/);
});

test('invalid item references are rejected: wrong digest, the report item, out of range', async () => {
  const { manifest } = await sealed();
  const good = await bytesOf((await sealed()).report);
  for (const [from, to] of [[`"sha256": "${sha('a')}"`, `"sha256": "${sha('b')}"`], ['"item": 1', '"item": 4'], ['"item": 1', '"item": 0'], ['"item": 1', '"item": 1.5']]) {
    const r = await resigned(manifest, good.replace(from, to));
    await assert.rejects(readSignedReport(r.report, r.manifest), /signed case details are not valid \(item reference\)/);
  }
});

test('v1 reports are still accepted unchanged', async () => {
  const report = makeProofReport({ caseId: 'CLAIM-123', flightEnded: null, sealedAt });
  const item = await proofReportItem(report);
  assert.deepEqual(await readSignedReport(report, { items: [{ ...item, bytes: 1 }, item] }), JSON.parse(await report.text()));
});

test('inspection findings bind to the source capture digest and drop tracks', async () => {
  const { report, manifest } = await sealed({ inspection: { result: inspectionResult, index: 0 } });
  const value = await readSignedReport(report, manifest);
  assert.deepEqual(value.inspection.source, { item: 1, sha256: sha('a') });
  assert.equal(JSON.stringify(value).includes('47.1'), false);
  assert.throws(() => makeSupportCaseReport({ ...base, inspection: { result: inspectionResult, index: 1 } }), /changed since it was inspected/);
  assert.throws(() => makeSupportCaseReport({ ...base, inspection: { result: { ...inspectionResult, findings: [{ kind: 'crc', offset: -1 }] }, index: 0 } }), /inspection/);
  assert.throws(() => makeSupportCaseReport({ ...base, inspection: { result: { ...inspectionResult, findings: Array(31).fill({ kind: 'crc', offset: 1 }) }, index: 0 } }), /inspection/);
});

test('bounded text: empty, too long, control characters and lone surrogates are refused', () => {
  for (const patch of [{ softwareBuild: '' }, { softwareBuild: 'x'.repeat(121) }, { observedBehavior: 'a\u0007b' }, { observedBehavior: ' padded' }, { observedBehavior: 'a\uD800' }, { observedBehavior: 'safe \u202Etxt.exe' }, { softwareBuild: 'v1\u2028v2' },
    { roles: [{ state: 'missing' }, { state: 'unavailable', reason: '' }, { state: 'missing' }] }, { roles: [{ state: 'missing' }, { state: 'unavailable', reason: 'r'.repeat(201) }, { state: 'missing' }] }]) {
    assert.throws(() => makeSupportCaseReport({ ...base, ...patch }), /must be 1–\d+ bytes of plain text/, JSON.stringify(patch));
  }
});

test('case status separates unavailable-at-sealing from included-but-not-delivered', async () => {
  const { report, manifest } = await sealed({ roles: [{ state: 'included', index: 0 }, { state: 'unavailable', reason: 'Overwritten.' }, { state: 'included', index: 1 }] });
  const value = await readSignedReport(report, manifest);
  const comparison = pairFiles({ items: manifest.items.slice(0, -1) }, [{ name: 'flight.tlog', bytes: 10, sha256: sha('a') }]);
  const status = caseStatus(value, comparison);
  assert.deepEqual(status.roles.map((r) => r.status), ['delivered', 'unavailable', 'not-delivered']);
  assert.match(status.roles[1].instruction, /Overwritten\./);
  assert.match(status.roles[2].instruction, /item 2/);
  assert.equal(status.kind, 'warn');
  assert.match(status.summary, /1 of 3/);
});

test('findings are withheld unless their source capture matches a delivered file', async () => {
  const { report, manifest } = await sealed({ inspection: { result: inspectionResult, index: 0 } });
  const value = await readSignedReport(report, manifest);
  const none = caseStatus(value, pairFiles({ items: manifest.items.slice(0, -1) }, []));
  assert.equal(none.inspection.shown, false);
  assert.match(none.inspection.text, /withheld/);
  const delivered = caseStatus(value, pairFiles({ items: manifest.items.slice(0, -1) }, [{ name: 'flight.tlog', bytes: 10, sha256: sha('a') }]));
  assert.equal(delivered.inspection.shown, true);
});

test('pairing: two chosen files sharing a name each find their own sealed item', () => {
  const manifest = { items: originals.map((item, i) => ({ id: i + 1, ...item })) };
  const result = pairFiles(manifest, [{ name: 'photo.jpg', bytes: 30, sha256: sha('c') }, { name: 'photo.jpg', bytes: 20, sha256: sha('b') }]);
  assert.deepEqual(result.items.map((i) => i.status), ['missing', 'match', 'match']);
  assert.deepEqual([result.items[1].local, result.items[2].local], [1, 0]);
});

test('pairing: same-name files sealed without names (the default) can be checked together', () => {
  const manifest = { items: [{ id: 1, bytes: 20, sha256: sha('b'), name: '' }, { id: 2, bytes: 30, sha256: sha('c'), name: '' }] };
  const result = pairFiles(manifest, [{ name: 'photo.jpg', bytes: 30, sha256: sha('c') }, { name: 'photo.jpg', bytes: 20, sha256: sha('b') }]);
  assert.deepEqual(result.items.map((i) => i.status), ['match', 'match']);
});

test('pairing never guesses which same-name item a changed copy belongs to', () => {
  const manifest = { items: originals.map((item, i) => ({ id: i + 1, ...item })) };
  const result = pairFiles(manifest, [{ name: 'photo.jpg', bytes: 21, sha256: sha('d') }]);
  assert.deepEqual(result.items.map((i) => i.status), ['missing', 'missing', 'missing']);
  assert.equal(result.items[1].ambiguous && result.items[2].ambiguous, true);
  assert.equal(result.extras.length, 1);
  assert.equal(verdict({ signed: true, trust: { status: 'trusted' }, items: result.items, extras: result.extras }).key, 'differ-or-missing');
  // One left on each side is unambiguous: the other same-name copy matched exactly.
  const one = pairFiles(manifest, [{ name: 'photo.jpg', bytes: 20, sha256: sha('b') }, { name: 'photo.jpg', bytes: 31, sha256: sha('e') }]);
  assert.deepEqual(one.items.map((i) => i.status), ['missing', 'match', 'bytes-differ']);
  assert.throws(() => pairFiles({ items: [{ id: 1, ...originals[0] }] }, [{ name: 'flight.tlog', bytes: 1, sha256: sha('a') }, { name: 'flight.tlog', bytes: 2, sha256: sha('b') }]), /same path/);
});
