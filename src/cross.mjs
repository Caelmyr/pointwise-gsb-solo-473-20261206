import { nodes, fixities, modulus } from './stock.mjs';
import { analyzeFrame } from './analysis.mjs';

// ---------------------------------------------------------------------------
// Cross-brace assembly work order: the original BC stays and a real AD is added.
// Both diagonals are independent pinned bars that carry signed tension/compression.
// ---------------------------------------------------------------------------

export const CROSS_SCHEMA = 'rivet-frame/specimen@1';
export const REINSPECT_SCHEMA = 'rivet-frame/reinspect@1';
export const CROSS_ORDER = 'cross-brace-bc-plus-ad';
export const CROSS_BAR_IDS = Object.freeze(['AB', 'AC', 'BD', 'CD', 'BC', 'AD']);
export const AD_NOMINAL_SPAN = 5; // A(0,0) -> D(4,3)
export const LOAD_AT_D = Object.freeze({ 0: [0, 0], 1: [3, -4], 2: [6, -8] }); // half / full

// Receiving work-order defaults: zero-external assembly peak <= 2.25,
// half and full load peaks <= 10. Limits may only be tightened before start.
export const DEFAULT_LIMITS = Object.freeze({ assemblyPeak: 2.25, halfPeak: 10, fullPeak: 10 });

// Legal travel of the new receiving-station B horizontal lock (u_Bx, length units
// relative to the nominal B seat). The two mandated readings 0 and +0.45 lie in it.
export const B_LOCK_RANGE = Object.freeze({ min: -0.5, max: 0.5 });

// The five real AD pieces on site. `tag` is the physical issue label (实领标);
// `over` is the nominal overlength = stress-free length minus nominal span 5.
export const AD_STOCK = Object.freeze([
  Object.freeze({ tag: 'AD/0.00', over: 0 }),
  Object.freeze({ tag: 'AD/0.10', over: 0.1 }),
  Object.freeze({ tag: 'AD/0.15', over: 0.15 }),
  Object.freeze({ tag: 'AD/0.25', over: 0.25 }),
  Object.freeze({ tag: 'AD/0.35', over: 0.35 }),
]);

export const B_X_DOF = Object.keys(nodes).indexOf('B') * 2; // B x global dof index

export function stockForAd(ad) {
  if (!ad || typeof ad.tag !== 'string' || !Number.isFinite(ad.over)) {
    throw new RangeError('AD 实领标与标称超长缺失。');
  }
  const stock = AD_STOCK.find(item => item.tag === ad.tag && Math.abs(item.over - ad.over) < 1e-12);
  if (!stock) throw new RangeError(`现场没有领标 ${ad.tag} 的 AD 原料。`);
  return stock;
}

export function validateLimits(limits) {
  const keys = ['assemblyPeak', 'halfPeak', 'fullPeak'];
  for (const key of keys) {
    const value = limits?.[key];
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`力限 ${key} 必须是正数。`);
  }
  return Object.freeze({ assemblyPeak: limits.assemblyPeak, halfPeak: limits.halfPeak, fullPeak: limits.fullPeak });
}

export function crossMembers(over) {
  if (!Number.isFinite(over)) throw new RangeError('AD 标称超长必须是数值。');
  return CROSS_BAR_IDS.map(id => ({
    id, a: id[0], b: id[1], area: 1, modulus,
    offset: id === 'AD' ? over : 0, // overlength only changes AD stress-free length
  }));
}

export function peakAbs(bars) {
  return bars.reduce((peak, bar) => Math.max(peak, Math.abs(bar.axial)), 0);
}

/**
 * One analysis of the same cross frame.
 * @param {number} over AD nominal overlength (one of AD_STOCK)
 * @param {0|1|2} step actual load档: 0 = zero external, 1 = half D(3,-4), 2 = full D(6,-8)
 * @param {number|null} bLockX if set, the receiving station prescribes u_Bx to this measured value
 */
