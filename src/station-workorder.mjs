// 工位③：BC 补强工单比较、采纳、两档实际加载、班档存档/重开、签认台账。
import {comparisonReport, stateToWorkOrder, validateWorkOrder, newWorkOrderId,
  loadLedger, upsertLedger, WO_SCHEMA} from './workorder.mjs';
import {readFrame, setFrame, loadStep} from './bench.mjs';
import {saveFrame, openFrame} from './archive.mjs';
import {h, $, fetchJson, downloadText, readFileText, fmt, verdictTag} from './ui-dom.mjs';

const STAGE_LABEL = {
  adopt: '采纳工单', 'half-saved-reopened': '半载存档并重开', 'half-loaded': '第一档半载',
  completed: '签认完工', alternative: '备选装法留档',
};

let report = comparisonReport('BC');
let desk = null; // {id, issuedAt, layout, heavy, state, signoffs, reopened}
let canonicalWos = [];

function optionLabel(r) {
  return r.heavy ? `BC 架 · 加粗 ${r.heavy}` : 'BC 架 · 全部原截面';
}

function limitTags(r) {
  const cOk = r.compliance <= 7.6 + 1e-9;
  const sOk = r.maxAbsStress <= 9 + 1e-9;
  return h('span', {class: 'line', style: 'gap:4px'},
    h('span', {class: `tag ${cOk ? 'pass' : 'fail'}`, title: `柔度限值 7.6`}, `C ${cOk ? '≤7.6 ✓' : '>7.6 ✗'}`),
    h('span', {class: `tag ${sOk ? 'pass' : 'fail'}`, title: '应力限值 9'}, `σ ${sOk ? '≤9 ✓' : '>9 ✗'}`));
}

function judgmentTag(r) {
  if (r.frontier) {
    return h('span', {class: `tag ${r.role === 'compliance-min' ? 'frontier-c' : 'frontier-m'}`,
      title: '帕累托非支配装法'},
      r.role === 'material-min' ? '省料最优（非支配）'
        : r.role === 'compliance-min' ? '柔度最优（非支配）'
        : r.role === 'both-min' ? '两项均最优' : '非支配');
  }
  if (r.dominatedBy?.length) {
    return h('span', {class: 'tag dominated', title: `被 ${r.dominatedBy.join(',')} 在材量与柔度上同时压住`},
      `被 ${r.dominatedBy.join('/')} 两项压住`);
  }
  if (!r.feasible) {
    return h('span', {class: 'tag infeasible', title: r.violations.map(v => v.label).join('；')}, '不满足限值');
  }
  return h('span', {class: 'tag skip'}, '可行');
}

function renderTable() {
  const tbody = $('#wo-rows');
  tbody.replaceChildren();
  for (const r of report.rows) {
    const selected = desk && desk.layout === r.layout && (desk.heavy || '') === (r.heavy || '');
    const cls = [
      selected ? 'row-selected' : '',
      r.dominatedBy?.length ? 'row-dominated' : '',
      !r.feasible ? 'row-infeasible' : '',
    ].join(' ');
    const adoptBtn = h('button', {
      class: r.feasible ? 'primary' : 'warn',
      dataset: {testid: `adopt-${r.heavy ?? 'stock'}`},
      onclick: () => adopt(r.layout, r.heavy ?? ''),
    }, r.heavy ? `采纳加粗 ${r.heavy}` : '采纳原截面');
    const tr = h('tr', {class: cls, dataset: {heavy: r.heavy ?? 'stock', testid: `wo-row-${r.heavy ?? 'stock'}`}},
      h('td', null, h('strong', null, optionLabel(r))),
      h('td', null, r.heavy ? `${r.heavy}（A=2）` : '—'),
      h('td', {class: 'num', dataset: {testid: `m-${r.heavy ?? 'stock'}`}}, fmt(r.material, 2)),
      h('td', {class: 'num', dataset: {testid: `c-${r.heavy ?? 'stock'}`}}, fmt(r.compliance, 5)),
      h('td', {class: 'num', title: `与 F·u 差 ${r.complianceIdentityError.toExponential(2)}`}, fmt(r.complianceByBars, 5) + ' ✓'),
      h('td', {class: 'num'}, `${fmt(r.maxAbsStress, 3)}（${r.maxStressBar}）`),
      h('td', null, limitTags(r)),
      h('td', null, judgmentTag(r)),
      h('td', null, adoptBtn));
    tbody.append(tr);
  }
}

