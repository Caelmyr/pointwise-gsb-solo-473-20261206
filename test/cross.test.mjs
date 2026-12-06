import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodes, fixities, modulus } from '../src/stock.mjs';
import { analyzeFrame } from '../src/analysis.mjs';
import {
  AD_STOCK, DEFAULT_LIMITS, B_LOCK_RANGE, CROSS_SCHEMA, REINSPECT_SCHEMA,
  CROSS_BAR_IDS, AD_NOMINAL_SPAN, analyzeCross, evaluateStock, evaluateChoice,
  createSpecimen, advanceSpecimen, createReinspection, attachReinspection,
  parseMeasuredBX, crossMembers, gateFor,
} from '../src/cross.mjs';
import {
  saveSpecimen, openSpecimen, saveReinspection, openReinspection,
  openCrossRecord, validateReinspectionRecord,
} from '../src/specimen-archive.mjs';
import { crossBarCsv } from '../src/cross-records.mjs';
import { saveFrame, openFrame } from '../src/archive.mjs';
import { setFrame, loadStep } from '../src/bench.mjs';

const near = (actual, expected, tol = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} != ${expected} (tol ${tol})`);
const force = (reading, id) => reading.bars.find(bar => bar.id === id).axial;
const fixedSpec = () => createSpecimen({ tag: 'AD/0.25', id: 'SP-TEST', createdAt: '2026-12-06T00:00:00.000Z' });

// ---------------------------------------------------------------------------
// Work order geometry and stock
// ---------------------------------------------------------------------------

test('cross order | original four points and A/B supports are untouched', () => {
  assert.deepEqual(nodes.A, [0, 0]);
  assert.deepEqual(nodes.B, [4, 0]);
  assert.deepEqual(nodes.C, [0, 3]);
  assert.deepEqual(nodes.D, [4, 3]);
  assert.deepEqual(fixities.A, [true, true]);
  assert.deepEqual(fixities.B, [false, true]); // B still locks y only at the original bench
  assert.equal(modulus, 100);
});

test('cross order | keeps BC and adds AD as six independent signed tension/compression bars', () => {
  assert.deepEqual(CROSS_BAR_IDS, ['AB', 'AC', 'BD', 'CD', 'BC', 'AD']);
  const members = crossMembers(0.25);
  assert.equal(members.length, 6);
  for (const member of members) assert.equal(member.area, 1);
  assert.equal(members.find(m => m.id === 'BC').offset, 0);
  assert.equal(members.find(m => m.id === 'AD').offset, 0.25);
  assert.equal(AD_NOMINAL_SPAN, 5);
  // nominal stiffness EA/L = 100/5 = 20 even for the over-long AD
  const ad = analyzeCross({ over: 0.25, step: 0 }).bars.find(b => b.id === 'AD');
  near(ad.length, 5); near(ad.stiffness, 20);
  // the solver does not impose one-way behaviour: both signs appear across the stages
  const full = analyzeCross({ over: 0.25, step: 2 });
  assert.ok(force(full, 'BC') < 0 && force(full, 'AD') > 0);
});

test('cross order | five real AD labels carry exactly the mandated nominal overlengths', () => {
  assert.deepEqual(AD_STOCK.map(s => s.over), [0, 0.1, 0.15, 0.25, 0.35]);
  assert.equal(new Set(AD_STOCK.map(s => s.tag)).size, 5);
  assert.deepEqual(AD_STOCK.map(s => s.tag), ['AD/0.00', 'AD/0.10', 'AD/0.15', 'AD/0.25', 'AD/0.35']);
});

// ---------------------------------------------------------------------------
// Feasibility basis: zero-load assembly forces vs half/full margins
// ---------------------------------------------------------------------------

test('cross order | default gates filter exactly AD/0.15, AD/0.25, AD/0.35 as feasible', () => {
  const table = evaluateStock(DEFAULT_LIMITS);
  assert.deepEqual(table.map(c => c.tag), AD_STOCK.map(s => s.tag));
  assert.deepEqual(table.map(c => c.feasible), [false, false, true, true, true]);
  const byTag = Object.fromEntries(table.map(c => [c.tag, c]));

  // zero-external assembly peaks (all five stay under the 2.25 assembly limit)
  near(byTag['AD/0.00'].gates.assembly.peak, 0);
  near(byTag['AD/0.10'].gates.assembly.peak, 0.578704);
  near(byTag['AD/0.15'].gates.assembly.peak, 0.868056);
  near(byTag['AD/0.25'].gates.assembly.peak, 1.446759);
  near(byTag['AD/0.35'].gates.assembly.peak, 2.025463);
  assert.ok(byTag['AD/0.35'].gates.assembly.pass);

  // half load peaks all comfortably under 10
  for (const choice of table) assert.ok(choice.gates.half.pass, `${choice.tag} half`);
  near(byTag['AD/0.00'].gates.half.peak, 5.208333);
  near(byTag['AD/0.25'].gates.half.peak, 4.340278);

  // full load is the binding gate: 0 and 0.10 fail, 0.15/0.25/0.35 pass
  near(byTag['AD/0.00'].gates.full.peak, 10.416667);
  near(byTag['AD/0.10'].gates.full.peak, 10.069444);
  near(byTag['AD/0.15'].gates.full.peak, 9.895833);
  near(byTag['AD/0.25'].gates.full.peak, 9.548611);
  near(byTag['AD/0.35'].gates.full.peak, 9.201389);
  assert.equal(byTag['AD/0.00'].gates.full.pass, false);
  assert.equal(byTag['AD/0.10'].gates.full.pass, false);
  assert.equal(byTag['AD/0.15'].gates.full.pass, true);
  near(byTag['AD/0.25'].gates.full.margin, 0.451389);
});

test('cross order | tightening limits before start changes the feasible choice set', () => {
  const tightened = { assemblyPeak: 1.0, halfPeak: 10, fullPeak: 10 };
  const table = evaluateStock(tightened);
  // δ=0/0.10 still lose the full-load gate; tightening the assembly gate drops δ=0.25/0.35
  assert.deepEqual(table.map(c => c.feasible), [false, false, true, false, false]);
  const specimen = createSpecimen({ tag: 'AD/0.15', limits: tightened, id: 'SP-TIGHT' });
  assert.equal(specimen.limits.assemblyPeak, 1.0);
  assert.throws(() => createSpecimen({ tag: 'AD/0.25', limits: { assemblyPeak: 0, halfPeak: 10, fullPeak: 10 } }), /正数/);
});

// ---------------------------------------------------------------------------
// Canonical adopted real bar AD/0.25: exact signed evidence at every actual stage
// ---------------------------------------------------------------------------

test('cross analysis | AD/0.25 zero-external assembly gives signed six-bar forces and zero reactions', () => {
  const r = analyzeCross({ over: 0.25, step: 0 });
  near(force(r, 'AB'), 1.157407);
  near(force(r, 'AC'), 0.868056);
  near(force(r, 'BD'), 0.868056);
  near(force(r, 'CD'), 1.157407);
  near(force(r, 'BC'), -1.446759);
  near(force(r, 'AD'), -1.446759);
  near(r.peak, 1.446759);
  // lack-of-fit assembly is self-equilibrated: every support reaction is exactly zero
  for (const node of ['A', 'B']) for (const component of r.reactions[node]) near(component, 0);
  // force follows N = (EA/L_nom) * (nominal stretch - overlength)
  const ad = r.bars.find(b => b.id === 'AD');
  near(ad.nominalStretch - ad.offset, ad.elongation, 1e-12);
  near(ad.axial, ad.stiffness * ad.elongation, 1e-9);
  near(ad.offset, 0.25);
  near(r.displacements.B[0], 0.046296);
  near(r.displacements.D[0], 0.202546);
  near(r.displacements.D[1], 0.026042);
});

test('cross analysis | AD/0.25 genuine half load is D(3,-4) with half-scale evidence', () => {
  const r = analyzeCross({ over: 0.25, step: 1 });
  assert.deepEqual(r.load, [3, -4]);
  near(force(r, 'AB'), 2.546296);
  near(force(r, 'AC'), 1.909722);
  near(force(r, 'BD'), -4.340278);
  near(force(r, 'CD'), 2.546296);
  near(force(r, 'BC'), -3.182870);
  near(force(r, 'AD'), 0.567130);
  near(r.peak, 4.340278);
  assert.deepEqual(r.reactions.A.map(v => Number(v.toFixed(9))), [-3, -2.25]);
  assert.deepEqual(r.reactions.B.map(v => Number(v.toFixed(9))), [0, 6.25]);
});

test('cross analysis | AD/0.25 full load D(6,-8) stays under 10 with signed reactions', () => {
  const r = analyzeCross({ over: 0.25, step: 2 });
  assert.deepEqual(r.load, [6, -8]);
  near(force(r, 'AB'), 3.935185);
  near(force(r, 'AC'), 2.951389);
  near(force(r, 'BD'), -9.548611);
  near(force(r, 'CD'), 3.935185);
  near(force(r, 'BC'), -4.918981);
  near(force(r, 'AD'), 2.581019);
  near(r.peak, 9.548611);
  assert.ok(r.peak <= 10);
  assert.deepEqual(r.reactions.A.map(v => Number(v.toFixed(9))), [-6, -4.5]);
  assert.deepEqual(r.reactions.B.map(v => Number(v.toFixed(9))), [0, 12.5]);
  // global equilibrium: reactions + applied load = 0
  near(r.reactions.A[0] + r.reactions.B[0] + 6, 0, 1e-9);
  near(r.reactions.A[1] + r.reactions.B[1] - 8, 0, 1e-9);
});

test('cross analysis | assembly pre-stress superposes on the load-only cross frame', () => {
  const assembly = analyzeCross({ over: 0.25, step: 0 });
  const loadOnly = analyzeCross({ over: 0, step: 2 });
  const combined = analyzeCross({ over: 0.25, step: 2 });
  for (const id of CROSS_BAR_IDS) {
    near(force(combined, id), force(assembly, id) + force(loadOnly, id), 1e-9);
  }
});

test('cross analysis | a prescribed nonzero support displacement is solved as a lock', () => {
  // Single horizontal bar A-B, A fixed, B x prescribed to 0.45: N = 25*0.45 = 11.25,
  // and the B horizontal reaction balances the imposed displacement constraint.
  const r = analyzeFrame({
    nodes: { A: [0, 0], B: [4, 0] },
    fixities: { A: [true, true], B: [false, true] },
    members: [{ id: 'AB', a: 'A', b: 'B', area: 1, modulus: 100 }],
    loads: {},
    prescribed: { 2: 0.45 }, // B_x global dof index for node order A,B
  });
  near(r.bars[0].axial, 11.25, 1e-10);
  near(r.displacements.B[0], 0.45, 1e-12);
  near(r.reactions.B[0], 11.25, 1e-9); // clamp force on frame is +x (bar pulls B left)
  near(r.reactions.A[0], -11.25, 1e-9);
});

// ---------------------------------------------------------------------------
// Specimen records: independent, saveable, material-locked continuation
// ---------------------------------------------------------------------------

test('specimen | adoption only accepts one of the five real AD labels', () => {
  assert.throws(() => createSpecimen({ tag: 'AD/0.99', over: 0.99 }), /现场/);
  assert.throws(() => createSpecimen({ tag: 'AD/0.25', over: 0.26 }), /现场/);
  const s = fixedSpec();
  assert.equal(s.schema, CROSS_SCHEMA);
  assert.equal(s.ad.tag, 'AD/0.25');
  assert.equal(s.steps, 0);
  assert.equal(s.readings.length, 3);
  assert.ok(s.readings[0]);
  assert.equal(s.readings[1], null);
});

test('specimen | load advances one actual档 at a time and never changes AD material', () => {
  let s = fixedSpec();
  s = advanceSpecimen(s);
  assert.equal(s.steps, 1);
  assert.equal(s.ad.tag, 'AD/0.25');
  near(s.readings[1].peak, 4.340278);
  s = advanceSpecimen(s);
  assert.equal(s.steps, 2);
  near(s.readings[2].peak, 9.548611);
  const capped = advanceSpecimen(s);
  assert.equal(capped, s); // third push is a no-op
});

test('specimen | save/open round trip preserves every signed force, step and AD label', () => {
  let s = advanceSpecimen(fixedSpec());
  s = advanceSpecimen(s);
  const reopened = openSpecimen(saveSpecimen(s));
  assert.deepEqual(reopened, JSON.parse(JSON.stringify(s)));
  assert.equal(reopened.ad.tag, 'AD/0.25');
  assert.equal(reopened.steps, 2);
  near(reopened.readings[2].bars.find(b => b.id === 'BD').axial, -9.548611, 1e-6);
});

test('specimen | a saved half record reopens and continues only with its original raw AD', () => {
  const half = advanceSpecimen(createSpecimen({ tag: 'AD/0.15', id: 'SP-HALF' }));
  const reopened = openSpecimen(saveSpecimen(half));
  assert.equal(reopened.steps, 1);
  assert.equal(reopened.ad.tag, 'AD/0.15');
  const continued = advanceSpecimen(reopened);
  assert.equal(continued.ad.tag, 'AD/0.15');
  near(continued.readings[2].peak, 9.895833); // AD/0.15 full evidence, not AD/0.25
});

test('specimen | forged material, tampered forces and invented load档 are rejected', () => {
  const s = fixedSpec();
  const good = JSON.parse(saveSpecimen(s));
  const fakeAd = structuredClone(good);
  fakeAd.ad = { tag: 'AD/0.30', over: 0.3 };
  assert.throws(() => openSpecimen(JSON.stringify(fakeAd)), /五根原料/);
  const tampered = structuredClone(good);
  tampered.readings[0].bars.find(b => b.id === 'AD').axial = 999;
  assert.throws(() => openSpecimen(JSON.stringify(tampered)), /证据/);
  const badStep = structuredClone(good);
  badStep.steps = 3;
  assert.throws(() => openSpecimen(JSON.stringify(badStep)), /载档/);
  assert.throws(() => openSpecimen('{}'), /schema|不是/);
});

test('specimen | the legacy AD/BC archive and half-load readback still work unchanged', () => {
  const legacyHalf = loadStep(setFrame('BC', 'BC'));
  const reopened = openFrame(saveFrame(legacyHalf));
  assert.deepEqual(reopened, legacyHalf);
  assert.deepEqual(loadStep(reopened), loadStep(loadStep(setFrame('BC', 'BC'))));
  // cross record picker refuses to silently mis-route a legacy file
  assert.throws(() => openCrossRecord(saveFrame(legacyHalf)), /无法识别/);
});

// ---------------------------------------------------------------------------
// Independent receiving station re-inspection with measured B horizontal lock
// ---------------------------------------------------------------------------

test('reinspection | only a full-load specimen can be appended', () => {
  const zero = fixedSpec();
  const half = advanceSpecimen(fixedSpec());
  assert.throws(() => createReinspection(zero, 0), /满载/);
  assert.throws(() => createReinspection(half, 0), /满载/);
});

test('reinspection | missing or illegal measured positions cannot be signed', () => {
  const full = advanceSpecimen(advanceSpecimen(fixedSpec()));
  for (const bad of ['', '   ', null, undefined, 'abc', 'NaN', 'Infinity', Number.NaN]) {
    assert.throws(() => parseMeasuredBX(bad), /缺测|不合法|数值/);
    assert.throws(() => createReinspection(full, bad), /不能补签/);
  }
  assert.throws(() => createReinspection(full, '0.9'), /量程/);
  assert.throws(() => createReinspection(full, '-0.6'), /量程/);
  assert.deepEqual(B_LOCK_RANGE, { min: -0.5, max: 0.5 });
});

test('reinspection | same AD/0.25 original piece at measured Bx=0 passes with new reactions', () => {
  const full = advanceSpecimen(advanceSpecimen(fixedSpec()));
  const rec = createReinspection(full, 0, { id: 'RI-0', createdAt: 't0' });
  assert.equal(rec.schema, REINSPECT_SCHEMA);
  assert.equal(rec.verdict, 'pass');
  assert.equal(rec.measured.value, 0);
  near(rec.peak, 9.035326);
  const b = Object.fromEntries(rec.reading.bars.map(bar => [bar.id, bar.axial]));
  near(b.AB, 0);
  near(b.AC, 3.464674);
  near(b.BD, -9.035326);
  near(b.CD, 4.619565);
  near(b.BC, -5.774457);
  near(b.AD, 1.725543);
  // new horizontal fixture reaction and redistributed A reaction
  near(rec.reading.reactions.B[0], -4.619565);
  near(rec.reading.reactions.A[0], -1.380435);
  near(rec.reading.reactions.B[1], 12.5);
  near(rec.reading.reactions.A[1], -4.5);
  near(rec.reading.reactions.A[0] + rec.reading.reactions.B[0] + 6, 0, 1e-9);
  // original full proof is carried inside the independent recheck file
  near(rec.originalProof.peak, 9.548611);
  assert.equal(rec.parentId, full.id);
  assert.match(rec.parentFingerprint, /^[0-9a-f]{8}$/);
});

test('reinspection | same piece at measured Bx=+0.45 fails: AB locks to 11.25 and clamp reacts +8.587', () => {
  const full = advanceSpecimen(advanceSpecimen(fixedSpec()));
  const rec = createReinspection(full, '+0.45', { id: 'RI-45', createdAt: 't1' });
  assert.equal(rec.verdict, 'fail');
  assert.equal(rec.gate.pass, false);
  near(rec.peak, 11.25);
  const b = Object.fromEntries(rec.reading.bars.map(bar => [bar.id, bar.axial]));
  near(b.AB, 11.25, 1e-9); // k_AB * u_Bx = 25 * 0.45
  near(b.BD, -10.502717);
  near(b.CD, 2.663043);
  near(b.BC, -3.328804);
  near(b.AD, 4.171196);
  near(rec.reading.reactions.B[0], 8.586957);
  near(rec.reading.reactions.A[0], -14.586957);
  near(rec.reading.reactions.A[0] + rec.reading.reactions.B[0] + 6, 0, 1e-9);
  // the offending bar is named in the gate evidence
  assert.ok(rec.reading.bars.some(bar => bar.id === 'AB' && Math.abs(bar.axial) > 10));
});

test('reinspection | both rechecks attach to one specimen and each file reopens independently', () => {
  let specimen = advanceSpecimen(advanceSpecimen(fixedSpec()));
  const ri0 = createReinspection(specimen, 0, { id: 'RI-0' });
  const ri45 = createReinspection(specimen, 0.45, { id: 'RI-45' });
  specimen = attachReinspection(specimen, ri0);
  specimen = attachReinspection(specimen, ri45);
  assert.equal(specimen.reinspections.length, 2);
  // specimen file keeps original proof plus both measured bases
  const reopened = openSpecimen(saveSpecimen(specimen));
  assert.deepEqual(reopened.reinspections.map(r => r.id), ['RI-0', 'RI-45']);
  assert.deepEqual(reopened.reinspections.map(r => r.verdict), ['pass', 'fail']);
  // each standalone re-inspection JSON is independently openable and verified
  const open0 = openReinspection(saveReinspection(ri0));
  const open45 = openReinspection(saveReinspection(ri45));
  assert.equal(open0.id, 'RI-0');
  assert.equal(open45.id, 'RI-45');
  assert.equal(openCrossRecord(saveReinspection(ri0)).measured.value, 0);
  // a tampered recheck whose forces no longer match the measured basis is rejected
  const bad = JSON.parse(saveReinspection(ri45));
  bad.reading.bars.find(b => b.id === 'AB').axial = 0;
  assert.throws(() => openReinspection(JSON.stringify(bad)), /证据|结论/);
  // a recheck bound to another parent cannot be attached
  const other = createSpecimen({ tag: 'AD/0.15', id: 'SP-OTHER' });
  assert.throws(() => attachReinspection(other, ri0), /不匹配/);
});

test('reinspection | tightened full limit changes the new-station conclusion for lock 0', () => {
  const tight = createSpecimen({
    tag: 'AD/0.25', id: 'SP-TIGHT-FULL',
    limits: { assemblyPeak: 2.25, halfPeak: 10, fullPeak: 9.0 },
  });
  const full = advanceSpecimen(advanceSpecimen(tight));
  const rec = createReinspection(full, 0);
  assert.equal(rec.verdict, 'fail'); // 9.0353 > tightened 9.0
  assert.equal(rec.gate.limit, 9.0);
});

// ---------------------------------------------------------------------------
// Downloads / evidence tables
// ---------------------------------------------------------------------------

test('csv | cross table retains order, specimen, AD tag, overlength, actual step and signed forces', () => {
  const full = advanceSpecimen(advanceSpecimen(fixedSpec()));
  const reading = full.readings[2]; // evidence shape is accepted by the formatter
  const csv = crossBarCsv(
    { specimenId: full.id, adTag: full.ad.tag, adOver: full.ad.over, station: 'original-bench' },
    reading,
  );
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 7); // header + six bars
  assert.match(lines[0], /work_order,specimen,station,ad_tag,ad_nominal_over/);
  assert.match(lines[1], /cross-brace-bc-plus-ad,SP-TEST,original-bench,AD\/0\.25,0\.250000000,2,6\.000000000,-8\.000000000,,AB,A,B,1,4\.000000000,0\.000000000/);
  const bd = lines.find(line => line.includes(',BD,B,D,'));
  assert.ok(bd);
  assert.match(bd, /,BD,B,D,1,3\.000000000,0\.000000000,-0\.286458333,-9\.548611111,-9\.548611111$/);
  const adLine = lines.find(line => line.includes(',AD,A,D,'));
  assert.ok(adLine);
  assert.match(adLine, /,AD,A,D,1,5\.000000000,0\.250000000/);
  assert.match(adLine, /,2\.581018519,2\.581018519$/);
});

test('csv | re-inspection table carries the measured lock column', () => {
  const full = advanceSpecimen(advanceSpecimen(fixedSpec()));
  const ri = createReinspection(full, 0.45);
  const csv = crossBarCsv(
    { specimenId: full.id, adTag: full.ad.tag, adOver: full.ad.over, station: 'receive-b-lock', bLockX: 0.45 },
    ri.reading,
  );
  const lines = csv.trimEnd().split('\n');
  assert.match(lines[0], /b_lock_x/);
  assert.match(lines[1], /receive-b-lock,AD\/0\.25,0\.250000000,2,6\.000000000,-8\.000000000,0\.450000000,/);
  const ab = lines.find(line => line.includes(',AB,A,B,'));
  assert.ok(ab);
  assert.match(ab, /,0\.450000000,11\.250000000,11\.250000000$/);
});

test('gate helper | margin and pass semantics are sign-consistent', () => {
  assert.deepEqual(gateFor(9.5, 10), { limit: 10, peak: 9.5, margin: 0.5, pass: true });
  assert.equal(gateFor(10.000001, 10).pass, false);
  assert.equal(gateFor(9.999999999, 10).pass, true); // within the solver epsilon
});
