// 侧向保护套复核：对同一已完工 BC 补强工单（只加粗 BD）的受压杆 BC 做欧拉失稳判定。
// 套卡给“实测等效无支撑长度” L_eff；欧拉临界压力 Pcr = π² E I / L_eff²；
// 实圆杆截面惯性矩 I = A²/(4π)。
// 关键防错：
//  * 欧拉长度只许用套卡实测等效长度，不能用 B-C 两支座间的原杆几何长 5；
//  * BC 的轴力是负的（受压 -7.5），判定用压力绝对值；把压力写成正拉会落入“拉杆免判”，
//    与同工单重算不符的卡片必须被 validateSleeveCard 判为符号造假/错填；
//  * 缺套读数 -> pending（待补），不得猜长度。
import {readFrame} from './bench.mjs';

export const SLEEVE_SCHEMA = 'rivet-frame/sleeve-card@1';
export const SLEEVE_LEDGER_KEY = 'rivet-frame:sleeve-cards:v1';
export const COMPRESSION_BAR = 'BC';

export function sectionMomentOfInertia(area) {
  if (!Number.isFinite(area) || area <= 0) throw new RangeError('Circular bar area must be positive.');
  return (area * area) / (4 * Math.PI);
}

export function eulerCriticalLoad({modulus = 100, momentInertia, effectiveLength}) {
  if (!Number.isFinite(momentInertia) || momentInertia <= 0) throw new RangeError('I must be positive.');
  if (!Number.isFinite(effectiveLength) || effectiveLength <= 0) {
    throw new RangeError('Measured effective unsupported length must be a positive number.');
  }
  return (Math.PI ** 2 * modulus * momentInertia) / (effectiveLength ** 2);
}

const clean = value => (Math.abs(value) < 1e-10 ? 0 : value);

// 纯判定核心：输入一根杆的真实轴力/截面与套卡实测长度。
export function checkCompressionBar(bar, effectiveLength) {
  const {id, axial, area, modulus = 100, length: barLength} = bar;
  const missing = effectiveLength === null || effectiveLength === undefined ||
    effectiveLength === '' || (typeof effectiveLength === 'string' && effectiveLength.trim() === '');
  if (missing) {
    // 缺的只是套卡实测长度；来源杆的真实压力与截面仍要随卡留档，临界值留空待补。
    let I = null;
    try { I = sectionMomentOfInertia(area); } catch { I = null; }
    return {
      schema: SLEEVE_SCHEMA, status: 'pending', verdict: '待补',
      reason: 'missing-effective-length', barId: id,
      signedAxial: Number.isFinite(axial) ? clean(axial) : undefined,
      compressionPressure: Number.isFinite(axial) && axial < 0 ? clean(Math.abs(axial)) : undefined,
      area, modulus, momentInertia: I ?? undefined,
      barLength: Number.isFinite(barLength) ? barLength : null,
      effectiveLength: undefined, criticalLoad: undefined,
      note: '套卡未给实测等效无支撑长度，先待补读数，不得用原杆长代替；实际压力与截面已从同一工单重算留档。',
    };
  }
  const Leff = Number(effectiveLength);
  if (!Number.isFinite(Leff) || Leff <= 0) {
    return {schema: SLEEVE_SCHEMA, status: 'pending', verdict: '待补', reason: 'bad-effective-length', barId: id,
      note: `等效长度读数无效：${effectiveLength}`};
  }

  const I = sectionMomentOfInertia(area);
  const Pcr = eulerCriticalLoad({modulus, momentInertia: I, effectiveLength: Leff});
  // 对照：若误用两座之间的原杆几何长度，会得到什么（仅作防错展示，不参与判定）。
  const geometricCritical = Number.isFinite(barLength) && barLength > 0
    ? eulerCriticalLoad({modulus, momentInertia: I, effectiveLength: barLength}) : null;

  if (axial > 1e-10) {
    return {
      schema: SLEEVE_SCHEMA, status: 'skipped-tension', verdict: '拉杆免判',
      barId: id, signedAxial: clean(axial), area, momentInertia: I, modulus,
      barLength: barLength ?? null, effectiveLength: Leff, criticalLoad: Pcr,
      note: `${id} 为拉杆（N=+${clean(axial).toFixed(4)}），无需按受压杆做欧拉失稳判定。`,
    };
  }
  if (Math.abs(axial) <= 1e-10) {
    return {
      schema: SLEEVE_SCHEMA, status: 'no-compression', verdict: '零杆免判',
      barId: id, signedAxial: 0, area, momentInertia: I, modulus,
      barLength: barLength ?? null, effectiveLength: Leff, criticalLoad: Pcr,
      note: `${id} 为真零力杆，无受压失稳问题。`,
    };
  }

  const pressure = Math.abs(axial); // 真实压力取负轴力的绝对值
  const ratio = pressure / Pcr;
  const risk = pressure >= Pcr - 1e-12; // 达到临界即不允许收
  return {
    schema: SLEEVE_SCHEMA,
    status: risk ? 'reject' : 'accept',
    verdict: risk ? '退' : '收',
    barId: id,
    signedAxial: clean(axial),          // 必须是负数（压）
    compressionPressure: clean(pressure), // 实际压力（正量）
    area,
    section: 'solid-round',
    momentInertia: clean(I),
    modulus,
    barLength: barLength ?? null,        // BC 两支座间原杆长 = 5，仅展示
    effectiveLength: Leff,               // 套卡实测等效长度（唯一欧拉长度）
    criticalLoad: clean(Pcr),
    geometricLengthCritical: geometricCritical === null ? null : clean(geometricCritical),
    geometricLengthMisuseChangesVerdict: geometricCritical !== null &&
      ((pressure >= Pcr - 1e-12) !== (pressure >= geometricCritical - 1e-12)),
    utilization: clean(ratio),
    margin: clean(Pcr - pressure),
    note: risk
      ? `实际压力 ${pressure.toFixed(4)} ≥ 欧拉临界 ${Pcr.toFixed(4)}（L_eff=${Leff}），有失稳风险，套卡退回。`
      : `实际压力 ${pressure.toFixed(4)} < 欧拉临界 ${Pcr.toFixed(4)}（L_eff=${Leff}），无失稳风险，套卡收。`,
  };
}

