// 工位②：接收 AD/BC 两个原件包并核验；脚图逐像比对；换票/缺件演练。
import {verifyOriginal, verifyPair} from './intake.mjs';
import {h, $, fetchJson, downloadText, readFileText, fmt, checkListFromChecks, errorList} from './ui-dom.mjs';

const PKG_URL = layout => `deliverables/originals/${layout}/original-package.json`;
const ART = layout => `deliverables/originals/${layout}`;

const checkList = report => checkListFromChecks(report.checks);

function forceTable(report) {
  const ticketCheck = report.checks.find(c => c.id === 'ticket-forces');
  const rows = ticketCheck?.rows ?? [];
  return h('table', {class: 'mini-table', dataset: {testid: 'force-table'}},
    h('thead', null, h('tr', null,
      h('th', null, '杆'), h('th', null, '票载 N'), h('th', null, '重算 N'), h('th', null, '符号/端点'), h('th', null, '核对'))),
    h('tbody', null, rows.map(r => {
      const cls = r.state === 'match' ? 'match' : 'mismatch';
      return h('tr', null,
        h('td', null, r.id),
        h('td', {class: 'num'}, r.actual === undefined ? '—' : fmt(r.actual, 4)),
        h('td', {class: 'num'}, fmt(r.expected, 4)),
        h('td', null, `${r.expectedKind ?? ''}${r.endpointOk === false ? ' ·端点错' : ''}`),
        h('td', {class: cls}, r.state === 'match' ? '一致' : r.state === 'missing-row' ? '缺行' : r.state === 'missing-reading' ? '空读数' : '不符'));
    })));
}

function artifactLinks(layout) {
  const links = [
    [`原脚图 PNG`, `${ART(layout)}/foot.png`],
    [`原杆图 PNG`, `${ART(layout)}/bars.png`],
    [`原杆票 CSV`, `${ART(layout)}/bars.csv`],
    [`半程杆票 CSV`, `${ART(layout)}/bars-half.csv`],
    [`班档 半载`, `${ART(layout)}/frame-half.json`],
    [`班档 满载`, `${ART(layout)}/frame-full.json`],
    [`原件包 JSON`, `${ART(layout)}/original-package.json`],
  ];
  return h('div', {class: 'artifact-links'},
    links.map(([label, href]) => h('a', {href, target: '_blank', rel: 'noopener'}, label)));
}

function packageCard(layout, pkg, report) {
  const statusClass = report.status === 'accepted' ? '' : report.status === 'pending' ? 'pending' : 'bad';
  const badgeText = report.status === 'accepted' ? '原件核验通过' : report.status === 'pending' ? '不完整 · 待补' : '核验拒收';
  const foot = report.foot ?? pkg?.foot ?? {};
  const diag = report.recomputed?.bars?.find(b => b.id === layout);
  const card = h('article', {class: `orig-card ${statusClass}`, dataset: {layout, testid: `orig-card-${layout}`}},
    h('div', {class: 'orig-card-head'},
      h('h3', null, `原台 ${layout}（${layout === 'AD' ? 'AD 斜撑一次装一条' : 'BC 斜撑一次装一条'}）`),
      h('span', {class: `tag ${report.status === 'accepted' ? 'pass' : report.status === 'pending' ? 'pending' : 'fail'}`, dataset: {testid: `orig-badge-${layout}`}}, badgeText)),
    h('div', {class: 'orig-meta'},
      `D 实载 (${(foot.load ?? [6, -8]).join(', ')})；左脚 A=(${fmt(foot.A?.[0] ?? -6, 2)}, ${fmt(foot.A?.[1] ?? -4.5, 2)})；` +
      `右脚 B=(${fmt(foot.B?.[0] ?? 0, 2)}, ${fmt(foot.B?.[1] ?? 12.5, 2)})；` +
      `${layout} 斜撑 ${diag ? `${diag.kind === 'tension' ? '真拉' : diag.kind === 'compression' ? '真压' : '零'} ${fmt(diag.axial, 3)}` : '—'}`),
    checkList(report),
    forceTable(report),
    artifactLinks(layout),
    h('img', {class: 'bar-thumb', src: `${ART(layout)}/bars.png`, alt: `${layout} 原杆力图`, loading: 'lazy'}));
  return card;
}

