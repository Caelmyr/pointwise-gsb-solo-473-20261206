// 工位④：从同一已完工 WO-BC-BD 换两张独立套卡（L=3 收 / L=5 退），
// 缺读数待补；台账持久化；防错（原杆长误用、正拉误读）可在页面复核。
import {buildSleeveCard, validateSleeveCard, loadSleeveLedger, upsertSleeveCard,
  sectionMomentOfInertia, eulerCriticalLoad} from './sleeve.mjs';
import {loadLedger} from './workorder.mjs';
import {readFrame} from './bench.mjs';
import {h, $, fetchJson, downloadText, fmt, errorList} from './ui-dom.mjs';

let sources = [];      // 可选工单（canonical + 本机台账）
let cards = [];        // 当前展示的套卡（canonical + 本机台账）
let selectedCardId = null;

function sourceById(id) {
  return sources.find(w => w.woId === id) ?? null;
}

function renderSourceSelect(selectedId) {
  const select = $('#sl-source');
  select.replaceChildren();
  for (const wo of sources) {
    const label = `${wo.woId} · ${wo.frame?.config?.layout}${wo.frame?.config?.heavy ? `+${wo.frame.config.heavy}` : ''} · ${wo.execution?.status ?? ''}`;
    select.append(h('option', {value: wo.woId}, label));
  }
  const want = selectedId ?? (sources.some(w => w.woId === 'WO-BC-BD') ? 'WO-BC-BD' : sources[0]?.woId);
  if (want) select.value = want;
  renderSourceReadout();
}

function renderSourceReadout() {
  const wo = sourceById($('#sl-source').value);
  const host = $('#sl-source-readouts');
  host.replaceChildren();
  if (!wo) {
    host.append(h('dd', {style: 'text-align:left;color:#60666a'}, '没有可用完工工单；请先在补强工单站采纳并签认 BD 工单（随档已带 WO-BC-BD）。'));
    return;
  }
  const reading = readFrame({config: wo.frame.config, steps: 2});
  const bc = reading.calculation.bars.find(b => b.id === 'BC');
  const I = sectionMomentOfInertia(bc.area);
  const rows = [
    ['来源工单', wo.woId],
    ['完整配置', `${wo.frame.config.layout} / heavy=${wo.frame.config.heavy || '无'}（两档满载 steps=2）`],
    ['D 实际负载', reading.load.map(x => fmt(x, 2)).join(', ')],
    ['BC 真实轴力 N', `${fmt(bc.axial, 4)}（负=受压）`],
    ['BC 截面 / 杆长', `A=${bc.area} 实圆杆；两支座间原杆长 L_BC=${fmt(bc.length, 2)}（不进欧拉公式）`],
    ['截面惯性矩 I=A²/(4π)', fmt(I, 8)],
    ['E', String(bc.modulus)],
  ];
  for (const [k, v] of rows) host.append(h('dt', null, k), h('dd', null, v));
  $('#sl-source-note').textContent =
    `来源记录：${wo.woId}（${wo.execution?.signoffs?.length ?? 0} 条签认）。套卡判定全部从该完整配置重算 BC 轴力，不接受手填压力。`;
}

function calcCells(ev) {
  const cells = [
    ['实际轴力 N_BC', ev.signedAxial !== undefined ? `${fmt(ev.signedAxial, 4)}（压）` : '—'],
    ['实际压力 |N|', ev.compressionPressure !== undefined ? fmt(ev.compressionPressure, 4) : '—'],
    ['面积 A', String(ev.area ?? '—')],
    ['I=A²/(4π)', ev.momentInertia !== undefined ? fmt(ev.momentInertia, 8) : '—'],
    ['E', String(ev.modulus ?? 100)],
    ['实测 L_eff', ev.effectiveLength !== undefined ? fmt(ev.effectiveLength, 3) : '缺读数'],
    ['原杆长 L_BC', ev.barLength !== undefined && ev.barLength !== null ? fmt(ev.barLength, 2) : '—'],
    ['P_cr=π²EI/L_eff²', ev.criticalLoad !== undefined ? fmt(ev.criticalLoad, 6) : '—'],
    ['压力/临界', ev.utilization !== undefined ? fmt(ev.utilization, 4) : '—'],
    ['临界余量', ev.margin !== undefined ? fmt(ev.margin, 4) : '—'],
  ];
  return h('div', {class: 'calc-grid'}, cells.map(([k, v]) =>
    h('div', {class: 'calc-cell'}, h('span', {class: 'k'}, k), h('span', {class: 'v'}, v))));
}

