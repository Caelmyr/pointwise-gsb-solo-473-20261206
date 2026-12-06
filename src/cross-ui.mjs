import {
  AD_STOCK, DEFAULT_LIMITS, B_LOCK_RANGE,
  evaluateStock, analyzeCross, createSpecimen, advanceSpecimen,
  createReinspection, attachReinspection, verdictText,
} from './cross.mjs';
import { openSpecimen, openReinspection, saveSpecimen, saveReinspection } from './specimen-archive.mjs';
import { crossBarCsv } from './cross-records.mjs';
import { drawBoard, downloadText, downloadBlob } from './board.mjs';

const $ = id => document.getElementById(id);
const fmt = (value, digits = 4) => (Math.abs(value) < 5e-10 ? 0 : value).toFixed(digits);
const signed = (value, digits = 4) => {
  const v = Math.abs(value) < 5e-10 ? 0 : value;
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}`;
};
const kindOf = axial => (axial === 0 ? 'zero' : axial > 0 ? 'tension' : 'compression');
const kindLabel = kind => (kind === 'tension' ? '受拉 (+)' : kind === 'compression' ? '受压 (−)' : '零力');
const STEP_LABEL = ['零外力装配', '半载 D(3,−4)', '满载 D(6,−8)'];
const LIMIT_KEY = ['assemblyPeak', 'halfPeak', 'fullPeak'];

const work = {
  limits: { ...DEFAULT_LIMITS },
  selectedTag: 'AD/0.25', // balanced real stock: comfortable margin on both gates
  specimen: null,
  riView: null,
};

function setStatus(text, tone = 'info') {
  const pill = $('x-status');
  pill.textContent = text;
  pill.className = `status-pill${tone === 'error' ? ' error' : tone === 'ok' ? '' : ' info'}`;
}

function td(text, className = '') {
  const cell = document.createElement('td');
  cell.textContent = text;
  if (className) cell.className = className;
  return cell;
}

function sceneFromReading(reading, lockBX = null) {
  return {
    bars: reading.bars.map(bar => ({
      id: bar.id, a: bar.a, b: bar.b, area: bar.area,
      axial: bar.axial, kind: kindOf(bar.axial),
    })),
    plate: { load: reading.load ?? [0, 0], A: reading.reactions.A, B: reading.reactions.B },
    labelForces: true,
    lockBX,
  };
}

function currentMain() {
  if (work.specimen) {
    const specimen = work.specimen;
    return {
      reading: analyzeCross({ over: specimen.ad.over, step: specimen.steps }),
      context: {
        specimenId: specimen.id, adTag: specimen.ad.tag, adOver: specimen.ad.over,
        step: specimen.steps, limits: specimen.limits, locked: true,
      },
    };
  }
  const stock = AD_STOCK.find(item => item.tag === work.selectedTag) ?? AD_STOCK[3];
  return {
    reading: analyzeCross({ over: stock.over, step: 0 }),
    context: {
      specimenId: 'selection-preview', adTag: stock.tag, adOver: stock.over,
      step: 0, limits: work.limits, locked: false,
    },
  };
}

function syncLimitInputs(limits) {
  $('x-lim-assembly').value = limits.assemblyPeak;
  $('x-lim-half').value = limits.halfPeak;
  $('x-lim-full').value = limits.fullPeak;
}

function renderStockTable() {
  const choices = evaluateStock(work.limits);
  const choiceByTag = new Map(choices.map(choice => [choice.tag, choice]));

  const select = $('x-stock-select');
  select.replaceChildren(...AD_STOCK.map(stock =>
    new Option(`${stock.tag}（标称超长 ${stock.over.toFixed(2)}）`, stock.tag)));
  select.value = work.selectedTag;
  select.disabled = Boolean(work.specimen);

  const selected = choiceByTag.get(work.selectedTag) ?? choices[3];
  $('x-selected-hint').textContent = work.specimen
    ? `当前试件原料 ${work.specimen.ad.tag} 已锁定；拆换 AD 请先点“拆换 AD / 新建试件”。`
    : `选中 ${selected.tag}：零外力装配峰值 ${fmt(selected.gates.assembly.peak)}（限 ${fmt(selected.gates.assembly.limit, 2)}），` +
      `半载峰值 ${fmt(selected.gates.half.peak)}，满载峰值 ${fmt(selected.gates.full.peak)}（余量 ${fmt(selected.gates.full.margin)}）` +
      ` → ${selected.feasible ? '在当前力限下确实可行' : '在当前力限下不可行，可改选或收紧 / 放宽力限后再定'}。`;

  const body = $('x-stock-body');
  body.replaceChildren(...choices.map(choice => {
    const row = document.createElement('tr');
    row.className = choice.feasible ? 'feasible' : 'infeasible';

    const radioCell = document.createElement('td');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'x-ad-pick';
    radio.value = choice.tag;
    radio.checked = choice.tag === work.selectedTag;
    radio.disabled = Boolean(work.specimen);
    radio.setAttribute('aria-label', `采用领标 ${choice.tag}，标称超长 ${choice.over}`);
    radio.addEventListener('change', () => {
      work.selectedTag = choice.tag;
      renderAll();
    });
    radioCell.append(radio);

    row.append(
      radioCell,
      td(choice.tag),
      td(choice.over.toFixed(2)),
      td(fmt(choice.gates.assembly.peak)),
      td(fmt(choice.gates.half.peak)),
      td(fmt(choice.gates.full.peak)),
      td(fmt(choice.gates.full.margin)),
      td(choice.feasible ? '可行 ✓' : '不可行 ✗', `row-verdict ${choice.feasible ? 'pass' : 'fail'}`),
    );
    row.addEventListener('click', event => {
      if (work.specimen || event.target.tagName === 'INPUT') return;
      work.selectedTag = choice.tag;
      renderAll();
    });
    return row;
  }));
}

function renderMain() {
  const { reading, context } = currentMain();
  drawBoard($('x-board'), sceneFromReading(reading), $('x-view').value || 'bars');

  const specimen = work.specimen;
  $('x-meta-id').textContent = specimen ? specimen.id : '未建立试件（下方为选料零外力预览）';
  $('x-meta-ad').textContent = `${context.adTag}（标称超长 ${context.adOver.toFixed(2)}）${context.locked ? ' · 原料锁定，不可换料' : ' · 待采用'}`;
  $('x-meta-step').textContent = specimen
    ? `${specimen.steps} / 2 档 — ${STEP_LABEL[specimen.steps]}`
    : '0 / 2 — 零外力装配预览';
  $('x-meta-load').textContent = `(${reading.load[0]}, ${reading.load[1]})`;
  $('x-RA').textContent = `(${fmt(reading.reactions.A[0], 2)}, ${fmt(reading.reactions.A[1], 2)})`;
  $('x-RB').textContent = `(${fmt(reading.reactions.B[0], 2)}, ${fmt(reading.reactions.B[1], 2)})`;
  $('x-u').textContent =
    `B (${fmt(reading.displacements.B[0], 3)}, ${fmt(reading.displacements.B[1], 3)})  ` +
    `D (${fmt(reading.displacements.D[0], 3)}, ${fmt(reading.displacements.D[1], 3)})`;

  const limit = context.limits[LIMIT_KEY[context.step]];
  $('x-peak').textContent = `${fmt(reading.peak)}  /  限值 ${fmt(limit, 2)}`;
  const pass = reading.peak <= limit + 1e-9;
  const verdict = $('x-verdict');
  verdict.textContent = `${context.locked ? '' : '预览：'}${pass ? '满足本档限值' : '超过本档限值'}（峰值 ${fmt(reading.peak)} ${pass ? '≤' : '>'} ${fmt(limit, 2)}）`;
  verdict.className = pass ? 'verdict-pass' : 'verdict-fail';

  const tape = $('x-tape');
  tape.replaceChildren(...reading.bars.map(bar => {
    const row = document.createElement('tr');
    const axialCell = td(signed(bar.axial));
    axialCell.dataset.kind = kindOf(bar.axial);
    row.append(
      td(bar.id),
      td(`${bar.a}–${bar.b}`),
      td(String(bar.area)),
      td(fmt(bar.length, 3)),
      td(fmt(bar.offset ?? 0, 2)),
      axialCell,
      td(fmt(bar.elongation ?? bar.stretch, 5)),
      td(kindLabel(kindOf(bar.axial)), `kind-${kindOf(bar.axial)}`),
    );
    return row;
  }));
  for (const cell of tape.querySelectorAll('td.kind-tension')) cell.style.color = 'var(--tension)';
  for (const cell of tape.querySelectorAll('td.kind-compression')) cell.style.color = 'var(--compression)';

  $('x-advance').disabled = !specimen || specimen.steps >= 2;
  $('x-advance').textContent = !specimen
    ? '先在上方采用一根真实 AD 建立试件'
    : specimen.steps === 0 ? '施加半载（第 1 档）：D=(3,−4)'
      : specimen.steps === 1 ? '施加满载（第 2 档）：D=(6,−8)'
        : '两档实际加载已完成（同一试件）';
  $('x-save-spec').disabled = !specimen;
  $('x-adopt').disabled = Boolean(specimen);
  $('x-lim-assembly').disabled = Boolean(specimen);
  $('x-lim-half').disabled = Boolean(specimen);
  $('x-lim-full').disabled = Boolean(specimen);

  const badge = $('x-spec-badge');
  if (specimen) {
    badge.hidden = false;
    const z = specimen.readings[0];
    badge.textContent =
      `当前独立试件 ${specimen.id}｜工单 ${specimen.order}｜AD 实领标 ${specimen.ad.tag}（标称超长 ${specimen.ad.over.toFixed(2)}）\n` +
      `锁定力限：零外力 ≤ ${specimen.limits.assemblyPeak}，半载 ≤ ${specimen.limits.halfPeak}，满载 ≤ ${specimen.limits.fullPeak}\n` +
      `零外力装配峰值 ${fmt(z.peak)}（${z.peak <= specimen.limits.assemblyPeak ? '合格' : '超限'}）；实际载档 ${specimen.steps}/2；已留存复验 ${specimen.reinspections.length} 次。`;
    badge.style.whiteSpace = 'pre-line';
  } else {
    badge.hidden = true;
    badge.textContent = '';
  }
}

function renderRI() {
  const rec = work.riView;
  const note = $('x-ri-note');
  const runButton = $('x-ri-run');
  const saveButton = $('x-ri-save');
  const pngButton = $('x-ri-png');
  const board = $('x-ri-board');

  const specimen = work.specimen;
  let originalFullPass = false;
  if (specimen) {
    const full = analyzeCross({ over: specimen.ad.over, step: 2 });
    originalFullPass = specimen.steps === 2 && full.peak <= specimen.limits.fullPeak + 1e-9;
    if (specimen.steps < 2) {
      note.textContent = `当前试件实际载档 ${specimen.steps}/2；接收工位复验只追加到已完成半载与满载的同一原件。`;
    } else if (!originalFullPass) {
      note.textContent = `原满载工位峰值 ${fmt(full.peak)} 超过该试件锁定满载限 ${fmt(specimen.limits.fullPeak, 2)}，原满载不合格，不能追加接收工位复验。`;
    } else {
      note.textContent = `原满载合格（峰值 ${fmt(full.peak)} ≤ ${fmt(specimen.limits.fullPeak, 2)}）。请录入实测水平锁位；应分别签收 0 与 +0.45 两次独立复验。合法量程 [${B_LOCK_RANGE.min}, ${B_LOCK_RANGE.max}]。`;
    }
  } else {
    note.textContent = '请先采用一根真实 AD 建立试件并对同一试件完成半载、满载；或用“复开复验记录”查看已保存的复验件。';
  }
  runButton.disabled = !originalFullPass;

  if (!rec) {
    $('x-RBx').textContent = '—';
    $('x-Rothers').textContent = '—';
    $('x-ri-peak').textContent = '—';
    const verdict = $('x-ri-verdict');
    verdict.textContent = '—'; verdict.className = '';
    $('x-ri-tape').replaceChildren();
    saveButton.disabled = true;
    pngButton.disabled = true;
    const ctx = board.getContext('2d');
    ctx.fillStyle = '#f5f3ea';
    ctx.fillRect(0, 0, board.width, board.height);
    ctx.fillStyle = '#7d7771';
    ctx.font = '14px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('复验签收后，在此显示新支持条件下的板图', board.width / 2, board.height / 2);
    ctx.textAlign = 'left';
    return;
  }

  const ev = rec.reading;
  const rbX = ev.reactions.B[0];
  $('x-RBx').textContent = `${signed(rbX, 4)} （夹具对框架的水平反力，正号指向 +x）`;
  $('x-Rothers').textContent =
    `B_y = ${signed(ev.reactions.B[1], 4)}；A = (${signed(ev.reactions.A[0], 4)}, ${signed(ev.reactions.A[1], 4)})`;
  $('x-ri-peak').textContent = `${fmt(ev.peak)} / 满载限值 ${fmt(rec.gate.limit, 2)}`;
  const verdict = $('x-ri-verdict');
  const offenders = ev.bars.filter(bar => Math.abs(bar.axial) > rec.gate.limit + 1e-9)
    .map(bar => `${bar.id} ${signed(bar.axial, 3)}`);
  verdict.textContent = `${verdictText(rec.verdict)}（实测 Bx=${rec.measured.value}；` +
    (offenders.length ? `超限行：${offenders.join('，')}` : '六杆均不超限') + '）';
  verdict.className = rec.verdict === 'pass' ? 'verdict-pass' : 'verdict-fail';

  const originalById = new Map((rec.originalProof?.bars ?? []).map(bar => [bar.id, bar]));
  $('x-ri-tape').replaceChildren(...ev.bars.map(bar => {
    const row = document.createElement('tr');
    const axialCell = td(signed(bar.axial));
    axialCell.dataset.kind = kindOf(bar.axial);
    const original = originalById.get(bar.id);
    row.append(
      td(bar.id),
      axialCell,
      td(kindLabel(kindOf(bar.axial)), `kind-${kindOf(bar.axial)}`),
      td(original ? signed(original.axial) : '—'),
    );
    return row;
  }));
  for (const cell of $('x-ri-tape').querySelectorAll('td.kind-tension')) cell.style.color = 'var(--tension)';
  for (const cell of $('x-ri-tape').querySelectorAll('td.kind-compression')) cell.style.color = 'var(--compression)';

  drawBoard(board, sceneFromReading(ev, rec.measured.value), 'both');
  saveButton.disabled = false;
  pngButton.disabled = false;
}

function renderRIList() {
  const list = $('x-ri-list');
  const records = work.specimen?.reinspections ?? [];
  list.replaceChildren(...records.map(rec => {
    const chip = document.createElement('span');
    chip.className = 'ri-chip';
    const label = document.createElement('span');
    label.textContent = `${rec.id}｜Bx=${rec.measured.value >= 0 ? '+' : ''}${rec.measured.value}｜${verdictText(rec.verdict)}`;
    const view = document.createElement('button');
    view.type = 'button'; view.textContent = '查看';
    view.dataset.riAction = 'view'; view.dataset.riId = rec.id;
    const save = document.createElement('button');
    save.type = 'button'; save.textContent = '保存 JSON';
    save.dataset.riAction = 'save'; save.dataset.riId = rec.id;
    chip.append(label, view, save);
    return chip;
  }));
}

function renderAll() {
  renderStockTable();
  renderMain();
  renderRI();
  renderRIList();
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

for (const [id, key] of [['x-lim-assembly', 'assemblyPeak'], ['x-lim-half', 'halfPeak'], ['x-lim-full', 'fullPeak']]) {
  $(id).addEventListener('input', () => {
    const value = Number($(id).value);
    if (Number.isFinite(value) && value > 0) {
      work.limits[key] = value;
      renderStockTable();
      renderMain();
    }
  });
}

$('x-view').addEventListener('change', renderMain);
$('x-stock-select').addEventListener('change', event => {
  work.selectedTag = event.target.value;
  renderAll();
});

$('x-adopt').addEventListener('click', () => {
  try {
    const stock = AD_STOCK.find(item => item.tag === work.selectedTag);
    if (!stock) throw new RangeError('请选择一根现场 AD。');
    const specimen = createSpecimen({ tag: stock.tag, over: stock.over, limits: work.limits });
    work.specimen = specimen;
    work.riView = null;
    syncLimitInputs(specimen.limits);
    renderAll();
    setStatus(
      `已采用实领标 ${stock.tag}（标称超长 ${stock.over.toFixed(2)}）建立独立试件 ${specimen.id}。` +
      '板上即时显示零外力装配真实杆力与支反力：缺料装配内力自平衡，故支座反力为 0，六杆有符号轴力见胶带。',
      'ok',
    );
  } catch (error) {
    setStatus(`无法建立试件：${error.message}`, 'error');
  }
});

$('x-advance').addEventListener('click', () => {
  if (!work.specimen) return;
  const specimen = advanceSpecimen(work.specimen);
  work.specimen = specimen;
  renderAll();
  const stage = specimen.steps === 1 ? '半载 (3,−4)' : '满载 (6,−8)';
  setStatus(`试件 ${specimen.id} 已对同一原件实际施加${stage}（第 ${specimen.steps} 档）；原料仍为 ${specimen.ad.tag}，未拆换。`, 'ok');
});

$('x-save-spec').addEventListener('click', () => {
  if (!work.specimen) return;
  downloadText(`specimen-${work.specimen.id}.json`, saveSpecimen(work.specimen), 'application/json');
  setStatus(`试件记录 ${work.specimen.id} 已下载（含零外力、各实际载档杆力证据、AD 实领标与复验清单）。`, 'ok');
});

$('x-new-spec').addEventListener('click', () => {
  work.specimen = null;
  work.riView = null;
  syncLimitInputs(work.limits);
  renderAll();
  setStatus('已退出当前试件：可重新选料并建立新试件（拆换 AD 即开新件）。已保存的旧试件与复验文件不受影响；旧半载记录复开后仍只能用其原料继续。', 'info');
});

async function openRecordFile(file) {
  try {
    const text = await file.text();
    const probe = JSON.parse(text);
    if (probe.schema === 'rivet-frame/reinspect@1') {
      const rec = openReinspection(text);
      work.riView = rec;
      $('x-lock').value = String(rec.measured.value);
      renderRI();
      setStatus(`已独立复开复验记录 ${rec.id}：实测 Bx=${rec.measured.value}，结论「${verdictText(rec.verdict)}」；力学证据与原满载证明均校验通过。`, rec.verdict === 'pass' ? 'ok' : 'error');
    } else {
      const specimen = openSpecimen(text);
      work.specimen = specimen;
      work.selectedTag = specimen.ad.tag;
      work.riView = specimen.reinspections.at(-1) ?? null;
      syncLimitInputs(specimen.limits);
      $('x-lock').value = work.riView ? String(work.riView.measured.value) : '';
      renderAll();
      setStatus(
        `已复开试件 ${specimen.id}：AD 实领标 ${specimen.ad.tag}（超长 ${specimen.ad.over.toFixed(2)}）锁定，实际载档 ${specimen.steps}/2。` +
        (specimen.steps === 1 ? '可直接施加满载，且只能用该原料继续。' : '可继续加载或追加接收工位复验。'),
        'ok',
      );
    }
  } catch (error) {
    setStatus(`记录无法打开或证据校验失败：${error.message}`, 'error');
  }
}

$('x-open').addEventListener('change', async event => {
  const input = event.currentTarget;
  try {
    if (input.files.length) await openRecordFile(input.files[0]);
  } finally {
    input.value = '';
  }
});
$('x-ri-open').addEventListener('change', async event => {
  const input = event.currentTarget;
  try {
    if (input.files.length) await openRecordFile(input.files[0]);
  } finally {
    input.value = '';
  }
});

for (const mode of ['feet', 'bars']) {
  $(`x-png-${mode}`).addEventListener('click', () => {
    const { reading } = currentMain();
    const snapshot = $('x-snapshot');
    drawBoard(snapshot, sceneFromReading(reading), mode);
    snapshot.toBlob(blob => {
      if (blob) {
        downloadBlob(blob, `cross-${mode}.png`);
        setStatus(`已下载交叉撑工单 ${mode === 'feet' ? '脚板（支座反力）' : '杆力'} PNG。`, 'ok');
      }
    }, 'image/png');
  });
}

$('x-csv').addEventListener('click', () => {
  const { reading, context } = currentMain();
  const csv = crossBarCsv(
    { specimenId: context.specimenId, adTag: context.adTag, adOver: context.adOver, station: work.specimen ? 'original-bench' : 'selection-preview' },
    reading,
  );
  downloadText('cross-bars.csv', csv, 'text/csv');
  setStatus('已下载交叉撑六杆证据 CSV（含有符号轴力、实际载档与 AD 实领标）。', 'ok');
});

$('x-lock-0').addEventListener('click', () => { $('x-lock').value = '0'; });
$('x-lock-045').addEventListener('click', () => { $('x-lock').value = '+0.45'; });

$('x-ri-run').addEventListener('click', () => {
  if (!work.specimen) return;
  try {
    const rec = createReinspection(work.specimen, $('x-lock').value);
    work.specimen = attachReinspection(work.specimen, rec);
    work.riView = rec;
    renderAll();
    setStatus(
      `复验 ${rec.id} 已签收：B 实测锁位 ${rec.measured.value} → ${verdictText(rec.verdict)}；` +
      `水平夹具反力 R_Bx=${signed(rec.reading.reactions.B[0], 4)}；峰值 ${fmt(rec.peak)} / 限 ${rec.gate.limit}。` +
      (rec.verdict === 'fail' ? ' 存在超限行，见复验表，可保存不合格复验依据。' : ''),
      rec.verdict === 'pass' ? 'ok' : 'error',
    );
  } catch (error) {
    setStatus(`不能补签：${error.message}`, 'error');
    renderRI();
  }
});

$('x-ri-save').addEventListener('click', () => {
  if (!work.riView) return;
  const rec = work.riView;
  downloadText(`reinspection-Bx${rec.measured.value.toFixed(2)}-${rec.id}.json`, saveReinspection(rec), 'application/json');
  setStatus(`复验记录 ${rec.id} 已独立下载，可随时通过“复开复验记录”单独打开。`, 'ok');
});

$('x-ri-png').addEventListener('click', () => {
  if (!work.riView) return;
  const rec = work.riView;
  const snapshot = $('x-snapshot');
  drawBoard(snapshot, sceneFromReading(rec.reading, rec.measured.value), 'both');
  snapshot.toBlob(blob => {
    if (blob) downloadBlob(blob, `cross-reinspect-Bx${rec.measured.value.toFixed(2)}.png`);
  }, 'image/png');
});

$('x-ri-list').addEventListener('click', event => {
  const button = event.target.closest('button[data-ri-action]');
  if (!button || !work.specimen) return;
  const rec = work.specimen.reinspections.find(item => item.id === button.dataset.riId);
  if (!rec) return;
  if (button.dataset.riAction === 'view') {
    work.riView = rec;
    $('x-lock').value = String(rec.measured.value);
    renderRI();
    setStatus(`正在查看复验 ${rec.id}（Bx=${rec.measured.value}，${verdictText(rec.verdict)}）。`, 'info');
  } else if (button.dataset.riAction === 'save') {
    downloadText(`reinspection-Bx${rec.measured.value.toFixed(2)}-${rec.id}.json`, saveReinspection(rec), 'application/json');
    setStatus(`复验记录 ${rec.id} 已下载。`, 'ok');
  }
});

renderAll();
setStatus('工单就绪：默认限值下 AD/0.15、AD/0.25、AD/0.35 三根为确实可行选择；已预选均衡料 AD/0.25，板上为其零外力装配预览。', 'info');
