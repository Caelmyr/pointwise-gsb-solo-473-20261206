// 原件接收核验：核对真实拓扑、实际负载、脚反力与各杆轴力符号。
// 脚图（反力）AD/BC 可以逐像相同，但杆票必须与同一完整配置的重算结果一致；
// 真零杆必须作为带 zero 状态的行存在，缺行/空值按漏读处理。
import {nodes, fixities, memberIds, stockOf, config, loadVector} from './stock.mjs';
import {equilibrate} from './stiffness.mjs';
import {setFrame, loadStep, readFrame} from './bench.mjs';
import {saveFrame, openFrame} from './archive.mjs';
import {barCsv, footPlate} from './records.mjs';

export const ORIGINAL_SCHEMA = 'rivet-frame/original@1';
export const TICKET_SCHEMA = 'rivet-frame/bar-ticket-csv@1';
export const FOOT_EXPECTED = Object.freeze({load:[6,-8], A:[-6,-4.5], B:[0,12.5]});
const FORCE_TOL = 1e-6;

export const clone = value => JSON.parse(JSON.stringify(value));
const r9 = value => (Math.abs(value) < 5e-10 ? 0 : Number(value.toFixed(9)));
const near = (a, b, tol = FORCE_TOL) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const vecNear = (a, b, tol = FORCE_TOL) => Array.isArray(a) && Array.isArray(b) &&
  a.length === b.length && a.every((v, i) => near(v, b[i], tol));

export function fullBenchState(layout) {
  return loadStep(loadStep(setFrame(layout, '')));
}

// 从同一完整配置（layout + 全载两档）权威重算，不依赖收到的杆票。
export function recomputeOriginal(layout) {
  if (!['AD', 'BC'].includes(layout)) throw new RangeError('Only the AD or BC original bench can be received.');
  const state = fullBenchState(layout);
  const reading = readFrame(state);
  return {state, reading, calc: reading.calculation, foot: footPlate(reading)};
}

export function kindOf(axial) {
  if (Math.abs(axial) < 1e-10) return 'zero';
  return axial > 0 ? 'tension' : 'compression';
}

// 把页面/按钮导出的 Bar CSV 文本解析回行（字段内无逗号）。
export function parseTicketCsv(text) {
  if (typeof text !== 'string') throw new Error('Ticket CSV is missing.');
  const lines = text.trimEnd().split('\n');
  if (lines.length < 2) throw new Error('Ticket CSV has no rows.');
  const header = lines[0].split(',');
  return lines.slice(1).map(line => {
    const cells = line.split(',');
    const row = {};
    header.forEach((key, i) => { row[key] = cells[i]; });
    row.id = row.bar; // 杆票首列之后的 bar 列即杆号，统一成 id
    for (const key of ['steps', 'area']) row[key] = Number(row[key]);
    for (const key of ['fx', 'fy', 'length', 'stretch', 'axial', 'stress']) {
      if (row[key] !== undefined) row[key] = Number(row[key]);
    }
    return row;
  });
}

// 构造一份完整的“原件包”：几何/约束/拓扑 + 实际负载 + 原脚板 + 原杆票 + 班档。
export function buildOriginalPackage(layout, {issuedAt = '2026-12-05'} = {}) {
  const {reading, calc, foot} = recomputeOriginal(layout);
  const csv = barCsv(reading);
  return {
    schema: ORIGINAL_SCHEMA,
    kind: 'original-bench',
    layout,
    title: `Rivet Frame 原台原件 · ${layout} 斜撑 · D 点实载 (6,-8)`,
    issuedAt,
    geometry: {nodes: clone(nodes), fixities: clone(fixities)},
    topology: {
      memberIds: memberIds(layout),
      members: calc.bars.map(bar => ({
        id: bar.id, a: bar.a, b: bar.b, area: bar.area, modulus: bar.modulus, length: bar.length,
      })),
      diagonal: layout,
    },
    load: {node: 'D', vector: [...loadVector], steps: 2, applied: clone(reading.load)},
    foot: clone(foot),
    ticket: {
      schema: TICKET_SCHEMA,
      csv,
      rows: calc.bars.map(bar => ({
        id: bar.id, a: bar.a, b: bar.b, area: bar.area, length: r9(bar.length),
        axial: r9(bar.axial), stress: r9(bar.stress), kind: kindOf(bar.axial),
      })),
    },
    archive: JSON.parse(saveFrame(fullBenchState(layout))),
  };
}