// 从一张已完工工单的完整配置重算 BC 真实轴力，再出套卡判定。
export function evaluateForWorkOrder(workOrder, {barId = COMPRESSION_BAR, effectiveLength} = {}) {
  const config = workOrder?.frame?.config;
  if (!config) throw new RangeError('Work order has no frame.config.');
  const reading = readFrame({config, steps: 2}); // 真满载两档
  const bar = reading.calculation.bars.find(b => b.id === barId);
  if (!bar) throw new RangeError(`Bar ${barId} is not in this work order's topology.`);
  const result = checkCompressionBar(
    {id: bar.id, axial: bar.axial, area: bar.area, modulus: bar.modulus, length: bar.length},
    effectiveLength);
  return {
    ...result,
    source: {
      workOrderId: workOrder.woId,
      workOrderSchema: workOrder.schema,
      config: {...config},
      steps: 2,
      load: reading.load.map(clean),
      barRecomputed: {axial: clean(bar.axial), area: bar.area, length: bar.length, stress: clean(bar.stress)},
    },
  };
}

export function buildSleeveCard({cardId, workOrder, barId = COMPRESSION_BAR, effectiveLength, issuedAt = '2026-12-05'}) {
  const evaluation = evaluateForWorkOrder(workOrder, {barId, effectiveLength});
  return {
    ...evaluation,
    cardId,
    kind: 'lateral-protection-sleeve-card',
    issuedAt,
    // 判定依据的可复核公式
    formula: {
      euler: 'P_cr = pi^2 * E * I / L_eff^2',
      roundI: 'I = A^2 / (4*pi)',
      lengthUsed: 'effectiveLength (measured on the sleeve card)',
      lengthNotUsed: 'barLength between B and C (geometric original length 5)',
    },
  };
}

// 复核一张（可能被手改/错填的）套卡：重算来源工单并比对关键量与判定一致性。
export function validateSleeveCard(card, workOrder = null) {
  const errors = [];
  if (card?.schema !== SLEEVE_SCHEMA) errors.push('sleeve-card schema mismatch');
  if (!card?.cardId) errors.push('cardId missing');
  const wo = workOrder ?? null;
  let authoritative = null;
  if (wo) {
    try {
      authoritative = evaluateForWorkOrder(wo, {barId: card.barId ?? COMPRESSION_BAR, effectiveLength: card.effectiveLength});
    } catch (err) { errors.push(`source work order unreadable: ${err.message}`); }
  } else if (card.source?.config) {
    try {
      authoritative = evaluateForWorkOrder({woId: card.source.workOrderId, schema: card.source.workOrderSchema, frame: {config: card.source.config}},
        {barId: card.barId ?? COMPRESSION_BAR, effectiveLength: card.effectiveLength});
    } catch (err) { errors.push(`card source config unreadable: ${err.message}`); }
  }

  if (authoritative) {
    if (card.status === 'pending') {
      if (authoritative.status !== 'pending') errors.push('card marked pending but a readable sleeve length was supplied');
    } else {
      if (Math.abs(card.signedAxial - authoritative.signedAxial) > 1e-6) {
        errors.push(`pressure sign/value tampered: card N=${card.signedAxial} but same work order recomputes N=${authoritative.signedAxial} (BC must be compression negative)`);
      }
      if (Math.abs(card.compressionPressure - authoritative.compressionPressure) > 1e-6) {
        errors.push('compression pressure does not match recomputation');
      }
      if (Math.abs(card.criticalLoad - authoritative.criticalLoad) > 1e-6) {
        errors.push(`critical load ${card.criticalLoad} != recomputed ${authoritative.criticalLoad}`);
      }
      if (Math.abs(card.momentInertia - authoritative.momentInertia) > 1e-9) errors.push('section I does not match A=1 solid round bar formula');
      if (card.verdict !== authoritative.verdict) errors.push(`verdict ${card.verdict} != recomputed ${authoritative.verdict}`);
      // 用原杆长而非实测长度会在 L_eff=3 时把收误判成退。
      if (card.effectiveLength && card.barLength && Math.abs(card.effectiveLength - card.barLength) > 1e-9 &&
          Math.abs(card.criticalLoad - eulerCriticalLoad({modulus: card.modulus, momentInertia: card.momentInertia, effectiveLength: card.barLength})) < 1e-6) {
        errors.push('Euler critical used the geometric bar length instead of the measured effective length');
      }
    }
  }
  return {ok: errors.length === 0, errors, authoritative};
}

export function loadSleeveLedger(key = SLEEVE_LEDGER_KEY) {
  try {
    const raw = globalThis.localStorage?.getItem?.(key);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
export function saveSleeveLedger(cards, key = SLEEVE_LEDGER_KEY) {
  try { globalThis.localStorage?.setItem?.(key, JSON.stringify(cards)); } catch { /* ignore */ }
}
export function upsertSleeveCard(card, key = SLEEVE_LEDGER_KEY) {
  const list = loadSleeveLedger(key);
  const i = list.findIndex(c => c.cardId === card.cardId);
  if (i >= 0) list[i] = card; else list.unshift(card);
  saveSleeveLedger(list, key);
  return list;
}
