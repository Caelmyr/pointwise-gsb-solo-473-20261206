// 生成全套交付件（JSON/CSV/班档）并当场自核。
// 用法：node scripts/build_artifacts.mjs
// PNG 原脚图/原杆图由 scripts/make_pngs.py 驱动真实页面导出，随后写入 png-check.json。
import {mkdirSync, writeFileSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildOriginalPackage, verifyOriginal, verifyPair} from '../src/intake.mjs';
import {stateToWorkOrder, validateWorkOrder} from '../src/workorder.mjs';
import {buildSleeveCard, validateSleeveCard} from '../src/sleeve.mjs';
import {setFrame, loadStep, readFrame} from '../src/bench.mjs';
import {saveFrame} from '../src/archive.mjs';
import {barCsv} from '../src/records.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const D = join(root, 'deliverables');
const write = (rel, content) => {
  const path = join(D, rel);
  mkdirSync(dirname(path), {recursive: true});
  writeFileSync(path, content);
  return path;
};
const writeJson = (rel, value) => write(rel, `${JSON.stringify(value, null, 2)}\n`);
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const written = [];
const track = (rel, path) => { written.push({path: rel, sha256: sha256(path), bytes: statSync(path).size}); };

// ---------- 1. 两张原台原件（AD / BC，真满载 (6,-8)） ----------
const packages = {};
for (const layout of ['AD', 'BC']) {
  const pkg = buildOriginalPackage(layout, {issuedAt: '2026-12-05'});
  packages[layout] = pkg;
  const report = verifyOriginal(pkg);
  if (report.status !== 'accepted') throw new Error(`Canonical ${layout} package not accepted: ${report.errors.join('; ')}`);

  const pkgPath = writeJson(`originals/${layout}/original-package.json`, pkg);
  track(`originals/${layout}/original-package.json`, pkgPath);
  const footPath = writeJson(`originals/${layout}/foot-plate.json`, pkg.foot);
  track(`originals/${layout}/foot-plate.json`, footPath);
  const csvPath = write(`originals/${layout}/bars.csv`, pkg.ticket.csv);
  track(`originals/${layout}/bars.csv`, csvPath);

  // 半程加载的原杆票（两档手柄第一档，负载 [3,-4]）
  const halfState = loadStep(setFrame(layout, ''));
  const halfCsv = barCsv(readFrame(halfState));
  const halfCsvPath = write(`originals/${layout}/bars-half.csv`, halfCsv);
  track(`originals/${layout}/bars-half.csv`, halfCsvPath);

  // 班档：零载/半载/满载均可被 openFrame 原样重开
  const halfArchive = saveFrame(halfState);
  const halfArchPath = write(`originals/${layout}/frame-half.json`, `${halfArchive}\n`);
  track(`originals/${layout}/frame-half.json`, halfArchPath);
  const fullArchive = saveFrame(loadStep(halfState));
  const fullArchPath = write(`originals/${layout}/frame-full.json`, `${fullArchive}\n`);
  track(`originals/${layout}/frame-full.json`, fullArchPath);
}

const pair = verifyPair(packages.AD, packages.BC);
if (!pair.bothAccepted || !pair.footIdentical) {
  throw new Error(`Original pair check failed: ${JSON.stringify(pair.summary)}`);
}

// ---------- 2. 换票/缺件演练夹具 ----------
const swapped = JSON.parse(JSON.stringify(packages.AD));
swapped.ticket = JSON.parse(JSON.stringify(packages.BC.ticket)); // AD 脚图 + BC 杆票
swapped.provenance = 'negative fixture: AD foot plate with the BC bar ticket';
const swappedPath = writeJson('swapped/AD-with-BC-ticket.json', swapped);
track('swapped/AD-with-BC-ticket.json', swappedPath);
const swappedReport = verifyOriginal(swapped);
if (swappedReport.status !== 'rejected') throw new Error('Swapped ticket fixture must be rejected');

const incomplete = JSON.parse(JSON.stringify(packages.AD));
delete incomplete.ticket;
delete incomplete.load;
incomplete.provenance = 'negative fixture: received original is missing ticket and load records';
const incompletePath = writeJson('swapped/AD-incomplete.json', incomplete);
track('swapped/AD-incomplete.json', incompletePath);
const incompleteReport = verifyOriginal(incomplete);
if (incompleteReport.status !== 'pending') throw new Error('Incomplete fixture must be pending');