function renderEvaluation(ev, {cardId = null, invalid = null} = {}) {
  const box = $('#sl-result');
  const verdictClass = invalid ? 'verdict-invalid'
    : ev.status === 'accept' ? 'verdict-accept'
    : ev.status === 'reject' ? 'verdict-reject'
    : ev.status === 'pending' ? 'verdict-pending' : '';
  box.className = `sleeve-result ${verdictClass}`;
  box.dataset.testid = 'sl-result-body';
  box.replaceChildren();

  if (invalid) {
    box.append(
      h('div', {class: 'verdict-banner'}, h('span', {class: 'big'}, '⛔'), h('strong', null, '卡片校验无效：判定不可采信')),
      errorList(invalid.errors),
      h('p', {class: 'trap-note'}, '防错要点：BC 在 WO-BC-BD 满载下重算轴力恒为 −7.5（受压）。把压力写成正拉 +7.5 会被误归入“拉杆免判”，与同工单重算不符，必须能被看出来并拒收该卡。'));
    return;
  }

  const bannerText = ev.status === 'accept' ? `收 · 无失稳风险（${ev.verdict}）`
    : ev.status === 'reject' ? `退 · 有失稳风险（${ev.verdict}）`
    : ev.status === 'pending' ? '待补 · 缺套卡实测长度'
    : `${ev.verdict ?? '免判'}`;
  const bannerColor = ev.status === 'accept' ? '#21612b' : ev.status === 'reject' ? '#93301c' : '#8a5d12';
  box.append(
    h('div', {class: 'verdict-banner', dataset: {testid: 'sl-verdict'}},
      h('span', {class: 'big', style: `color:${bannerColor}`}, ev.status === 'accept' ? '✓' : ev.status === 'reject' ? '✗' : '?'),
      h('strong', {style: `color:${bannerColor}`}, bannerText),
      cardId ? h('span', {class: 'tag skip'}, cardId) : null),
    calcCells(ev),
    h('p', null, ev.note ?? ''));

  if (ev.geometricLengthMisuseChangesVerdict) {
    box.append(h('div', {class: 'trap-note'},
      `⚠ 防错对照：本卡实测 L_eff=${fmt(ev.effectiveLength, 2)}，判定用 P_cr=${fmt(ev.criticalLoad, 4)}。` +
      `若误用 B–C 两支座间原杆长 ${fmt(ev.barLength, 2)} 代入，会得到 P_cr=${fmt(ev.geometricLengthCritical, 4)}（=π），` +
      `把“收”错判成“退”。页面与卡片均只采用套卡实测等效长度。`));
  } else if (ev.geometricLengthCritical !== null && ev.geometricLengthCritical !== undefined) {
    box.append(h('div', {class: 'trap-note ok'},
      `对照：若误用原杆长 ${fmt(ev.barLength, 2)}，P_cr=${fmt(ev.geometricLengthCritical, 4)}；本卡以实测 L_eff=${fmt(ev.effectiveLength, 2)} 为准。`));
  }
}

function cardSummary(card) {
  const cls = card.status === 'accept' ? 'accept' : card.status === 'reject' ? 'reject' : card.status === 'pending' ? 'pending' : 'skip';
  return h('article', {class: `sleeve-card-item ${selectedCardId === card.cardId ? 'selected' : ''}`,
    dataset: {cardId: card.cardId, testid: `sleeve-card-${card.cardId}`},
    onclick: () => { selectedCardId = card.cardId; renderCardList(); renderEvaluation(card, {cardId: card.cardId}); }},
    h('div', {class: 'sc-head'},
      h('span', {class: 'sc-id'}, card.cardId),
      h('span', {class: `tag ${cls}`, dataset: {testid: `card-verdict-${card.cardId}`}}, card.verdict ?? card.status)),
    h('div', {class: 'sc-meta'},
      `来源 ${card.source?.workOrderId ?? '?'} · BC N=${card.signedAxial !== undefined ? fmt(card.signedAxial, 3) : '—'}（压）· A=${card.area ?? '—'}`,
      `L_eff=${card.effectiveLength ?? '缺'} · P_cr=${card.criticalLoad !== undefined ? fmt(card.criticalLoad, 4) : '—'}`),
    h('div', {class: 'sc-actions'},
      h('button', {onclick: event => { event.stopPropagation(); selectedCardId = card.cardId; renderCardList(); renderEvaluation(card, {cardId: card.cardId}); }}, '复核判定'),
      h('button', {onclick: event => { event.stopPropagation(); downloadText(JSON.stringify(card, null, 2), `${card.cardId}.json`); }}, '下载卡 JSON')));
}

function renderCardList() {
  const host = $('#sl-cards');
  host.replaceChildren();
  if (!cards.length) host.append(h('p', {class: 'empty-note'}, '还没有套卡。'));
  for (const card of cards) host.append(cardSummary(card));
}

function upsertCard(card) {
  upsertSleeveCard(card);
  const local = loadSleeveLedger();
  const canonicalIds = new Set(cards.filter(c => c.__canonical).map(c => c.cardId));
  cards = [
    ...cards.filter(c => c.cardId !== card.cardId && c.__canonical),
    ...local.map(c => ({...c, __local: true})),
  ];
  // 保留尚未入台账的临时卡（一般不会）
  if (!cards.some(c => c.cardId === card.cardId)) cards.unshift(card);
  selectedCardId = card.cardId;
  renderCardList();
  renderEvaluation(card, {cardId: card.cardId});
}