function choiceCard(r, kind) {
  if (!r) return null;
  const cMargin = 7.6 - r.compliance;
  const sMargin = 9 - r.maxAbsStress;
  return h('article', {class: `choice-card choice-${kind === 'material' ? 'm' : 'c'}`, dataset: {testid: `choice-${r.heavy}`}},
    h('div', {class: 'line', style: 'justify-content:space-between'},
      h('h3', null, r.heavy ? `只加粗 ${r.heavy} 一根` : '不换粗杆'),
      h('span', {class: 'role'}, kind === 'material' ? '所选 · 尽量省料' : '另一可做装法 · 尽量减小柔度')),
    h('div', {class: 'metric-grid'},
      h('div', {class: 'metric'}, h('span', {class: 'k'}, '实材量 M=ΣL·A'), h('span', {class: 'v', dataset: {testid: `choice-m-${r.heavy}`}}, fmt(r.material, 2))),
      h('div', {class: 'metric'}, h('span', {class: 'k'}, '满载柔度 C'), h('span', {class: 'v', dataset: {testid: `choice-c-${r.heavy}`}}, fmt(r.compliance, 5))),
      h('div', {class: 'metric'}, h('span', {class: 'k'}, '最大 |σ|'), h('span', {class: 'v'}, `${fmt(r.maxAbsStress, 3)} / 9`)),
      h('div', {class: 'metric'}, h('span', {class: 'k'}, '柔度余量 7.6−C'), h('span', {class: 'v'}, fmt(cMargin, 4)))),
    h('p', {class: 'limit-line'},
      `限值核对：C=${fmt(r.compliance, 5)} ${cMargin >= 0 ? '≤' : '>'} 7.6（余量 ${fmt(cMargin, 4)}）；` +
      `max|σ|=${fmt(r.maxAbsStress, 3)} ${sMargin >= 0 ? '≤' : '>'} 9（${r.maxStressBar}，余量 ${fmt(sMargin, 3)}）。`),
    h('button', {class: 'primary', dataset: {testid: `choice-adopt-${r.heavy}`}, onclick: () => adopt(r.layout, r.heavy ?? '')},
      kind === 'material' ? '采纳所选 BD 工单并上手柄' : `采纳备选 ${r.heavy} 工单`));
}

function renderChoices() {
  const host = $('#wo-choice-cards');
  host.replaceChildren(
    choiceCard(report.materialChoice, 'material'),
    choiceCard(report.complianceChoice, 'compliance'));
}

function setDeskControls(enabled) {
  for (const id of ['wo-advance', 'wo-save', 'wo-open', 'wo-sign', 'wo-export']) {
    $(`#${id}`).disabled = !enabled;
  }
}