function check(id, label, pass, detail, extra = {}) {
  return {id, label, status: pass === true ? 'pass' : pass === 'missing' ? 'missing' : 'fail', pass: pass === true, ...detail, ...extra};
}

// 核验一个原件包。返回 status: accepted / rejected / pending（材料不齐=待补）。
export function verifyOriginal(pkg) {
  const checks = [];
  const missingSections = [];
  const errors = [];
  if (!pkg || typeof pkg !== 'object') {
    return {status: 'rejected', ok: false, checks: [check('package', '原件可解析', false, {detail: '空文件或不是 JSON 对象'})], errors: ['Unreadable original package.'], missing: []};
  }

  const schemaOk = pkg.schema === ORIGINAL_SCHEMA;
  checks.push(check('schema', '原件格式为 rivet-frame/original@1', schemaOk,
    {expected: ORIGINAL_SCHEMA, actual: pkg.schema}));
  if (!schemaOk) errors.push('schema mismatch — 不是本台架的原件包，直接拒收');

  const layout = pkg.layout;
  const layoutOk = layout === 'AD' || layout === 'BC';
  checks.push(check('layout', '架型为 AD 或 BC 且斜撑只装一条', layoutOk, {actual: layout}));
  if (!layoutOk) errors.push(`unknown layout ${layout}`);

  // ---- 几何与支座 ----
  const geo = pkg.geometry ?? pkg.scenario;
  const expectedNodes = {A: [0, 0], B: [4, 0], C: [0, 3], D: [4, 3]};
  const nodesOk = !!geo?.nodes && Object.keys(expectedNodes).every(id => vecNear(geo.nodes[id], expectedNodes[id], 1e-12));
  checks.push(check('geometry-nodes', '四点坐标 A(0,0) B(4,0) C(0,3) D(4,3)', nodesOk,
    {expected: expectedNodes, actual: geo?.nodes ?? null}));
  if (!nodesOk) errors.push('node coordinates differ');

  const expectedFix = {A: [true, true], B: [false, true], C: [false, false], D: [false, false]};
  const fix = geo?.fixities;
  const fixOk = !!fix && Object.keys(expectedFix).every(id =>
    Array.isArray(fix[id]) && fix[id].length === 2 && fix[id][0] === expectedFix[id][0] && fix[id][1] === expectedFix[id][1]);
  checks.push(check('fixities', 'A 锁两向、B 只锁竖向、C/D 自由', fixOk,
    {expected: expectedFix, actual: fix ?? null}));
  if (!fixOk) errors.push('support fixities differ');

  // ---- 真实拓扑 ----
  const topo = pkg.topology;
  const expectedIds = layoutOk ? memberIds(layout) : null;
  const receivedMembers = Array.isArray(topo?.members) ? topo.members : null;
  let topologyOk = false;
  let topologyDetail = {expected: expectedIds, actual: topo?.memberIds ?? null};
  if (!receivedMembers) {
    checks.push(check('topology-members', '五根杆（底/顶/左右直杆 + 一条斜撑）', 'missing',
      {detail: '缺少 topology.members，拓扑无法核对'}));
    missingSections.push('topology.members');
  } else if (!layoutOk) {
    checks.push(check('topology-members', '五根杆（底/顶/左右直杆 + 一条斜撑）', false, {detail: '架型未知，无法核拓扑'}));
  } else {
    const ids = receivedMembers.map(m => m?.id);
    const idSet = new Set(ids);
    const sameIds = ids.length === expectedIds.length && expectedIds.every(id => idSet.has(id)) && idSet.size === ids.length;
    const straights = ['AB', 'AC', 'BD', 'CD'].every(id => idSet.has(id));
    const diagId = layout;
    const diag = receivedMembers.find(m => m?.id === diagId);
    const otherDiag = layout === 'AD' ? 'BC' : 'AD';
    const noOtherDiag = !idSet.has(otherDiag);
    const endpointsOk = receivedMembers.every(m => {
      const want = m.id;
      const pair = want.split('');
      return m.a === pair[0] && m.b === pair[1] && !!nodes[m.a] && !!nodes[m.b];
    });
    const sectionsOk = receivedMembers.every(m => near(m.area ?? 1, 1, 1e-12) && near(m.modulus ?? 100, 100, 1e-9));
    topologyOk = sameIds && straights && !!diag && noOtherDiag && endpointsOk && sectionsOk;
    topologyDetail = {
      expected: expectedIds, actual: ids,
      diagonal: diag ? {id: diag.id, a: diag.a, b: diag.b} : null,
      otherDiagonalPresent: idSet.has(otherDiag),
    };
    checks.push(check('topology', `真实拓扑：四根直杆 + 仅 ${layout} 一条斜撑（无 ${otherDiag}）`, topologyOk, topologyDetail));
    if (!topologyOk) errors.push('topology mismatch (wrong/missing/swapped diagonal or member)');
  }

  // ---- 实际负载 ----
  const load = pkg.load;
  let loadOk = false;
  if (!load) {
    checks.push(check('load', 'D 点实加 (6,-8) 且手柄两档到满载', 'missing', {detail: '缺少 load 记录'}));
    missingSections.push('load');
  } else {
    const stepsOk = load.steps === 2;
    const vectorOk = vecNear(load.vector, [6, -8], 1e-12) && load.node === 'D';
    const appliedOk = !load.applied || vecNear(load.applied, [6, -8], 1e-9);
    loadOk = stepsOk && vectorOk && appliedOk;
    checks.push(check('load', '实际负载 D=(6,-8)，steps=2（两档真实加载）', loadOk,
      {expected: {node: 'D', vector: [6, -8], steps: 2}, actual: load}));
    if (!loadOk) errors.push('actual load differs');
  }

  // ---- 从完整配置重算（权威） ----
  let recomputed = null;
  let recomputeOk = false;
  if (layoutOk) {
    try {
      recomputed = recomputeOriginal(layout);
      recomputeOk = true;
    } catch (err) {
      checks.push(check('recompute', '同一完整配置可正常求解', false, {detail: String(err?.message ?? err)}));
      errors.push('recompute failed');
    }
  }

  // ---- 原脚反力图数据 ----
  const foot = pkg.foot;
  let footOk = false;
  if (!foot) {
    checks.push(check('foot', '原脚反力图读数', 'missing', {detail: '缺少 foot 板读数'}));
    missingSections.push('foot');
  } else if (recomputed) {
    const aOk = vecNear(foot.A, FOOT_EXPECTED.A, 1e-6) && vecNear(recomputed.foot.A, FOOT_EXPECTED.A, 1e-9);
    const bOk = vecNear(foot.B, FOOT_EXPECTED.B, 1e-6) && vecNear(recomputed.foot.B, FOOT_EXPECTED.B, 1e-9);
    const lOk = vecNear(foot.load, FOOT_EXPECTED.load, 1e-6);
    footOk = aOk && bOk && lOk;
    checks.push(check('foot', '脚反力：左脚 A=(-6,-4.5)，右脚 B=(0,12.5)', footOk,
      {expected: FOOT_EXPECTED, actual: foot, recomputed: recomputed.foot}));
    if (!footOk) errors.push('foot reactions differ');
  }

  // ---- 原杆票：逐杆核对符号与真值，零杆不得缺读 ----
  const ticket = pkg.ticket;
  let ticketRows = null;
  if (ticket?.rows) ticketRows = ticket.rows;
  else if (ticket?.csv) {
    try { ticketRows = parseTicketCsv(ticket.csv); } catch (err) {
      checks.push(check('ticket-csv', '杆票 CSV 可解析', false, {detail: String(err?.message ?? err)}));
    }
  }
  let ticketOk = false;
  if (!ticketRows) {
    checks.push(check('ticket', '原杆票（每杆一行，含真零杆）', 'missing', {detail: '缺少杆票 rows/csv，无法核杆力'}));
    missingSections.push('ticket');
  } else if (recomputed) {
    const calcBars = recomputed.calc.bars;
    const byId = new Map(ticketRows.map(r => [r.id, r]));
    const rowIds = ticketRows.map(r => r.id);
    const idsMatch = rowIds.length === calcBars.length && calcBars.every(b => byId.has(b.id));
    const forceDetails = calcBars.map(bar => {
      const row = byId.get(bar.id);
      if (!row) return {id: bar.id, state: 'missing-row', expected: bar.axial};
      if (row.axial === null || row.axial === undefined || row.axial === '' || Number.isNaN(Number(row.axial))) {
        return {id: bar.id, state: 'missing-reading', expected: bar.axial, actual: row.axial};
      }
      const actual = Number(row.axial);
      const valueOk = near(actual, bar.axial, FORCE_TOL);
      const expectedKind = kindOf(bar.axial);
      const signOk = expectedKind === 'zero' ? Math.abs(actual) < 5e-7 :
        (expectedKind === 'tension' ? actual > 0 : actual < 0);
      const endpointOk = row.a === bar.a && row.b === bar.b;
      return {id: bar.id, state: valueOk && signOk && endpointOk ? 'match' : 'mismatch',
        expected: bar.axial, actual, expectedKind, ticketKind: row.kind ?? kindOf(actual), endpointOk};
    });
    const missingRows = forceDetails.filter(d => d.state === 'missing-row');
    const missingReadings = forceDetails.filter(d => d.state === 'missing-reading');
    const mismatches = forceDetails.filter(d => d.state === 'mismatch');
    const zeroBars = calcBars.filter(b => kindOf(b.axial) === 'zero').map(b => b.id);
    const zeroRowsOk = zeroBars.every(id => {
      const d = forceDetails.find(x => x.id === id);
      return d && d.state === 'match';
    });
    ticketOk = idsMatch && missingRows.length === 0 && missingReadings.length === 0 &&
      mismatches.length === 0 && zeroRowsOk;
    checks.push(check('ticket-forces',
      `杆票轴力与重算一致且符号正确（含真零杆 ${zeroBars.join(',') || '无'}）`, ticketOk,
      {rows: forceDetails, zeroBars, swappedTicketSuspect: mismatches.some(d => Math.abs(d.expected) > 1 && Math.abs(d.actual) > 1 && Math.sign(d.expected) !== Math.sign(d.actual))}));
    if (!ticketOk) {
      errors.push('bar ticket does not match the recomputed forces of this complete configuration');
      // 票已收到但缺行/空值/串架：属于核验不通过（拒收），不是“未接件待补”。
    }

    // 斜撑身份与符号的硬性核对（换票最容易在这里露馅）。
    const diagBar = calcBars.find(b => b.id === layout);
    const diagRow = byId.get(layout);
    const diagSignExpected = layout === 'AD' ? 7.5 : -7.5;
    const diagOk = !!diagRow && near(Number(diagRow.axial), diagSignExpected, FORCE_TOL) &&
      near(diagBar.axial, diagSignExpected, 1e-9) &&
      diagRow.a === layout[0] && diagRow.b === layout[1];
    checks.push(check('diagonal-sign',
      `${layout} 斜撑真实${layout === 'AD' ? '受拉 +7.5' : '受压 −7.5'}，端点 ${layout[0]}-${layout[1]}`, diagOk,
      {expected: diagSignExpected, ticketActual: diagRow?.axial ?? null, recomputed: diagBar.axial}));
    if (!diagOk) errors.push(`diagonal ${layout} force/sign/identity mismatch`);
  }

  // ---- 班档（存档事件） ----
  let archiveOk = false;
  if (!pkg.archive) {
    checks.push(check('archive', '班档 frame.json（saveFrame 格式）', 'missing', {detail: '缺少 archive'}));
    missingSections.push('archive');
  } else {
    try {
      const reopened = openFrame(typeof pkg.archive === 'string' ? pkg.archive : JSON.stringify(pkg.archive));
      archiveOk = reopened.config.layout === layout && reopened.steps === 2;
      checks.push(check('archive', '班档可重开且为同架满载两档', archiveOk,
        {actual: {layout: reopened.config.layout, heavy: reopened.config.heavy, steps: reopened.steps}}));
      if (!archiveOk) errors.push('archive does not replay to this full bench');
    } catch (err) {
      checks.push(check('archive', '班档 frame.json（saveFrame 格式）', false, {detail: String(err?.message ?? err)}));
      errors.push('archive unreadable');
    }
  }

  // 判定分级：
  //  - 格式/架型错误或任何“已收到但数值/拓扑/杆票不符”的硬检查失败 -> rejected（拒收/换票）；
  //  - 格式正确但整段原件缺失（没接完整原件）-> pending（待补）；
  //  - 全部通过 -> accepted。
  const hardFailed = checks.some(c => c.status === 'fail');
  const status = !schemaOk || !layoutOk || hardFailed
    ? 'rejected'
    : (missingSections.length > 0 ? 'pending' : 'accepted');
  return {
    status, ok: status === 'accepted', layout: layout ?? null,
    checks, errors, missing: [...new Set(missingSections)],
    foot: recomputed?.foot ?? pkg.foot ?? null,
    recomputed: recomputed ? {
      load: recomputed.reading.load,
      reactions: recomputed.calc.reactions,
      bars: recomputed.calc.bars.map(b => ({id: b.id, axial: r9(b.axial), stress: r9(b.stress), kind: kindOf(b.axial)})),
      work: r9(recomputed.calc.work),
      material: r9(recomputed.calc.material),
    } : null,
  };
}