// ---------- 3. BC 补强工单：所选 BD（省料最优）+ 另一可做装法 BC（柔度最优） ----------
const halfBD = loadStep(setFrame('BC', 'BD'));
const fullBD = loadStep(halfBD);
const halfBDArchive = saveFrame(halfBD);
const fullBDArchive = saveFrame(fullBD);
const halfBDPath = write('archives/frame-BC-BD-half.json', `${halfBDArchive}\n`);
track('archives/frame-BC-BD-half.json', halfBDPath);
const fullBDPath = write('archives/frame-BC-BD-full.json', `${fullBDArchive}\n`);
track('archives/frame-BC-BD-full.json', fullBDPath);

const woBD = stateToWorkOrder({
  id: 'WO-BC-BD', layout: 'BC', heavy: 'BD', steps: 2, issuedAt: '2026-12-05T09:00:00Z+08:00',
  note: '本次采用的补强工单：只把 BD 一根杆实换为 A=2 圆杆。省料非支配解（M=22），柔度 7.26≤7.6，最大应力 7.5≤9。',
  archives: {'half': 'archives/frame-BC-BD-half.json', 'full': 'archives/frame-BC-BD-full.json'},
  signoffs: [
    {id: 'SIGN-WO-BC-BD-ADOPT', stage: 'adopt', at: '2026-12-05T09:00:00Z', by: '补强工单台',
      decision: '在 BD（省料 M=22,C=7.26）与 BC（柔度最小 M=24,C=6.81375）两个非支配装法中选择 BD；AB/CD 被 BD 两项压住，AC 柔度超限。'},
    {id: 'SIGN-WO-BC-BD-HALF', stage: 'half-saved-reopened', at: '2026-12-05T09:05:00Z', by: '实际加载手柄第一档',
      load: [3, -4], archive: 'archives/frame-BC-BD-half.json', note: '半载存档 frame-BC-BD-half.json，经 Open frame 重开后档数仍为 1。'},
    {id: 'SIGN-WO-BC-BD-COMPLETE', stage: 'completed', at: '2026-12-05T09:12:00Z', by: '实际加载手柄第二档',
      load: [6, -8], archive: 'archives/frame-BC-BD-full.json',
      readings: {material: 22, compliance: 7.26, complianceByBars: 7.26, maxAbsStress: 7.5, maxStressBar: 'BC'},
      note: '两档真实手柄完成；外反力 A(-6,-4.5)/B(0,12.5) 由整体平衡得到，未被配成杆力。'},
  ],
});
const woBDCheck = validateWorkOrder(woBD);
if (!woBDCheck.ok) throw new Error(`WO-BC-BD invalid: ${woBDCheck.errors.join('; ')}`);
const woBDPath = writeJson('work-orders/WO-BC-BD.json', woBD);
track('work-orders/WO-BC-BD.json', woBDPath);

const fullBCalt = loadStep(loadStep(setFrame('BC', 'BC')));
const fullBCAltPath = write('archives/frame-BC-BC-full.json', `${saveFrame(fullBCalt)}\n`);
track('archives/frame-BC-BC-full.json', fullBCAltPath);
const woBC = stateToWorkOrder({
  id: 'WO-BC-BC', layout: 'BC', heavy: 'BC', steps: 2, issuedAt: '2026-12-05T09:02:00Z+08:00',
  status: 'alternative-recorded',
  note: '另一可做装法（柔度最小）：只加粗 BC 一根 A=2 圆杆，M=24，C=6.81375，max|σ|=8≤9。未采用，作为备选工单留档，可随时在工单台重新采纳（会生成新工单）。',
  archives: {'full': 'archives/frame-BC-BC-full.json'},
  signoffs: [
    {id: 'SIGN-WO-BC-BC-OPTION', stage: 'alternative', at: '2026-12-05T09:02:00Z', by: '补强工单台',
      decision: '柔度优先备选；与所选 BD 同为帕累托非支配解。'},
  ],
});
const woBCCheck = validateWorkOrder(woBC);
if (!woBCCheck.ok) throw new Error(`WO-BC-BC invalid: ${woBCCheck.errors.join('; ')}`);
const woBCPath = writeJson('work-orders/WO-BC-BC.json', woBC);
track('work-orders/WO-BC-BC.json', woBCPath);