function renderDesk() {
  const idEl = $('#wo-desk-id');
  const statusEl = $('#wo-desk-status');
  if (!desk) {
    idEl.textContent = '尚未采纳工单';
    statusEl.className = 'badge';
    statusEl.textContent = '—';
    $('#wo-desk-config').textContent = '—';
    $('#wo-step').textContent = '0 / 2';
    $('#wo-load').textContent = '0, 0';
    $('#wo-material').textContent = '—';
    $('#wo-work').textContent = '—';
    $('#wo-bc-force').textContent = '—';
    $('#wo-signoffs').replaceChildren();
    setDeskControls(false);
    renderTable();
    return;
  }
  const reading = readFrame(desk.state);
  const calc = reading.calculation;
  const bc = calc.bars.find(b => b.id === 'BC');
  idEl.textContent = desk.id + (desk.canonical ? '（随档记录）' : desk.signed ? '（已签认）' : '（本机台面）');
  const status = desk.state.steps === 2 ? (desk.signed ? 'completed' : 'full-ready-sign')
    : desk.state.steps === 1 ? 'half-loaded' : 'adopted';
  statusEl.className = `badge ${status === 'full-ready-sign' ? 'adopted' : status}`;
  statusEl.textContent = status === 'completed' ? '已完工签认'
    : status === 'full-ready-sign' ? '满载完成 · 待签认'
    : status === 'half-loaded' ? '半载（可存档重开）' : '已采纳 · 待第一档';
  $('#wo-desk-config').textContent = `${desk.layout} · 粗杆 ${desk.heavy || '无（全部 A=1）'}`;
  $('#wo-step').textContent = `${desk.state.steps} / 2`;
  $('#wo-load').textContent = reading.load.map(x => fmt(x, 2)).join(', ');
  $('#wo-material').textContent = `${fmt(calc.material, 2)}（M=ΣL·A）`;
  $('#wo-work').textContent = `${fmt(calc.work, 5)}（F·u=ΣN²L/EA）`;
  $('#wo-bc-force').textContent = `${fmt(bc.axial, 4)} ${bc.axial < 0 ? '（压）' : bc.axial > 0 ? '（拉）' : '（零）'}`;
  $('#wo-advance').disabled = desk.state.steps >= 2;
  $('#wo-sign').disabled = desk.state.steps < 2;
  for (const id of ['wo-save', 'wo-open', 'wo-export']) $(`#${id}`).disabled = false;
  renderSignoffs();
  renderTable();
}

function renderSignoffs() {
  const host = $('#wo-signoffs');
  host.replaceChildren();
  const list = desk?.signoffs ?? [];
  if (!list.length) {
    host.append(h('p', {class: 'hint'}, '签认记录将在采纳、半载存档重开与完工签认后列在这里，并写入工单 JSON 与本机台账。'));
    return;
  }
  for (const s of list) {
    host.append(h('div', {class: 'signoff'},
      h('span', {class: 'so-id'}, s.id ?? s.stage),
      h('span', null, `[${STAGE_LABEL[s.stage] ?? s.stage}] ${s.at ? new Date(s.at).toLocaleString('zh-CN') : ''} ${s.note ?? s.decision ?? ''}`)));
  }
}

function adopt(layout, heavy = '', options = {}) {
  const state = options.state ?? setFrame(layout, heavy);
  desk = {
    id: options.id ?? newWorkOrderId(layout, heavy || ''),
    issuedAt: options.issuedAt ?? new Date().toISOString(),
    layout, heavy, state,
    signoffs: options.signoffs ?? [],
    reopened: !!options.reopened,
    canonical: !!options.canonical,
    signed: options.signed ?? false,
  };
  renderDesk();
  const hint = $('#wo-desk-hint');
  hint.textContent = `工单 ${desk.id} 已建立（${layout}${heavy ? ` + 粗杆 ${heavy}` : ' 原截面'}）。请点“应用下一半加载”走真实手柄第一档。`;
}

function currentWoRecord() {
  return stateToWorkOrder({
    id: desk.id, layout: desk.layout, heavy: desk.heavy, steps: desk.state.steps,
    issuedAt: desk.issuedAt, signoffs: desk.signoffs,
  });
}