export function analyzeCross({ over, step = 0, bLockX = null }) {
  if (!Object.hasOwn(LOAD_AT_D, step)) throw new RangeError('实际载档只能是 0、1 或 2。');
  const load = LOAD_AT_D[step];
  const prescribed = bLockX === null || bLockX === undefined ? {} : { [B_X_DOF]: bLockX };
  const reading = analyzeFrame({
    nodes, fixities, members: crossMembers(over),
    loads: { D: [load[0], load[1]] }, prescribed,
  });
  return {
    ...reading,
    step,
    load: [load[0], load[1]],
    bLockX: bLockX === null || bLockX === undefined ? null : bLockX,
    peak: peakAbs(reading.bars),
  };
}

export function gateFor(peak, limit) {
  return Object.freeze({ limit, peak, margin: limit - peak, pass: peak <= limit + 1e-9 });
}

export function evaluateChoice(over, limits = DEFAULT_LIMITS) {
  const lim = validateLimits(limits);
  const stock = AD_STOCK.find(item => Math.abs(item.over - over) < 1e-12) ?? { tag: `AD/${over}`, over };
  const zero = analyzeCross({ over, step: 0 });
  const half = analyzeCross({ over, step: 1 });
  const full = analyzeCross({ over, step: 2 });
  const gates = Object.freeze({
    assembly: gateFor(zero.peak, lim.assemblyPeak),
    half: gateFor(half.peak, lim.halfPeak),
    full: gateFor(full.peak, lim.fullPeak),
  });
  return Object.freeze({
    tag: stock.tag, over: stock.over, zero, half, full, gates,
    feasible: gates.assembly.pass && gates.half.pass && gates.full.pass,
  });
}

export function evaluateStock(limits = DEFAULT_LIMITS) {
  return AD_STOCK.map(stock => evaluateChoice(stock.over, limits));
}

// ---------------------------------------------------------------------------
// Evidence snapshots (plain JSON-safe data retained inside saveable records)
// ---------------------------------------------------------------------------

export function readingEvidence(reading) {
  return {
    step: reading.step,
    load: [...reading.load],
    bLockX: reading.bLockX ?? null,
    peak: reading.peak,
    bars: reading.bars.map(bar => ({
      id: bar.id, a: bar.a, b: bar.b, area: bar.area, length: bar.length,
      stiffness: bar.stiffness, offset: bar.offset,
      nominalStretch: bar.nominalStretch, elongation: bar.elongation,
      axial: bar.axial, stress: bar.stress,
      kind: bar.axial === 0 ? 'zero' : bar.axial > 0 ? 'tension' : 'compression',
    })),
    reactions: {
      A: [...reading.reactions.A], B: [...reading.reactions.B],
      C: [...reading.reactions.C], D: [...reading.reactions.D],
    },
    displacements: {
      A: [...reading.displacements.A], B: [...reading.displacements.B],
      C: [...reading.displacements.C], D: [...reading.displacements.D],
    },
  };
}

function stableStringify(value) {
  const sort = input => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.keys(input).sort().map(key => [key, sort(input[key])]));
    }
    return input;
  };
  return JSON.stringify(sort(value));
}

export function fingerprint(value) {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
}