function renderPairSummary(pair) {
  const box = $('#orig-pair-summary');
  box.replaceChildren();
  if (!pair) {
    box.className = 'pair-summary pending';
    box.textContent = '两套原件尚未全部接收。';
    return;
  }
  const cls = pair.bothAccepted && pair.footIdentical ? 'ok' : pair.complete ? 'bad' : 'pending';
  box.className = `pair-summary ${cls}`;
  const ad = pair.ad, bc = pair.bc;
  box.append(
    h('strong', null, pair.bothAccepted ? '✓ 两件原件均通过真实拓扑 / 实际负载 / 杆力符号核验。' : '原件核验未全部通过。'),
    h('span', {class: 'check-detail', style: 'display:block'},
      `AD：${ad.status}（AD 斜撑 ${pair.summary.adDiagonal ?? '—'}）；BC：${bc.status}（BC 斜撑 ${pair.summary.bcDiagonal ?? '—'}）。`),
    h('span', {class: 'check-detail', style: 'display:block'},
      pair.footIdentical
        ? '两张原脚反力签名逐数相同：A(−6,−4.5)、B(0,12.5)、负载(6,−8)——但杆票分别属于 AD/BC，串架换票会被杆力符号核对拒绝。'
        : '脚反力签名不一致，需补查。'));
}

function renderDemo(title, report) {
  const box = $('#orig-demo-box');
  box.hidden = false;
  $('#orig-demo-title').textContent = title;
  const host = $('#orig-demo-report');
  host.replaceChildren();
  const cls = report.status === 'accepted' ? 'ok' : report.status === 'pending' ? 'pending' : 'bad';
  host.append(
    h('div', {class: `pair-summary ${cls}`, dataset: {testid: 'demo-verdict'}},
      h('strong', null, `判定：${report.status === 'accepted' ? '通过' : report.status === 'pending' ? '待补（原件不完整）' : '拒收（核验不通过）'}`),
      report.errors.length ? h('span', {class: 'check-detail', style: 'display:block'}, report.errors.join('；')) : null),
    checkList(report));
}

async function compareFootImages() {
  const out = $('#orig-image-check');
  const urls = [`${ART('AD')}/foot.png`, `${ART('BC')}/foot.png`];
  try {
    const [blobA, blobB] = await Promise.all(urls.map(u => fetch(u, {cache: 'no-store'}).then(r => {
      if (!r.ok) throw new Error(`${u} ${r.status}`);
      return r.blob();
    })));
    const [hashA, hashB] = await Promise.all([blobA, blobB].map(async b => {
      const buf = await crypto.subtle.digest('SHA-256', await b.arrayBuffer());
      return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
    }));
    const bitmap = async blob => createImageBitmap(blob);
    const [imgA, imgB] = await Promise.all([bitmap(blobA), bitmap(blobB)]);
    const sameSize = imgA.width === imgB.width && imgA.height === imgB.height;
    const canvas = document.createElement('canvas');
    canvas.width = imgA.width; canvas.height = imgA.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(imgA, 0, 0);
    const dataA = ctx.getImageData(0, 0, imgA.width, imgA.height).data;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgB, 0, 0);
    const dataB = ctx.getImageData(0, 0, imgB.width, imgB.height).data;
    let diffPixels = 0;
    for (let i = 0; i < dataA.length; i += 4) {
      if (dataA[i] !== dataB[i] || dataA[i + 1] !== dataB[i + 1] || dataA[i + 2] !== dataB[i + 2] || dataA[i + 3] !== dataB[i + 3]) diffPixels++;
    }
    const pixelIdentical = sameSize && diffPixels === 0;
    const byteIdentical = hashA === hashB;
    out.className = `image-check ${pixelIdentical ? 'ok' : 'bad'}`;
    out.dataset.testid = 'orig-image-result';
    out.replaceChildren(
      h('div', null, pixelIdentical
        ? `✓ 两张脚图逐像相同：${imgA.width}×${imgA.height}，差异像素 0。`
        : `✗ 脚图像素存在差异：${diffPixels} 个像素。`),
      h('div', null, `文件字节相同：${byteIdentical ? '是' : '否'}；SHA-256 AD=${hashA.slice(0, 16)}… BC=${hashB.slice(0, 16)}…`),
      h('div', {class: 'check-detail'}, '脚图只含负载与支座反力，故 AD/BC 两案外部反力完全一致；斜撑差异只在杆图与杆票中体现。'));
    window.__footImageCheck = {pixelIdentical, byteIdentical, diffPixels, hashA, hashB};
  } catch (err) {
    out.className = 'image-check bad';
    out.textContent = `脚图尚未导出（${err.message}）。请先在首页点 Foot PNG 或运行 scripts/browser_check.py / make_pngs.py 生成。`;
  }
}

