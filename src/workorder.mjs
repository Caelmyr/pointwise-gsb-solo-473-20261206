// BC 架补强工单的真实装法比较。
// 规则：每杆 E=100；原截面 A=1；至多把一根杆实换为 A=2 的圆杆。
// 材量 M = Σ L·A（各杆实际长度乘实际面积）。
// 柔度 C = 满载 F·u，且必须等于 Σ N²L/(E A)。
// 限值：C <= 7.6；任一杆 |σ| = |N|/A <= 9。
// 多目标（省料 ↓、柔度 ↓）只保留非支配装法；被已合格装法在两项上同时压住的
// 方案不得当作最优。
import {memberIds, config as stockConfig, stockOf, nodes, fixities, modulus, loadVector} from './stock.mjs';
import {equilibrate} from './stiffness.mjs';
import {readFrame, setFrame, loadStep} from './bench.mjs';
import {verifyOriginal} from './intake.mjs';

export const WO_SCHEMA = 'rivet-frame/work-order@1';
export const LEDGER_KEY = 'rivet-frame:work-orders:v1';
export const DRAFT_KEY = 'rivet-frame:wo-desk:v1';

export const LIMITS = Object.freeze({
  E: modulus,
  originalArea: 1,
  heavyArea: 2,
  maxHeavyBars: 1,
  complianceMax: 7.6,
  stressAbsMax: 9,
  loadNode: 'D',
  loadVector: [...loadVector],
});

const EPS = 1e-9;
const fmt = (x, d = 6) => Number(x.toFixed(d));

// 评估一种真实装法（heavy='' 表示全部原截面；否则 heavy 必须是该架真实存在的杆）。
export function installationMetrics(layout, heavy = '') {
  const cfg = stockConfig(layout, heavy); // 不存在的杆会抛错
  const members = stockOf(cfg);
  const calc = equilibrate(nodes, fixities, members, {D: [...loadVector]});

  const complianceByBars = calc.bars.reduce(
    (sum, b) => sum + (b.axial * b.axial * b.length) / (b.modulus * b.area), 0);
  const bars = calc.bars.map(b => ({
    id: b.id, a: b.a, b: b.b, area: b.area, length: b.length,
    axial: clean(b.axial), stress: clean(b.stress), absStress: Math.abs(b.stress),
    kind: b.axial === 0 ? 'zero' : b.axial > 0 ? 'tension' : 'compression',
  }));
  const maxAbsStress = Math.max(...bars.map(b => b.absStress));
  const maxStressBar = bars.reduce((worst, b) => (b.absStress > worst.absStress ? b : worst), bars[0]).id;
  const heavyBars = members.filter(m => m.area === LIMITS.heavyArea).map(m => m.id);

  const violations = [];
  if (calc.work > LIMITS.complianceMax + EPS) {
    violations.push({code: 'compliance', label: `柔度 ${fmt(calc.work)} > 限值 ${LIMITS.complianceMax}`,
      metric: 'compliance', actual: clean(calc.work), limit: LIMITS.complianceMax});
  }
  if (maxAbsStress > LIMITS.stressAbsMax + EPS) {
    violations.push({code: 'stress', label: `${maxStressBar} 应力 ${fmt(maxAbsStress, 4)} > ${LIMITS.stressAbsMax}`,
      metric: 'stress', bar: maxStressBar, actual: clean(maxAbsStress), limit: LIMITS.stressAbsMax});
  }
  if (heavyBars.length > LIMITS.maxHeavyBars) {
    violations.push({code: 'heavy-count', label: `粗杆 ${heavyBars.length} 根，超过至多 1 根`, actual: heavyBars.length, limit: 1});
  }

  return {
    key: `${layout}:${heavy || 'stock'}`,
    layout,
    heavy: heavy || null,
    heavyBars,
    heavyCount: heavyBars.length,
    material: clean(calc.material),
    compliance: clean(calc.work),
    complianceByBars: clean(complianceByBars),
    complianceIdentityError: Math.abs(calc.work - complianceByBars),
    workF: clean(calc.work),
    maxAbsStress: clean(maxAbsStress),
    maxStressBar,
    bars,
    reactions: {A: calc.reactions.A.map(clean), B: calc.reactions.B.map(clean)},
    displacements: calc.displacements,
    feasible: violations.length === 0,
    violations,
  };
}

