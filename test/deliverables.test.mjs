import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyOriginal, verifyPair} from '../src/intake.mjs';
import {validateWorkOrder} from '../src/workorder.mjs';
import {validateSleeveCard} from '../src/sleeve.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const D = join(root, 'deliverables');
const readJson = rel => JSON.parse(readFileSync(join(D, rel), 'utf8'));

test('deliverables | canonical original packages are on disk and verify', {skip: !existsSync(D)}, () => {
  const ad = readJson('originals/AD/original-package.json');
  const bc = readJson('originals/BC/original-package.json');
  assert.equal(verifyOriginal(ad).status, 'accepted');
  assert.equal(verifyOriginal(bc).status, 'accepted');
  assert.equal(verifyPair(ad, bc).footIdentical, true);
  assert.equal(verifyOriginal(readJson('swapped/AD-with-BC-ticket.json')).status, 'rejected');
  assert.equal(verifyOriginal(readJson('swapped/AD-incomplete.json')).status, 'pending');
});

test('deliverables | completed BD work order and BC alternative carry exact metrics', {skip: !existsSync(D)}, () => {
  const wo = readJson('work-orders/WO-BC-BD.json');
  assert.ok(validateWorkOrder(wo).ok);
  assert.equal(wo.woId, 'WO-BC-BD');
  assert.equal(wo.results.material, 22);
  assert.ok(Math.abs(wo.results.compliance - 7.26) < 1e-9);
  assert.ok(Math.abs(wo.results.maxAbsStress - 7.5) < 1e-9);
  assert.equal(wo.decision.alternative.heavy, 'BC');
  assert.ok(Math.abs(wo.decision.alternative.compliance - 6.81375) < 1e-9);
  const alt = readJson('work-orders/WO-BC-BC.json');
  assert.ok(validateWorkOrder(alt).ok);
});

test('deliverables | sleeve cards L3 accept / L5 reject / missing pending', {skip: !existsSync(D)}, () => {
  const wo = readJson('work-orders/WO-BC-BD.json');
  const l3 = readJson('sleeves/SC-WO-BC-BD-L3.json');
  const l5 = readJson('sleeves/SC-WO-BC-BD-L5.json');
  const miss = readJson('sleeves/SC-WO-BC-BD-MISSING.json');
  assert.equal(l3.verdict, '收');
  assert.ok(Math.abs(l3.criticalLoad - 25 * Math.PI / 9) < 1e-9);
  assert.equal(l5.verdict, '退');
  assert.ok(Math.abs(l5.criticalLoad - Math.PI) < 1e-9);
  assert.equal(miss.verdict, '待补');
  for (const card of [l3, l5, miss]) assert.ok(validateSleeveCard(card, wo).ok);
});

test('deliverables | exported foot PNGs are 560x304 and pixel-identical pair', {skip: !existsSync(join(D, 'png-check.json'))}, () => {
  const check = readJson('png-check.json');
  assert.equal(check.footPixelIdentical, true);
  assert.deepEqual(check.footSize, [560, 304]);
  assert.equal(check.barsPixelDiffer, true);
  for (const rel of ['originals/AD/foot.png', 'originals/BC/foot.png']) {
    const buf = readFileSync(join(D, rel));
    assert.equal(buf.readUInt32BE(16), 560);
    assert.equal(buf.readUInt32BE(20), 304);
  }
});