export function initOriginals() {
  const cardsHost = $('#orig-cards');
  const state = {AD: null, BC: null};

  function refreshPair() {
    if (state.AD && state.BC) {
      renderPairSummary(verifyPair(state.AD.pkg, state.BC.pkg));
    } else {
      renderPairSummary(null);
    }
  }

  function receive(layout, pkg) {
    const report = verifyOriginal(pkg);
    state[layout] = {pkg, report};
    cardsHost.querySelector('.empty-note')?.remove(); // 占位“接收中”不得占网格单元
    const existing = $(`[data-testid="orig-card-${layout}"]`, cardsHost);
    const card = packageCard(layout, pkg, report);
    if (existing) existing.replaceWith(card); else cardsHost.append(card);
    refreshPair();
    return report;
  }

  async function loadCanonical() {
    cardsHost.replaceChildren(h('p', {class: 'empty-note'}, '正在接收随箱 AD/BC 原件…'));
    const results = await Promise.allSettled(['AD', 'BC'].map(async layout => {
      const pkg = await fetchJson(PKG_URL(layout));
      receive(layout, pkg);
    }));
    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length) {
      cardsHost.replaceChildren(h('div', {class: 'pair-summary bad'},
        '随箱原件读取失败：请在仓库根目录运行 `node scripts/build_artifacts.mjs` 生成 deliverables/。'));
    }
    compareFootImages();
  }

  $('#orig-reload').addEventListener('click', loadCanonical);
  $('#orig-file').addEventListener('change', async event => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      const pkg = JSON.parse(await readFileText(file));
      if (pkg?.schema !== 'rivet-frame/original@1' || !['AD', 'BC'].includes(pkg.layout)) {
        renderDemo('收到的文件不是 Rivet 原台原件包', verifyOriginal(pkg ?? {}));
        return;
      }
      receive(pkg.layout, pkg);
      renderDemo(`手动接收 ${pkg.layout} 原件（来自 ${file.name}）`, verifyOriginal(pkg));
    } catch (err) {
      renderDemo('原件 JSON 无法解析', {status: 'rejected', errors: [String(err.message ?? err)], checks: []});
    }
  });
  $('#orig-swap-demo').addEventListener('click', async () => {
    try {
      const pkg = await fetchJson('deliverables/swapped/AD-with-BC-ticket.json');
      renderDemo('换票拒绝演练：AD 的脚图 + BC 的原杆票', verifyOriginal(pkg));
    } catch (err) { renderDemo('演练件缺失', {status: 'pending', errors: [err.message], checks: []}); }
  });
  $('#orig-incomplete-demo').addEventListener('click', async () => {
    try {
      const pkg = await fetchJson('deliverables/swapped/AD-incomplete.json');
      renderDemo('缺件演练：杆票与负载记录缺失', verifyOriginal(pkg));
    } catch (err) { renderDemo('演练件缺失', {status: 'pending', errors: [err.message], checks: []}); }
  });

  loadCanonical();
}