export function enumerateLayout(layout) {
  return ['', ...memberIds(layout)].map(heavy => installationMetrics(layout, heavy));
}

export const bcOptions = () => enumerateLayout('BC');

// 在“确实换了一根粗杆且全部限值合格”的装法之间做双目标支配分析。
export function annotatePareto(rows) {
  for (const r of rows) {
    r.dominatedBy = null;
    r.frontier = false;
    r.role = null;
    r.requiresReinforcement = r.heavyCount === 1;
    r.qualifiedReinforcement = r.feasible && r.heavyCount === 1;
  }
  const qualified = rows.filter(r => r.qualifiedReinforcement);
  for (const r of qualified) {
    const dominators = qualified.filter(o => o !== r &&
      o.material <= r.material + EPS && o.compliance <= r.compliance + EPS &&
      (o.material < r.material - EPS || o.compliance < r.compliance - EPS));
    if (dominators.length) r.dominatedBy = dominators.map(d => d.heavy);
  }
  const frontier = qualified.filter(r => !r.dominatedBy);
  const materialMin = frontier.reduce((a, b) => (b.material < a.material - EPS ? b : a), frontier[0]);
  const complianceMin = frontier.reduce((a, b) => (b.compliance < a.compliance - EPS ? b : a), frontier[0]);
  for (const r of frontier) {
    r.frontier = true;
    if (r === materialMin && r === complianceMin) r.role = 'both-min';
    else if (r === materialMin) r.role = 'material-min';
    else if (r === complianceMin) r.role = 'compliance-min';
    else r.role = 'pareto';
  }
  return rows;
}

export function comparisonReport(layout = 'BC') {
  const rows = annotatePareto(enumerateLayout(layout));
  const frontier = rows.filter(r => r.frontier);
  const materialChoice = frontier.find(r => r.role === 'material-min') ?? frontier[0] ?? null;
  const complianceChoice = frontier.find(r => r.role === 'compliance-min') ?? frontier[frontier.length - 1] ?? null;
  return {layout, limits: LIMITS, rows, frontier, materialChoice, complianceChoice};
}

function clean(value) {
  return Math.abs(value) < 1e-10 ? 0 : value;
}

// 由台面状态（config + 真实手柄档数）构造工单执行记录。
export function stateToWorkOrder({id, layout, heavy = '', steps = 0, issuedAt = new Date().toISOString(),
  status, signoffs = [], archives = {}, note = ''}) {
  const report = comparisonReport(layout);
  const row = report.rows.find(r => r.heavy === (heavy || null)) ??
    report.rows.find(r => r.key === `${layout}:${heavy || 'stock'}`);
  if (!row) throw new RangeError('Work order installation is not part of this frame.');
  const state = {config: stockConfig(layout, heavy), steps};
  const reading = readFrame(state);
  const loaded = steps === 2;
  const resolvedStatus = status ?? (steps === 2 ? 'completed' : steps === 1 ? 'half-loaded' : 'adopted');
  return {
    schema: WO_SCHEMA,
    woId: id,
    title: `${layout} 架补强工单 · ${heavy ? `只加粗 ${heavy} 一根 A=2 圆杆` : '原截面装法'}`,
    issuedAt,
    note,
    frame: {
      layout,
      config: {layout, heavy},
      nodes: JSON.parse(JSON.stringify(nodes)),
      fixities: JSON.parse(JSON.stringify(fixities)),
      load: {node: 'D', vector: [...loadVector]},
      E: LIMITS.E,
      originalArea: LIMITS.originalArea,
      heavyArea: LIMITS.heavyArea,
      maxHeavyBars: LIMITS.maxHeavyBars,
    },
    limits: {complianceMax: LIMITS.complianceMax, stressAbsMax: LIMITS.stressAbsMax},
    comparison: report.rows.map(serializeRow),
    decision: {
      selectedHeavy: heavy || null,
      selected: serializeRow(row),
      materialSavingChoice: report.materialChoice ? serializeRow(report.materialChoice) : null,
      complianceSavingChoice: report.complianceChoice ? serializeRow(report.complianceChoice) : null,
      alternative: report.complianceChoice && report.complianceChoice.heavy !== (heavy || null)
        ? serializeRow(report.complianceChoice)
        : (report.materialChoice && report.materialChoice.heavy !== (heavy || null) ? serializeRow(report.materialChoice) : null),
      dominated: report.rows.filter(r => r.dominatedBy).map(r => ({heavy: r.heavy, material: r.material, compliance: r.compliance, dominatedBy: r.dominatedBy})),
      rejected: report.rows.filter(r => !r.feasible).map(r => ({heavy: r.heavy, material: r.material, compliance: r.compliance, reasons: r.violations.map(v => v.label)})),
    },
    execution: {
      steps,
      load: reading.load.map(clean),
      full: loaded,
      status: resolvedStatus,
      stages: [
        {stage: 'mounted', steps: 0, label: '装架/建工单'},
        {stage: 'half', steps: 1, load: [3, -4], label: '第一档半载（可存档重开）'},
        {stage: 'full', steps: 2, load: [6, -8], label: '第二档满载'},
      ].slice(0, steps + 1).map(s => ({...s, reached: s.steps <= steps})),
      archives,
      signoffs,
    },
    results: {
      material: row.material,
      compliance: row.compliance,
      complianceByBars: row.complianceByBars,
      complianceIdentityError: row.complianceIdentityError,
      maxAbsStress: row.maxAbsStress,
      maxStressBar: row.maxStressBar,
      bars: row.bars,
      limitsOk: row.feasible,
    },
  };
}

