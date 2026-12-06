import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOriginalPackage, verifyOriginal, verifyPair, parseTicketCsv,
  recomputeOriginal, ORIGINAL_SCHEMA,
} from '../src/intake.mjs';
import {saveFrame, openFrame} from '../src/archive.mjs';
import {fullBenchState} from '../src/intake.mjs';

const near = (a, b, tol = 1e-7) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('intake | both canonical original packages verify accepted with exact feet and signs', () => {
  for (const layout of ['AD', 'BC']) {
    const pkg = buildOriginalPackage(layout);
    const report = verifyOriginal(pkg);
    assert.equal(report.status, 'accepted', `${layout}: ${report.errors.join('; ')}`);
    assert.equal(report.ok, true);
    assert.deepEqual(report.foot.A, [-6, -4.5]);
    assert.deepEqual(report.foot.B, [0, 12.5]);
    assert.deepEqual(report.foot.load, [6, -8]);
  }
  const ad = recomputeOriginal('AD').calc.bars;
  const bc = recomputeOriginal('BC').calc.bars;
  const adForce = Object.fromEntries(ad.map(b => [b.id, b.axial]));
  const bcForce = Object.fromEntries(bc.map(b => [b.id, b.axial]));
  for (const [id, value] of Object.entries({AB: 0, AC: 0, BD: -12.5, CD: 0, AD: 7.5})) near(adForce[id], value, 1e-9);
  for (const [id, value] of Object.entries({AB: 6, AC: 4.5, BD: -8, CD: 6, BC: -7.5})) near(bcForce[id], value, 1e-9);
});

test('intake | the two foot plates are identical even though diagonal forces differ', () => {
  const pair = verifyPair(buildOriginalPackage('AD'), buildOriginalPackage('BC'));
  assert.equal(pair.bothAccepted, true);
  assert.equal(pair.footIdentical, true);
  near(pair.summary.adDiagonal, 7.5);
  near(pair.summary.bcDiagonal, -7.5);
});

test('intake | true zero bars are real zero rows and are not treated as missing readings', () => {
  const pkg = buildOriginalPackage('AD');
  const report = verifyOriginal(pkg);
  const ticketCheck = report.checks.find(c => c.id === 'ticket-forces');
  assert.ok(ticketCheck.pass);
  const zeroDetail = ticketCheck.rows.filter(r => r.expectedKind === 'zero');
  assert.equal(zeroDetail.length, 3); // AB, AC, CD
  for (const z of zeroDetail) assert.equal(z.state, 'match');
  // CSV 里零杆是 0.000000000 而不是空字段
  const abLine = pkg.ticket.csv.trimEnd().split('\n').find(l => l.split(',')[4] === 'AB');
  assert.match(abLine, /^AD,2,6,-8,AB,A,B,1,4\.000000000,0\.000000000,0\.000000000,0\.000000000$/);
  const parsed = parseTicketCsv(pkg.ticket.csv);
  assert.equal(parsed.find(r => r.id === 'AB').axial, 0);
  assert.equal(parsed.find(r => r.id === 'AD').axial, 7.5);
});

test('intake | an AD foot image paired with the BC bar ticket is rejected as a swapped ticket', () => {
  const ad = buildOriginalPackage('AD');
  const bc = buildOriginalPackage('BC');
  const swapped = JSON.parse(JSON.stringify(ad));
  swapped.ticket = JSON.parse(JSON.stringify(bc.ticket)); // 换成另一架的原杆票
  const report = verifyOriginal(swapped);
  assert.equal(report.status, 'rejected');
  assert.ok(report.errors.some(e => /ticket does not match/.test(e)));
  const ticketCheck = report.checks.find(c => c.id === 'ticket-forces');
  assert.equal(ticketCheck.pass, false);
  assert.ok(ticketCheck.rows.some(r => r.state === 'mismatch'));
  const diagCheck = report.checks.find(c => c.id === 'diagonal-sign');
  assert.equal(diagCheck.pass, false); // AD 架的票里根本没有 AD 行/却带 BC 符号
});

test('intake | a ticket missing the true-zero row is a missing reading, not an accepted zero', () => {
  const pkg = buildOriginalPackage('AD');
  pkg.ticket.rows = pkg.ticket.rows.filter(r => r.id !== 'AB');
  pkg.ticket.csv = pkg.ticket.csv.replace(/^AD,2,6,-8,AB,[^\n]*\n/m, '');
  const report = verifyOriginal(pkg);
  assert.equal(report.status, 'rejected');
  const ticketCheck = report.checks.find(c => c.id === 'ticket-forces');
  assert.ok(ticketCheck.rows.some(r => r.state === 'missing-row'));
  assert.ok(report.errors.some(e => /ticket/.test(e)));
});

test('intake | blank axial cell is reported as missing reading', () => {
  const pkg = buildOriginalPackage('BC');
  const row = pkg.ticket.rows.find(r => r.id === 'BC');
  row.axial = null;
  const report = verifyOriginal(pkg);
  assert.equal(report.status, 'rejected');
  const ticketCheck = report.checks.find(c => c.id === 'ticket-forces');
  assert.ok(ticketCheck.rows.some(r => r.state === 'missing-reading'));
});

test('intake | incomplete original package waits for supplement (pending)', () => {
  const pkg = buildOriginalPackage('AD');
  delete pkg.ticket;
  delete pkg.load;
  const report = verifyOriginal(pkg);
  assert.equal(report.status, 'pending');
  assert.ok(report.missing.includes('ticket'));
  assert.ok(report.missing.includes('load'));
});

test('intake | wrong actual load or tampered topology is rejected', () => {
  const wrongLoad = buildOriginalPackage('BC');
  wrongLoad.load.vector = [6, 8];
  assert.equal(verifyOriginal(wrongLoad).status, 'rejected');

  const bothDiags = buildOriginalPackage('BC');
  bothDiags.topology.members.push({id: 'AD', a: 'A', b: 'D', area: 1, modulus: 100, length: 5});
  bothDiags.topology.memberIds.push('AD');
  assert.equal(verifyOriginal(bothDiags).status, 'rejected');

  const movedNode = buildOriginalPackage('AD');
  movedNode.geometry.nodes.D = [4, 2.5];
  assert.equal(verifyOriginal(movedNode).status, 'rejected');

  const badFix = buildOriginalPackage('BC');
  badFix.geometry.fixities.B = [true, true]; // B 被锁两向，改变真实支座
  assert.equal(verifyOriginal(badFix).status, 'rejected');
});

test('intake | archive embedded in the package replays to the same full bench', () => {
  const pkg = buildOriginalPackage('BC');
  const reopened = openFrame(JSON.stringify(pkg.archive));
  assert.deepEqual(reopened, fullBenchState('BC'));
  assert.equal(saveFrame(reopened), JSON.stringify(pkg.archive));
});

test('intake | unreadable input is rejected rather than throwing', () => {
  assert.equal(verifyOriginal(null).status, 'rejected');
  assert.equal(verifyOriginal('nope').status, 'rejected');
  const badSchema = verifyOriginal({schema: 'other', layout: 'AD'});
  assert.equal(badSchema.status, 'rejected');
  assert.equal(ORIGINAL_SCHEMA, 'rivet-frame/original@1');
});
