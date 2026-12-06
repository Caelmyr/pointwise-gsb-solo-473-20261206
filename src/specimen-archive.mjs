import {
  AD_STOCK, CROSS_SCHEMA, REINSPECT_SCHEMA,
  analyzeCross, readingEvidence, validateLimits,
} from './cross.mjs';

const MAX_RECORD_LENGTH = 200000;
const FORCE_TOL = 1e-7;

export function saveSpecimen(specimen) {
  return `${JSON.stringify(specimen, null, 2)}\n`;
}

export function saveReinspection(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

function parseJsonRecord(text) {
  if (typeof text !== 'string' || text.length > MAX_RECORD_LENGTH) {
    throw new RangeError('记录文件缺失或过大。');
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new RangeError('记录不是合法 JSON。');
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new RangeError('记录结构无效。');
  }
  return record;
}

function assertRealAd(ad) {
  if (!ad || typeof ad.tag !== 'string' || !Number.isFinite(ad.over)) {
    throw new RangeError('记录缺少 AD 实领标。');
  }
  const real = AD_STOCK.some(stock => stock.tag === ad.tag && Math.abs(stock.over - ad.over) < 1e-12);
  if (!real) throw new RangeError(`记录中的 AD 领标 ${ad.tag} 不是现场五根原料之一，不能作为原料复开。`);
}

function assertEvidenceMatches(stored, live) {
  if (!stored || !Array.isArray(stored.bars) || stored.bars.length !== live.bars.length) {
    throw new RangeError('杆证据缺失或杆数不符。');
  }
  const liveById = new Map(live.bars.map(bar => [bar.id, bar]));
  for (const storedBar of stored.bars) {
    const liveBar = liveById.get(storedBar.id);
    if (!liveBar || Math.abs(storedBar.axial - liveBar.axial) > FORCE_TOL) {
      throw new RangeError(`杆 ${storedBar?.id} 的有符号轴力证据与当前力学复算不一致。`);
    }
  }
  for (const node of ['A', 'B']) {
    for (let component = 0; component < 2; component++) {
      const a = stored.reactions?.[node]?.[component];
      const b = live.reactions[node][component];
      if (!Number.isFinite(a) || Math.abs(a - b) > FORCE_TOL) {
        throw new RangeError(`${node} 支座反力证据与复算不一致。`);
      }
    }
  }
}

export function validateReinspectionRecord(record, parent = null) {
  if (record?.schema !== REINSPECT_SCHEMA) throw new RangeError('不是接收工位复验记录。');
  if (typeof record.id !== 'string' || !record.id) throw new RangeError('复验记录缺少编号。');
  if (!record.measured || !Number.isFinite(record.measured.value)) {
    throw new RangeError('复验记录缺少实测 B 水平锁位，不能复开补签。');
  }
  assertRealAd(record.ad);
  validateLimits(record.limits);
  const live = readingEvidence(analyzeCross({
    over: record.ad.over, step: 2, bLockX: record.measured.value,
  }));
  assertEvidenceMatches(record.reading, live);
  const expectPass = live.peak <= record.limits.fullPeak + 1e-9;
  const expectedVerdict = expectPass ? 'pass' : 'fail';
  if (record.verdict !== expectedVerdict || record.gate?.pass !== expectPass) {
    throw new RangeError('复验签收结论与实测证据不符。');
  }
  if (record.originalProof) {
    const originalLive = readingEvidence(analyzeCross({ over: record.ad.over, step: 2 }));
    assertEvidenceMatches(record.originalProof, originalLive);
  }
  if (parent && record.parentId !== parent.id) {
    throw new RangeError('复验记录不属于该试件。');
  }
  return record;
}

/** Open and verify an independent specimen record. The AD material is locked to the file. */
export function openSpecimen(text) {
  const record = parseJsonRecord(text);
  if (record.schema !== CROSS_SCHEMA) throw new RangeError('不是交叉撑试件记录。');
  if (record.kind !== 'specimen' || typeof record.id !== 'string' || !record.id) {
    throw new RangeError('试件记录缺少独立编号。');
  }
  if (![0, 1, 2].includes(record.steps)) throw new RangeError('试件实际载档非法。');
  assertRealAd(record.ad);
  validateLimits(record.limits);
  if (!Array.isArray(record.readings) || record.readings.length !== 3) {
    throw new RangeError('试件缺少各载档证据。');
  }
  for (let step = 0; step <= record.steps; step++) {
    if (!record.readings[step]) throw new RangeError(`试件缺少第 ${step} 档证据。`);
    assertEvidenceMatches(record.readings[step], readingEvidence(analyzeCross({
      over: record.ad.over, step,
    })));
  }
  for (let step = record.steps + 1; step < 3; step++) {
    if (record.readings[step] !== null) throw new RangeError('试件保留了尚未实际施加的载档。');
  }
  if (!Array.isArray(record.reinspections)) throw new RangeError('试件复验清单无效。');
  for (const recheck of record.reinspections) validateReinspectionRecord(recheck, record);
  return record;
}

/** Open and verify one standalone re-inspection file (independently reopenable). */
export function openReinspection(text) {
  return validateReinspectionRecord(parseJsonRecord(text));
}

/** Route either cross work-order record kind from one file picker. */
export function openCrossRecord(text) {
  const probe = parseJsonRecord(text);
  if (probe.schema === REINSPECT_SCHEMA) return openReinspection(text);
  if (probe.schema === CROSS_SCHEMA) return openSpecimen(text);
  throw new RangeError('无法识别的工单记录（旧 AD/BC 存档请使用原工作台的 Open frame）。');
}