export function serializeRow(r) {
  return {
    key: r.key, layout: r.layout, heavy: r.heavy, heavyBars: r.heavyBars, heavyCount: r.heavyCount,
    material: r.material, compliance: r.compliance, complianceByBars: r.complianceByBars,
    complianceIdentityError: r.complianceIdentityError,
    maxAbsStress: r.maxAbsStress, maxStressBar: r.maxStressBar,
    feasible: r.feasible, violations: r.violations,
    frontier: r.frontier, role: r.role, dominatedBy: r.dominatedBy,
    qualifiedReinforcement: r.qualifiedReinforcement,
    bars: r.bars,
  };
}

// 复核一张工单记录本身：存的指标必须能由其完整配置重算出来。
export function validateWorkOrder(wo) {
  const errors = [];
  if (wo?.schema !== WO_SCHEMA) errors.push('work-order schema mismatch');
  const cfg = wo?.frame?.config;
  if (!cfg || !['AD', 'BC'].includes(cfg.layout)) errors.push('work-order frame config missing');
  if (cfg) {
    let row;
    try {
      row = installationMetrics(cfg.layout, cfg.heavy ?? '');
    } catch (err) {
      errors.push(`work-order config invalid: ${err.message}`);
      row = null;
    }
    if (row) {
      const sel = wo.decision?.selected;
      if (sel) {
        if (Math.abs(sel.material - row.material) > 1e-6) errors.push(`material ${sel.material} != recomputed ${row.material}`);
        if (Math.abs(sel.compliance - row.compliance) > 1e-6) errors.push(`compliance ${sel.compliance} != recomputed ${row.compliance}`);
      }
      if (wo.results) {
        if (Math.abs(wo.results.compliance - row.compliance) > 1e-6) errors.push('results.compliance not recomputable');
        if (Math.abs(wo.results.material - row.material) > 1e-6) errors.push('results.material not recomputable');
      }
      if (wo.execution?.steps === 2 && !row.feasible) errors.push('completed work order violates a limit');
      if ((cfg.heavy ?? '') !== '' && row.heavyCount !== 1) errors.push('heavy replacement count wrong');
    }
  }
  return {ok: errors.length === 0, errors};
}

// 把工单关联的原件包也核一遍（可选的到站联动）。
export function verifyWorkOrderOriginals(adPackage, bcPackage) {
  return {ad: verifyOriginal(adPackage), bc: verifyOriginal(bcPackage)};
}

export function newWorkOrderId(layout, heavy, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const tag = heavy ? heavy : 'stock';
  return `WO-${layout}-${tag}-${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

// 本地班档台账（浏览器 localStorage；node 环境无存储时返回空）。
export function loadLedger(key = LEDGER_KEY) {
  try {
    const raw = globalThis.localStorage?.getItem?.(key);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
export function saveLedger(records, key = LEDGER_KEY) {
  try { globalThis.localStorage?.setItem?.(key, JSON.stringify(records)); } catch { /* 隐私模式等 */ }
}
export function upsertLedger(record, key = LEDGER_KEY) {
  const list = loadLedger(key);
  const i = list.findIndex(r => r.woId === record.woId);
  if (i >= 0) list[i] = record; else list.unshift(record);
  saveLedger(list, key);
  return list;
}
