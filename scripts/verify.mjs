// 交付件总核验：manifest 哈希、canonical 数值、原件/工单/套卡交叉一致性、PNG 头与像素比对结果。
// 用法：node scripts/verify.mjs
import {readFileSync, existsSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {verifyOriginal, verifyPair} from '../src/intake.mjs';
import {validateWorkOrder} from '../src/workorder.mjs';
import {validateSleeveCard} from '../src/sleeve.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const D = join(root, 'deliverables');
let failures = 0;
const ok = (name, cond, detail = '') => {
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${cond ? '' : ` — ${detail}`}`);
  if (!cond) failures++;
};
const readJson = rel => JSON.parse(readFileSync(join(D, rel), 'utf8'));
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

const manifest = readJson('manifest.json');
ok('manifest 声明了全部交付分组', !!manifest.originals.AD && !!manifest.originals.BC &&
  manifest.workOrders.length === 2 && manifest.sleeveCards.length === 3);

// 1) manifest 中登记的文件存在且哈希一致
for (const f of manifest.files) {
  const p = join(D, f.path);
  if (!existsSync(p)) { ok(`文件存在 ${f.path}`, false); continue; }
  const hash = sha256(readFileSync(p));
  ok(`哈希一致 ${f.path}`, hash === f.sha256, `expected ${f.sha256.slice(0, 12)} got ${hash.slice(0, 12)}`);
}

// 2) 两张原台原件
const adPkg = readJson('originals/AD/original-package.json');
const bcPkg = readJson('originals/BC/original-package.json');
const adReport = verifyOriginal(adPkg);
const bcReport = verifyOriginal(bcPkg);
ok('AD 原件 accepted', adReport.status === 'accepted', adReport.errors.join('; '));
ok('BC 原件 accepted', bcReport.status === 'accepted', bcReport.errors.join('; '));
const pair = verifyPair(adPkg, bcPkg);
ok('两件脚板签名相同', pair.footIdentical);
ok('AD 斜撑 +7.5 / BC 斜撑 -7.5',
  Math.abs(pair.summary.adDiagonal - 7.5) < 1e-9 && Math.abs(pair.summary.bcDiagonal + 7.5) < 1e-9);
ok('AD 含三个真零杆行（AB/AC/CD）',
  adReport.recomputed.bars.filter(b => b.kind === 'zero').map(b => b.id).sort().join(',') === 'AB,AC,CD');

// 3) 负例夹具
const swapped = readJson('swapped/AD-with-BC-ticket.json');
ok('换票件 rejected', verifyOriginal(swapped).status === 'rejected');
const incomplete = readJson('swapped/AD-incomplete.json');
ok('缺件件 pending', verifyOriginal(incomplete).status === 'pending');

// 4) 工单
const woBD = readJson('work-orders/WO-BC-BD.json');
const woBC = readJson('work-orders/WO-BC-BC.json');
const bdCheck = validateWorkOrder(woBD);
ok('WO-BC-BD 自洽', bdCheck.ok, bdCheck.errors.join('; '));
ok('WO-BC-BD 指标 M=22 C=7.26 sigma=7.5 且合格',
  woBD.results.material === 22 && Math.abs(woBD.results.compliance - 7.26) < 1e-9 &&
  Math.abs(woBD.results.maxAbsStress - 7.5) < 1e-9 && woBD.results.limitsOk === true);
ok('WO-BC-BD 决策含所选 BD 与另一装法 BC(24/6.81375)',
  woBD.decision.selectedHeavy === 'BD' && woBD.decision.alternative.heavy === 'BC' &&
  woBD.decision.alternative.material === 24 &&
  Math.abs(woBD.decision.alternative.compliance - 6.81375) < 1e-9);
ok('WO-BC-BD 记录 AB/CD 被 BD 支配、AC 超限',
  woBD.decision.dominated.some(d => d.heavy === 'AB' && d.dominatedBy.includes('BD')) &&
  woBD.decision.dominated.some(d => d.heavy === 'CD' && d.dominatedBy.includes('BD')) &&
  woBD.decision.rejected.some(r => r.heavy === 'AC'));
ok('WO-BC-BD 有采纳/半载重开/完工三条签认',
  woBD.execution.signoffs.map(s => s.stage).includes('adopt') &&
  woBD.execution.signoffs.map(s => s.stage).includes('half-saved-reopened') &&
  woBD.execution.signoffs.map(s => s.stage).includes('completed'));
const bcCheck = validateWorkOrder(woBC);
ok('WO-BC-BC 备选工单自洽且合格', bcCheck.ok && woBC.results.material === 24 &&
  Math.abs(woBC.results.compliance - 6.81375) < 1e-9, bcCheck.errors.join('; '));

// 5) 套卡
const cardL3 = readJson('sleeves/SC-WO-BC-BD-L3.json');
const cardL5 = readJson('sleeves/SC-WO-BC-BD-L5.json');
const cardMiss = readJson('sleeves/SC-WO-BC-BD-MISSING.json');
ok('L3 卡 收 且 Pcr=25pi/9≈8.726646', cardL3.verdict === '收' && cardL3.status === 'accept' &&
  Math.abs(cardL3.criticalLoad - 25 * Math.PI / 9) < 1e-9 && Math.abs(cardL3.signedAxial + 7.5) < 1e-9);
ok('L5 卡 退 且 Pcr=pi≈3.141593', cardL5.verdict === '退' && cardL5.status === 'reject' &&
  Math.abs(cardL5.criticalLoad - Math.PI) < 1e-9);
ok('缺读数卡 待补', cardMiss.verdict === '待补' && cardMiss.status === 'pending');
for (const card of [cardL3, cardL5, cardMiss]) {
  const check = validateSleeveCard(card, woBD);
  ok(`套卡 ${card.cardId} 可由 WO-BC-BD 重算复核`, check.ok, check.errors.join('; '));
  ok(`套卡 ${card.cardId} 引用同一张 BD 工单`, card.source.workOrderId === 'WO-BC-BD' &&
    card.source.config.heavy === 'BD');
}
ok('L3 卡记录了误用原杆长 5 会翻转判定的防错对照', cardL3.geometricLengthMisuseChangesVerdict === true &&
  Math.abs(cardL3.geometricLengthCritical - Math.PI) < 1e-9);

// 6) PNG 存在且尺寸正确；像素比对结果由 browser_check.py 写出
for (const rel of ['originals/AD/foot.png', 'originals/BC/foot.png', 'originals/AD/bars.png', 'originals/BC/bars.png']) {
  const p = join(D, rel);
  if (!existsSync(p)) { ok(`PNG 存在 ${rel}`, false, '先运行 python3 scripts/browser_check.py'); continue; }
  const buf = readFileSync(p);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  ok(`PNG 尺寸 560x304 ${rel}`, w === 560 && h === 304, `${w}x${h}`);
}
const pngCheckPath = join(D, 'png-check.json');
if (existsSync(pngCheckPath)) {
  const pngCheck = readJson('png-check.json');
  ok('两张脚图 PIL 像素逐像相同', pngCheck.footPixelIdentical === true, JSON.stringify(pngCheck.footSha256));
  ok('两张杆图像素不同（AD/BC 斜撑差异）', pngCheck.barsPixelDiffer === true);
} else {
  ok('png-check.json 已由 browser_check.py 生成', false);
}

// 7) E2E 报告（若已跑浏览器校验）
const e2ePath = join(D, 'e2e', 'e2e-report.json');
if (existsSync(e2ePath)) {
  const e2e = readJson('e2e/e2e-report.json');
  ok(`浏览器 E2E 全过（${e2e.passed} 项）`, e2e.failed === 0 && e2e.passed >= 30 && e2e.pageErrors.length === 0,
    JSON.stringify({failed: e2e.failed, pageErrors: e2e.pageErrors?.slice(0, 3)}));
} else {
  console.log('[INFO] 尚未运行 scripts/browser_check.py，跳过 E2E 报告核对。');
}

console.log(`\nverify: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURES`}`);
process.exit(failures === 0 ? 0 : 1);