// 同步小助手：archive.mjs 无依赖，静态导入即可。

export function footSignature(foot) {
  const f = foot ?? {};
  return JSON.stringify({load: f.load, A: f.A, B: f.B});
}

// 同时接收 AD/BC 两件：脚板必须逐像/逐数相同；两件都必须各自通过；
// 并且把 AD 架配上 BC 杆票的换票件必须被拒（由 verifyOriginal 本身保证）。
export function verifyPair(adPackage, bcPackage) {
  const ad = verifyOriginal(adPackage);
  const bc = verifyOriginal(bcPackage);
  const adFoot = ad.foot ?? adPackage?.foot ?? null;
  const bcFoot = bc.foot ?? bcPackage?.foot ?? null;
  const footIdentical = !!adFoot && !!bcFoot && footSignature(adFoot) === footSignature(bcFoot);
  return {
    ad, bc, footIdentical,
    bothAccepted: ad.status === 'accepted' && bc.status === 'accepted',
    complete: ad.status !== 'pending' && bc.status !== 'pending',
    summary: {
      ad: ad.status, bc: bc.status, footIdentical,
      adDiagonal: ad.recomputed?.bars.find(b => b.id === 'AD')?.axial ?? null,
      bcDiagonal: bc.recomputed?.bars.find(b => b.id === 'BC')?.axial ?? null,
    },
  };
}