function ledgerItem(wo, {canonical = false} = {}) {
  const r = wo.results ?? wo.decision?.selected ?? {};
  const status = wo.execution?.status ?? 'adopted';
  const openBtn = h('button', {dataset: {testid: `ledger-open-${wo.woId}`},
    onclick: () => openWoRecord(wo)}, '台面打开');
  const dlBtn = h('button', {onclick: () => downloadText(JSON.stringify(wo, null, 2), `${wo.woId}.json`)}, '下载 JSON');
  return h('div', {class: 'ledger-item', dataset: {woId: wo.woId}},
    h('div', {class: 'li-head'},
      h('span', {class: 'li-id'}, wo.woId),
      verdictTag(status)),
    h('div', {class: 'li-meta'},
      `${wo.frame?.config?.layout ?? '?'} · 粗杆 ${wo.frame?.config?.heavy || '无'} · 档数 ${wo.execution?.steps ?? '?'}；` +
      `M=${fmt(r.material, 2)}，C=${fmt(r.compliance, 5)}，max|σ|=${fmt(r.maxAbsStress, 3)}；签认 ${wo.execution?.signoffs?.length ?? 0} 条`),
    h('div', {class: 'li-actions'}, openBtn, dlBtn,
      canonical ? h('a', {
        class: 'ledger-link', href: `deliverables/work-orders/${wo.woId}.json`,
        target: '_blank', rel: 'noopener',
      }, '原件链接') : null));
}

function renderCanonical() {
  const host = $('#wo-canonical-list');
  host.replaceChildren();
  if (!canonicalWos.length) host.append(h('p', {class: 'empty-note'}, '随档工单未找到（先运行 node scripts/build_artifacts.mjs）。'));
  for (const wo of canonicalWos) host.append(ledgerItem(wo, {canonical: true}));
}

function renderLedger() {
  const host = $('#wo-ledger');
  const list = loadLedger();
  host.replaceChildren();
  if (!list.length) host.append(h('p', {class: 'empty-note'}, '本机还没有签认过的工单；在执行台完成两档并“签认完工”后会保存在这里。'));
  for (const wo of list) host.append(ledgerItem(wo));
}

function openWoRecord(wo) {
  let state = setFrame(wo.frame.config.layout, wo.frame.config.heavy ?? '');
  for (let i = 0; i < (wo.execution?.steps ?? 0); i++) state = loadStep(state);
  desk = {
    id: wo.woId, issuedAt: wo.issuedAt ?? new Date().toISOString(),
    layout: wo.frame.config.layout, heavy: wo.frame.config.heavy ?? '',
    state, signoffs: wo.execution?.signoffs ?? [],
    reopened: false, canonical: true, signed: wo.execution?.status === 'completed',
  };
  renderDesk();
  $('#wo-desk-hint').textContent = `已找回随档/台账工单 ${wo.woId}：配置与 ${state.steps} 档实际加载记录已还原，可复核全部读数与签认。`;
}