function issueCard(lengthValue, {demoTrap = false} = {}) {
  const wo = sourceById($('#sl-source').value);
  if (!wo) return;
  if (demoTrap) {
    const good = buildSleeveCard({cardId: 'TRAP-TEMP', workOrder: wo, effectiveLength: 3});
    const tampered = JSON.parse(JSON.stringify(good));
    tampered.cardId = `SC-TRAP-SIGN-${Date.now()}`;
    tampered.signedAxial = 7.5;            // 错把受压写成正拉
    tampered.compressionPressure = 7.5;
    tampered.status = 'skipped-tension';
    tampered.verdict = '拉杆免判';
    const checked = validateSleeveCard(tampered, wo);
    renderEvaluation(good, {cardId: '正确 L=3 对照'});
    const trapBox = h('div', {class: 'sleeve-result verdict-invalid', style: 'margin-top:10px'},
      h('div', {class: 'verdict-banner'}, h('span', {class: 'big'}, '⛔'), h('strong', null, '错填正拉的卡片被校验拒绝')),
      errorList(checked.errors));
    $('#sl-result').append(trapBox);
    return;
  }
  const isMissing = lengthValue === null || lengthValue === undefined || lengthValue === '';
  const tag = isMissing ? 'MISSING' : `L${String(lengthValue).replace('.', '_')}`;
  const card = buildSleeveCard({
    cardId: `SC-${wo.woId}-${tag}-live-${Date.now().toString(36)}`,
    workOrder: wo,
    effectiveLength: lengthValue === '' ? '' : Number(lengthValue),
  });
  const checked = validateSleeveCard(card, wo);
  if (!checked.ok && card.status !== 'pending') {
    renderEvaluation(card, {invalid: checked});
    return;
  }
  upsertCard(card);
}

export function initSleeve() {
  const select = $('#sl-source');
  select.addEventListener('change', renderSourceReadout);
  $('#sl-evaluate').addEventListener('click', () => {
    const wo = sourceById(select.value);
    if (!wo) return;
    const value = $('#sl-length').value;
    const card = buildSleeveCard({cardId: 'REVIEW', workOrder: wo, effectiveLength: value === '' ? '' : Number(value)});
    renderEvaluation(card);
  });
  $('#sl-issue-l3').addEventListener('click', () => { $('#sl-length').value = '3'; issueCard(3); });
  $('#sl-issue-l5').addEventListener('click', () => { $('#sl-length').value = '5'; issueCard(5); });
  $('#sl-issue-missing').addEventListener('click', () => { $('#sl-length').value = ''; issueCard(''); });
  $('#sl-trap').addEventListener('click', () => issueCard('', {demoTrap: true}));

  // 装载随档工单与套卡 + 本机台账
  Promise.all([
    fetchJson('deliverables/manifest.json').catch(() => null),
  ]).then(async ([manifest]) => {
    const woPaths = manifest?.workOrders ?? ['work-orders/WO-BC-BD.json', 'work-orders/WO-BC-BC.json'];
    const cardPaths = manifest?.sleeveCards ?? ['sleeves/SC-WO-BC-BD-L3.json', 'sleeves/SC-WO-BC-BD-L5.json', 'sleeves/SC-WO-BC-BD-MISSING.json'];
    const [canonicalWos, canonicalCards] = await Promise.all([
      Promise.all(woPaths.map(p => fetchJson(`deliverables/${p}`).catch(() => null))).then(rs => rs.filter(Boolean)),
      Promise.all(cardPaths.map(p => fetchJson(`deliverables/${p}`).catch(() => null))).then(rs => rs.filter(Boolean)),
    ]);
    const localWos = loadLedger().filter(w => w?.frame?.config?.layout === 'BC' && w.execution?.steps === 2);
    const localCards = loadSleeveLedger();
    sources = [...canonicalWos, ...localWos.filter(w => !canonicalWos.some(c => c.woId === w.woId))];
    cards = [
      ...canonicalCards.map(c => ({...c, __canonical: true})),
      ...localCards.map(c => ({...c, __local: true})),
    ];
    renderSourceSelect('WO-BC-BD');
    renderCardList();
    // 默认复核 L=3，让页面打开即展示“收”的完整判定
    const defaultCard = canonicalCards.find(c => c.cardId === 'SC-WO-BC-BD-L3') ?? cards[0];
    if (defaultCard) { selectedCardId = defaultCard.cardId; renderCardList(); renderEvaluation(defaultCard, {cardId: defaultCard.cardId}); }
  });

  window.addEventListener('rivet:workorders-changed', () => {
    const localWos = loadLedger().filter(w => w?.frame?.config?.layout === 'BC' && w.execution?.steps === 2);
    for (const wo of localWos) if (!sources.some(s => s.woId === wo.woId)) sources.push(wo);
    renderSourceSelect($('#sl-source').value);
  });
}

// 供自动化/自检调用的轻量钩子（不影响页面）。
export {sectionMomentOfInertia, eulerCriticalLoad};
