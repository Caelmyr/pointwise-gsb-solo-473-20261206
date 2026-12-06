import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  sectionMomentOfInertia, eulerCriticalLoad, checkCompressionBar,
  buildSleeveCard, validateSleeveCard, evaluateForWorkOrder, SLEEVE_SCHEMA,
} from '../src/sleeve.mjs';
import {stateToWorkOrder} from '../src/workorder.mjs';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// 同一张只加粗 BD 的真满载 BC 工单
const woBD = stateToWorkOrder({id: 'WO-BC-BD', layout: 'BC', heavy: 'BD', steps: 2, issuedAt: '2026-12-05'});
const woBCalt = stateToWorkOrder({id: 'WO-BC-BC', layout: 'BC', heavy: 'BC', steps: 2});

test('sleeve | solid round section I = A^2/(4pi) and Euler values for the two cards', () => {
  near(sectionMomentOfInertia(1), 1 / (4 * Math.PI), 1e-12);
  const I = sectionMomentOfInertia(1);
  // L_eff = 3 -> Pcr = pi^2*100*(1/4pi)/9 = 25pi/9 ≈ 8.7266
  near(eulerCriticalLoad({modulus: 100, momentInertia: I, effectiveLength: 3}), 25 * Math.PI / 9, 1e-9);
  // L_eff = 5 -> Pcr = pi ≈ 3.1416
  near(eulerCriticalLoad({modulus: 100, momentInertia: I, effectiveLength: 5}), Math.PI, 1e-9);
});

test('sleeve | BD-only full order: BC really compresses -7.5; L=3 card is accepted (收)', () => {
  const card = buildSleeveCard({cardId: 'SC-WO-BC-BD-L3', workOrder: woBD, effectiveLength: 3, issuedAt: '2026-12-05'});
  assert.equal(card.schema, SLEEVE_SCHEMA);
  assert.equal(card.status, 'accept');
  assert.equal(card.verdict, '收');
  near(card.signedAxial, -7.5);          // 真实压力取负轴力
  near(card.compressionPressure, 7.5);
  assert.equal(card.area, 1);
  near(card.momentInertia, 1 / (4 * Math.PI), 1e-12);
  near(card.effectiveLength, 3);
  assert.equal(card.barLength, 5);        // B-C 原杆几何长
  near(card.criticalLoad, 25 * Math.PI / 9, 1e-9);
  assert.ok(card.criticalLoad > card.compressionPressure);
  assert.equal(card.source.workOrderId, 'WO-BC-BD');
  assert.deepEqual(card.source.config, {layout: 'BC', heavy: 'BD'});
  assert.equal(validateSleeveCard(card, woBD).ok, true);
});

test('sleeve | the independent L=5 card is rejected (退) on the same work order', () => {
  const card = buildSleeveCard({cardId: 'SC-WO-BC-BD-L5', workOrder: woBD, effectiveLength: 5});
  assert.equal(card.status, 'reject');
  assert.equal(card.verdict, '退');
  near(card.criticalLoad, Math.PI, 1e-9);
  assert.ok(card.criticalLoad < card.compressionPressure);
  assert.equal(validateSleeveCard(card, woBD).ok, true);
  // 两张卡互相独立、引用同一张工单
  const l3 = buildSleeveCard({cardId: 'X-L3', workOrder: woBD, effectiveLength: 3});
  assert.notEqual(l3.cardId, card.cardId);
  assert.equal(l3.source.workOrderId, card.source.workOrderId);
  assert.notEqual(l3.verdict, card.verdict);
});

test('sleeve | missing measured length stays pending (待补), never guesses the bar length', () => {
  for (const missing of [null, undefined, '', '   ']) {
    const ev = evaluateForWorkOrder(woBD, {effectiveLength: missing});
    assert.equal(ev.status, 'pending');
    assert.equal(ev.verdict, '待补');
    assert.equal(ev.criticalLoad, undefined);
  }
  const card = buildSleeveCard({cardId: 'SC-missing', workOrder: woBD, effectiveLength: ''});
  assert.equal(card.status, 'pending');
  assert.equal(validateSleeveCard(card, woBD).ok, true);
});

test('sleeve | tension bars are exempt and a positive-pressure misread is detectable', () => {
  // CD 在 BC 架满载时受拉 +6
  const tension = checkCompressionBar({id: 'CD', axial: 6, area: 1, modulus: 100, length: 4}, 3);
  assert.equal(tension.status, 'skipped-tension');
  assert.equal(tension.verdict, '拉杆免判');
  // 真零杆（AD 架的 AB）免判
  const zero = checkCompressionBar({id: 'AB', axial: 0, area: 1, modulus: 100, length: 4}, 3);
  assert.equal(zero.status, 'no-compression');

  // 错填：把 BC 的压力写成正拉 +7.5 的“卡片”必须被校验拦下
  const good = buildSleeveCard({cardId: 'SC-trap', workOrder: woBD, effectiveLength: 3});
  const tampered = JSON.parse(JSON.stringify(good));
  tampered.signedAxial = 7.5;
  tampered.compressionPressure = 7.5;
  tampered.verdict = '拉杆免判';
  tampered.status = 'skipped-tension';
  const checked = validateSleeveCard(tampered, woBD);
  assert.equal(checked.ok, false);
  assert.ok(checked.errors.some(e => /sign\/value tampered/.test(e)));
});

test('sleeve | using the geometric BC length 5 on the L=3 card would flip the verdict and is flagged', () => {
  const l3 = buildSleeveCard({cardId: 'SC-L3', workOrder: woBD, effectiveLength: 3});
  // 防错对照值：误用两座之间原杆长 5 算欧拉 -> Pcr=pi -> 7.5>pi -> 误退
  near(l3.geometricLengthCritical, Math.PI, 1e-9);
  assert.equal(l3.geometricLengthMisuseChangesVerdict, true);
  assert.equal(l3.verdict, '收'); // 正确用实测长度 3

  // 伪造一张“用原杆长 5 却声称 L_eff=3”的卡：criticalLoad 被改成 pi
  const cheat = JSON.parse(JSON.stringify(l3));
  cheat.criticalLoad = Math.PI;
  cheat.utilization = 7.5 / Math.PI;
  cheat.verdict = '退';
  cheat.status = 'reject';
  const checked = validateSleeveCard(cheat, woBD);
  assert.equal(checked.ok, false);
  assert.ok(checked.errors.some(e => /critical load/.test(e) || /geometric bar length/.test(e)));
});

test('sleeve | thickening BC instead changes BC section but the station order stays BD-only', () => {
  // 对照：若粗杆是 BC（另一可做装法），BC 面积 2，I 变大，L=5 临界也足够
  const ev = evaluateForWorkOrder(woBCalt, {effectiveLength: 5});
  near(ev.signedAxial, -7.5);
  assert.equal(ev.area, 2);
  near(ev.momentInertia, 4 / (4 * Math.PI), 1e-12);
  near(ev.criticalLoad, 4 * Math.PI, 1e-9); // pi^2*100*(1/pi)/25 = 4pi
  assert.equal(ev.verdict, '收');
  // 但下一站的指定工单是只加粗 BD 的 WO-BC-BD，BC 仍为 A=1 -> L5 必须退
  const bdL5 = buildSleeveCard({cardId: 'SC-BD-L5', workOrder: woBD, effectiveLength: 5});
  assert.equal(bdL5.verdict, '退');
});