export function makeRecordId(prefix) {
  const rand = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID().slice(0, 8)
    : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

// ---------------------------------------------------------------------------
// Independent specimen record: one real AD tag + one actual load history
// ---------------------------------------------------------------------------

export function createSpecimen({ tag, over, limits = DEFAULT_LIMITS, id, createdAt } = {}) {
  const stock = AD_STOCK.find(item => item.tag === tag && (over === undefined || Math.abs(item.over - over) < 1e-12))
    ?? AD_STOCK.find(item => Math.abs(item.over - over) < 1e-12);
  if (!stock) throw new RangeError('必须从现场五根标称超长 AD 中采用一根真实装配件。');
  const lim = validateLimits(limits);
  const ad = Object.freeze({ tag: stock.tag, over: stock.over });
  const now = createdAt ?? new Date().toISOString();
  const specimen = {
    schema: CROSS_SCHEMA,
    kind: 'specimen',
    id: id ?? makeRecordId('SP'),
    order: CROSS_ORDER,
    createdAt: now,
    limits: lim,
    ad, // AD 实领标 + 标称超长：该试件的原料身份，复开后不可更换
    steps: 0,
    readings: [readingEvidence(analyzeCross({ over: ad.over, step: 0 })), null, null],
    reinspections: [],
  };
  return Object.freeze(specimen);
}

/** Advance one actual load档 on the SAME specimen; material never changes. */
export function advanceSpecimen(specimen) {
  if (!specimen || specimen.schema !== CROSS_SCHEMA) throw new RangeError('不是交叉撑试件记录。');
  if (specimen.steps >= 2) return specimen; // third push is a no-op, like the original bench
  const next = specimen.steps + 1;
  const readings = specimen.readings.map((entry, index) =>
    index === next ? readingEvidence(analyzeCross({ over: specimen.ad.over, step: next })) : entry);
  return Object.freeze({ ...specimen, steps: next, readings });
}

export function attachReinspection(specimen, record) {
  if (!specimen || specimen.schema !== CROSS_SCHEMA) throw new RangeError('复验只能挂到交叉撑试件。');
  if (!record || record.schema !== REINSPECT_SCHEMA || record.parentId !== specimen.id) {
    throw new RangeError('复验记录与试件不匹配。');
  }
  return Object.freeze({ ...specimen, reinspections: [...specimen.reinspections, record] });
}

// ---------------------------------------------------------------------------
// Independent receiving-station re-inspection with measured B horizontal lock
// ---------------------------------------------------------------------------

/** Accepts the raw form value; missing/non-numeric input is rejected (no back-signing). */
export function parseMeasuredBX(raw) {
  if (raw === null || raw === undefined) throw new RangeError('缺测 B 水平实位，不能补签。');
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new RangeError('B 水平实位不是合法数值，不能补签。');
    return raw;
  }
  const text = String(raw).trim();
  if (text === '') throw new RangeError('缺测 B 水平实位，不能补签。');
  const value = Number(text);
  if (!Number.isFinite(value)) throw new RangeError(`不合法的 B 水平实位“${text}”，不能补签。`);
  return value;
}

export function assertLegalLockPosition(bx) {
  if (bx < B_LOCK_RANGE.min || bx > B_LOCK_RANGE.max) {
    throw new RangeError(`B 实测水平锁位 ${bx} 超出夹具合法量程 [${B_LOCK_RANGE.min}, ${B_LOCK_RANGE.max}]，不能补签。`);
  }
}

/**
 * Append one independent receiving-station re-inspection to a full-load specimen.
 * The original A x/y and B y supports stay; B x is now held at the MEASURED lock
 * position. Every force/reaction is recomputed under the new support condition.
 */
export function createReinspection(specimen, measuredBX, { id, createdAt } = {}) {
  if (!specimen || specimen.schema !== CROSS_SCHEMA) throw new RangeError('复验必须挂在交叉撑试件上。');
  if (specimen.steps !== 2) throw new RangeError('接收工位复验只追加到已完成半载与满载的同一原件。');
  const bx = parseMeasuredBX(measuredBX);
  assertLegalLockPosition(bx);
  const reading = analyzeCross({ over: specimen.ad.over, step: 2, bLockX: bx });
  const gate = gateFor(reading.peak, specimen.limits.fullPeak);
  const originalFull = specimen.readings[2] ?? readingEvidence(analyzeCross({ over: specimen.ad.over, step: 2 }));
  return Object.freeze({
    schema: REINSPECT_SCHEMA,
    kind: 'reinspection',
    id: id ?? makeRecordId('RI'),
    station: 'receive-b-horizontal-lock',
    parentId: specimen.id,
    parentFingerprint: fingerprint({
      id: specimen.id, ad: specimen.ad, limits: specimen.limits,
      steps: specimen.steps, readings: specimen.readings,
    }),
    createdAt: createdAt ?? new Date().toISOString(),
    ad: { ...specimen.ad },
    limits: { ...specimen.limits },
    measured: {
      dof: 'Bx', name: 'B 实测水平锁位', value: bx,
      unit: 'length', reference: '小位移约定下相对原 B 座 (4,0) 的水平实位 u_Bx',
    },
    load: { at: 'D', vector: [6, -8], step: 2 },
    reading: readingEvidence(reading),
    originalProof: originalFull, // 原满载工位证据随复验件独立保留
    peak: reading.peak,
    gate,
    verdict: gate.pass ? 'pass' : 'fail',
  });
}

export const verdictText = verdict => verdict === 'pass' ? '接收合格' : '接收不合格';