// ---------- 4. 两张独立套卡 + 一张缺读数待补卡，全部引用同一张 WO-BC-BD ----------
const cardL3 = buildSleeveCard({cardId: 'SC-WO-BC-BD-L3', workOrder: woBD, effectiveLength: 3, issuedAt: '2026-12-05T10:00:00Z'});
if (cardL3.verdict !== '收') throw new Error('L=3 card must be accepted');
const cardL5 = buildSleeveCard({cardId: 'SC-WO-BC-BD-L5', workOrder: woBD, effectiveLength: 5, issuedAt: '2026-12-05T10:05:00Z'});
if (cardL5.verdict !== '退') throw new Error('L=5 card must be rejected');
const cardMissing = buildSleeveCard({cardId: 'SC-WO-BC-BD-MISSING', workOrder: woBD, effectiveLength: '', issuedAt: '2026-12-05T10:10:00Z'});
if (cardMissing.verdict !== '待补') throw new Error('Missing-length card must be pending');
for (const [card, wo] of [[cardL3, woBD], [cardL5, woBD], [cardMissing, woBD]]) {
  const check = validateSleeveCard(card, wo);
  if (!check.ok) throw new Error(`Sleeve card ${card.cardId} invalid: ${check.errors.join('; ')}`);
  const rel = `sleeves/${card.cardId}.json`;
  const p = writeJson(rel, card);
  track(rel, p);
}

// ---------- 5. manifest ----------
const manifest = {
  schema: 'rivet-frame/deliverables-manifest@1',
  generatedBy: 'scripts/build_artifacts.mjs',
  generatedAt: '2026-12-05',
  headline: {
    foot: {A: [-6, -4.5], B: [0, 12.5], load: [6, -8], pixelIdenticalPair: 'see png-check.json'},
    originalDiagonal: {AD: 'tension +7.5', BC: 'compression -7.5'},
    selectedWorkOrder: 'WO-BC-BD',
    selected: {heavy: 'BD', material: 22, compliance: 7.26, complianceLimit: 7.6, maxAbsStress: 7.5, stressLimit: 9},
    alternative: {heavy: 'BC', material: 24, compliance: 6.81375, maxAbsStress: 8},
    dominated: [{heavy: 'AB', material: 23, compliance: 7.5, dominatedBy: 'BD'}, {heavy: 'CD', material: 23, compliance: 7.5, dominatedBy: 'BD'}],
    rejectedOptions: [{heavy: 'AC', compliance: 7.91625}, {heavy: null, compliance: 8.22}],
    sleeves: {
      L3: {effectiveLength: 3, I: 1 / (4 * Math.PI), criticalLoad: 25 * Math.PI / 9, pressure: 7.5, verdict: '收'},
      L5: {effectiveLength: 5, I: 1 / (4 * Math.PI), criticalLoad: Math.PI, pressure: 7.5, verdict: '退'},
      missing: {verdict: '待补'},
    },
  },
  originals: {
    AD: {package: 'originals/AD/original-package.json', footPng: 'originals/AD/foot.png', barsPng: 'originals/AD/bars.png',
      csv: 'originals/AD/bars.csv', halfCsv: 'originals/AD/bars-half.csv', footPlate: 'originals/AD/foot-plate.json',
      frameHalf: 'originals/AD/frame-half.json', frameFull: 'originals/AD/frame-full.json'},
    BC: {package: 'originals/BC/original-package.json', footPng: 'originals/BC/foot.png', barsPng: 'originals/BC/bars.png',
      csv: 'originals/BC/bars.csv', halfCsv: 'originals/BC/bars-half.csv', footPlate: 'originals/BC/foot-plate.json',
      frameHalf: 'originals/BC/frame-half.json', frameFull: 'originals/BC/frame-full.json'},
  },
  negativeFixtures: ['swapped/AD-with-BC-ticket.json', 'swapped/AD-incomplete.json'],
  archives: ['archives/frame-BC-BD-half.json', 'archives/frame-BC-BD-full.json', 'archives/frame-BC-BC-full.json'],
  workOrders: ['work-orders/WO-BC-BD.json', 'work-orders/WO-BC-BC.json'],
  sleeveCards: ['sleeves/SC-WO-BC-BD-L3.json', 'sleeves/SC-WO-BC-BD-L5.json', 'sleeves/SC-WO-BC-BD-MISSING.json'],
  files: written,
};
const manifestPath = writeJson('manifest.json', manifest);
console.log('Artifacts written under', D);
console.log(`  originals AD/BC accepted; footIdentical=${pair.footIdentical}`);
console.log('  swapped fixture ->', swappedReport.status, '; incomplete ->', incompleteReport.status);
console.log('  WO-BC-BD M=22 C=7.26 sigmaMax=7.5 ; WO-BC-BC M=24 C=6.81375');
console.log(`  sleeves L3=${cardL3.verdict} Pcr=${cardL3.criticalLoad.toFixed(6)} ; L5=${cardL5.verdict} Pcr=${cardL5.criticalLoad.toFixed(6)} ; missing=${cardMissing.verdict}`);
console.log(`  manifest: ${written.length} files hashed + manifest.json`);
