import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, bcOptions, comparisonReport, annotatePareto, installationMetrics,
  stateToWorkOrder, validateWorkOrder, newWorkOrderId,
} from '../src/workorder.mjs';
import {setFrame, loadStep} from '../src/bench.mjs';

const near = (actual, expected, tol = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} !~= ${expected} (tol ${tol})`);

test('workorder | limits are the stated E=100, A0=1, Aheavy=2, C<=7.6, |sigma|<=9', () => {
  assert.equal(LIMITS.E, 100);
  assert.equal(LIMITS.originalArea, 1);
  assert.equal(LIMITS.heavyArea, 2);
  assert.equal(LIMITS.maxHeavyBars, 1);
  assert.equal(LIMITS.complianceMax, 7.6);
  assert.equal(LIMITS.stressAbsMax, 9);
  assert.deepEqual(LIMITS.loadVector, [6, -8]);
});

test('workorder | every real BC installation has exact material, compliance and stresses', () => {
  const rows = bcOptions();
  assert.equal(rows.length, 6); // 不换 + 五根杆各至多一根粗杆
  const by = Object.fromEntries(rows.map(r => [r.heavy ?? 'none', r]));
  const expected = {
    none: {material: 19, compliance: 8.22, maxStress: 8, feasible: false},
    AB:   {material: 23, compliance: 7.5,   maxStress: 8, feasible: true},
    AC:   {material: 22, compliance: 7.91625, maxStress: 8, feasible: false},
    BD:   {material: 22, compliance: 7.26,  maxStress: 7.5, feasible: true},
    CD:   {material: 23, compliance: 7.5,   maxStress: 8, feasible: true},
    BC:   {material: 24, compliance: 6.81375, maxStress: 8, feasible: true},
  };
  for (const [heavy, e] of Object.entries(expected)) {
    const r = by[heavy];
    assert.ok(r, `missing option ${heavy}`);
    near(r.material, e.material);
    near(r.compliance, e.compliance, 1e-9);
    near(r.maxAbsStress, e.maxStress, 1e-9);
    assert.equal(r.feasible, e.feasible, `${heavy} feasibility`);
    // F·u 必须等于各杆 N²L/(EA) 之和
    near(r.compliance, r.complianceByBars, 1e-9);
    assert.ok(r.complianceIdentityError < 1e-9);
  }
  // BD 加粗后 BD 自身应力 8/2=4，全架最大应力来自未加粗 BC 的 7.5
  assert.equal(by.BD.maxStressBar, 'BC');
  const bd = by.BD.bars.find(b => b.id === 'BD');
  near(bd.stress, -4);
  const bc = by.BD.bars.find(b => b.id === 'BC');
  near(bc.axial, -7.5); // 静定架换杆刚度不改变轴力
});

test('workorder | only one area-2 bar is ever installed and it belongs to BC', () => {
  for (const r of bcOptions().filter(r => r.heavy)) {
    assert.equal(r.heavyCount, 1);
    assert.equal(r.heavyBars.length, 1);
    const heavyBar = r.bars.find(b => b.id === r.heavy);
    assert.equal(heavyBar.area, 2);
    for (const b of r.bars) if (b.id !== r.heavy) assert.equal(b.area, 1);
  }
  assert.throws(() => installationMetrics('BC', 'AD'), /must belong/);
});

test('workorder | Pareto keeps only BD (material) and BC (compliance); AB/CD are dominated', () => {
  const report = comparisonReport('BC');
  const by = Object.fromEntries(report.rows.map(r => [r.heavy ?? 'none', r]));
  assert.deepEqual(report.frontier.map(r => r.heavy).sort(), ['BC', 'BD']);
  assert.equal(by.BD.role, 'material-min');
  assert.equal(by.BC.role, 'compliance-min');
  assert.deepEqual(by.AB.dominatedBy, ['BD']);
  assert.deepEqual(by.CD.dominatedBy, ['BD']);
  assert.equal(by.AB.frontier, false);
  assert.equal(by.CD.frontier, false);
  // AC 与 BD 同材量 22，但柔度超限，不能进入合格前沿
  assert.equal(by.AC.feasible, false);
  assert.equal(by.AC.frontier, false);
  // 被支配方案不得被报为最优
  assert.notEqual(report.materialChoice.heavy, 'AB');
  assert.notEqual(report.materialChoice.heavy, 'CD');
  assert.equal(report.materialChoice.heavy, 'BD');
  assert.equal(report.complianceChoice.heavy, 'BC');
});

test('workorder | canonical selected BD order records both choices and all limit values', () => {
  const state = loadStep(loadStep(setFrame('BC', 'BD')));
  const wo = stateToWorkOrder({id: 'WO-BC-BD', layout: 'BC', heavy: 'BD', steps: 2,
    issuedAt: '2026-12-05', signoffs: [{stage: 'completed', by: 'bench'}]});
  const checked = validateWorkOrder(wo);
  assert.ok(checked.ok, checked.errors.join('; '));
  assert.equal(wo.decision.selectedHeavy, 'BD');
  near(wo.results.material, 22);
  near(wo.results.compliance, 7.26);
  near(wo.results.maxAbsStress, 7.5);
  assert.equal(wo.results.limitsOk, true);
  // 另一可做装法 BC：24 / 6.81375
  assert.equal(wo.decision.alternative.heavy, 'BC');
  near(wo.decision.alternative.material, 24);
  near(wo.decision.alternative.compliance, 6.81375);
  // 工单内嵌完整比较，含被压住与超限方案
  const cmp = Object.fromEntries(wo.comparison.map(r => [r.heavy ?? 'none', r]));
  assert.ok(cmp.AB.dominatedBy.includes('BD'));
  assert.ok(cmp.CD.dominatedBy.includes('BD'));
  assert.equal(cmp.AC.feasible, false);
  assert.equal(wo.execution.steps, 2);
  assert.deepEqual(wo.execution.load, [6, -8]);
});

test('workorder | half-load work order carries half load and can be completed by the handle', () => {
  const half = loadStep(setFrame('BC', 'BD'));
  const woHalf = stateToWorkOrder({id: 'WO-BC-BD-half-demo', layout: 'BC', heavy: 'BD', steps: 1});
  assert.deepEqual(woHalf.execution.load, [3, -4]);
  assert.equal(woHalf.execution.status, 'half-loaded');
  assert.ok(validateWorkOrder(woHalf).ok);
  const full = loadStep(half);
  const woFull = stateToWorkOrder({id: 'WO-BC-BD-full-demo', layout: 'BC', heavy: 'BD', steps: full.steps});
  assert.equal(woFull.execution.steps, 2);
  assert.ok(validateWorkOrder(woFull).ok);
});

test('workorder | changing layout or heavy mints a new order id', () => {
  const a = newWorkOrderId('BC', 'BD', new Date('2026-12-05T10:00:00Z'));
  const b = newWorkOrderId('BC', 'BC', new Date('2026-12-05T10:00:00Z'));
  const c = newWorkOrderId('AD', 'AD', new Date('2026-12-05T10:00:00Z'));
  assert.match(a, /^WO-BC-BD-20261205100000-/);
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test('workorder | a completed order that violates a limit fails validation', () => {
  const wo = stateToWorkOrder({id: 'bad', layout: 'BC', heavy: 'AC', steps: 2});
  // AC 柔度 7.91625 超限；工单记录本身可生成，但 validate 必须指出完工不合格
  const checked = validateWorkOrder(wo);
  assert.equal(checked.ok, false);
  assert.ok(checked.errors.some(e => /violates a limit/.test(e)));
});