export function initWorkOrder() {
  renderTable();
  renderChoices();
  renderDesk();
  renderLedger();

  $('#wo-advance').addEventListener('click', () => {
    if (!desk) return;
    desk.state = loadStep(desk.state);
    if (desk.state.steps === 1) desk.signoffs = desk.signoffs.filter(s => s.stage !== 'half-loaded');
    renderDesk();
    if (desk.state.steps === 1) {
      $('#wo-desk-hint').textContent = '第一档半载已完成：负载 [3,-4]。可点“存档当前班档”下载 frame.json，用“重开班档”（或首页 Open frame）重开，再点本手柄到满载。';
    } else {
      $('#wo-desk-hint').textContent = '第二档已到满载 [6,-8]。请核对限值后点“签认完工”，工单 JSON 将写入本机台账并下载留档。';
    }
  });

  $('#wo-save').addEventListener('click', () => {
    if (!desk) return;
    downloadText(saveFrame(desk.state), `frame-${desk.id}-step${desk.state.steps}.json`, 'application/json');
    $('#wo-desk-hint').textContent = `班档已导出：frame-${desk.id}-step${desk.state.steps}.json（schema rivet-frame/load@1，可被 Open frame 原样重开）。`;
  });

  $('#wo-open').addEventListener('change', async event => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      const opened = openFrame(await readFileText(file));
      if (desk && desk.layout === opened.config.layout && (desk.heavy || '') === (opened.config.heavy || '')) {
        desk.state = opened;
        desk.reopened = true;
        if (!desk.signoffs.some(s => s.stage === 'half-saved-reopened')) {
          desk.signoffs.push({id: `SIGN-${desk.id}-HALF-REOPEN`, stage: 'half-saved-reopened', at: new Date().toISOString(),
            note: `半载班档 ${file.name} 已重开，档数=${opened.steps}，继续使用同一加载手柄。`});
        }
      } else {
        adopt(opened.config.layout, opened.config.heavy ?? '', {state: opened, reopened: true});
        $('#wo-desk-hint').textContent = `重开的班档属于另一布局/粗杆（${opened.config.layout}/${opened.config.heavy || '无'}），已据此建立新工单 ${desk.id}。`;
        return;
      }
      renderDesk();
      $('#wo-desk-hint').textContent = `班档重开成功：${opened.config.layout}${opened.config.heavy ? ` + ${opened.config.heavy}` : ''}，实际档数 ${opened.steps}。`;
    } catch {
      $('#wo-desk-hint').textContent = '班档无法打开：只接受 rivet-frame/load@1 且事件合法的 frame.json。';
    }
  });

  $('#wo-sign').addEventListener('click', () => {
    if (!desk || desk.state.steps !== 2) return;
    const reading = readFrame(desk.state);
    const calc = reading.calculation;
    const maxBar = calc.bars.reduce((w, b) => Math.abs(b.stress) > Math.abs(w.stress) ? b : w, calc.bars[0]);
    desk.signoffs = [
      {id: `SIGN-${desk.id}-ADOPT`, stage: 'adopt', at: desk.issuedAt, by: 'Rivet Frame 补强工单台',
        decision: `${desk.layout} 架采纳装法：${desk.heavy ? `只加粗 ${desk.heavy} 一根 A=2 圆杆` : '原截面'}`},
      ...(desk.state.steps >= 1 ? [{id: `SIGN-${desk.id}-HALF`, stage: 'half-loaded', at: new Date().toISOString(),
        load: [3, -4], note: desk.reopened ? '半载已存档并经 Open frame 重开' : '两档手柄的第一档半载'}] : []),
      {id: `SIGN-${desk.id}-COMPLETE`, stage: 'completed', at: new Date().toISOString(), by: '实际加载手柄第二档',
        load: [6, -8],
        readings: {material: calc.material, compliance: calc.work, maxAbsStress: Math.abs(maxBar.stress), maxStressBar: maxBar.id},
        note: `满载 C=${calc.work.toFixed(5)}，M=${calc.material.toFixed(2)}，max|σ|=${Math.abs(maxBar.stress).toFixed(3)}（${maxBar.id}）。`},
    ];
    const wo = currentWoRecord();
    const checked = validateWorkOrder(wo);
    if (!checked.ok) {
      $('#wo-desk-hint').textContent = `签认被拒：${checked.errors.join('；')}`;
      return;
    }
    desk.signed = true;
    upsertLedger(wo);
    downloadText(JSON.stringify(wo, null, 2), `${desk.id}.json`);
    renderLedger();
    renderDesk();
    $('#wo-desk-hint').textContent = `✓ 工单 ${desk.id} 已签认完工并写入本机台账，工单 JSON 已下载；切换到“套卡复核”可接收该完工架。`;
    window.dispatchEvent(new CustomEvent('rivet:workorders-changed'));
  });

  $('#wo-export').addEventListener('click', () => {
    if (!desk) return;
    downloadText(JSON.stringify(currentWoRecord(), null, 2), `${desk.id}.json`);
  });

  // 随档 canonical 工单
  fetchJson('deliverables/manifest.json').then(manifest =>
    Promise.all(manifest.workOrders.map(p => fetchJson(`deliverables/${p}`)))).then(wos => {
      canonicalWos = wos;
      renderCanonical();
    }).catch(() => { renderCanonical(); });

  window.addEventListener('rivet:tab', event => {
    if (event.detail?.name === 'wo') renderLedger();
  });
}

export {WO_SCHEMA};
