# Rivet Frame 补强工单交付箱

本目录是 `gsb_solo_473_1` 任务的可复核交付件，全部由仓库代码生成或由真实页面按钮导出。
网页入口：在仓库根目录运行 `python3 -m http.server 8000`，打开 <http://localhost:8000/>，
首页顶部四个标签即四个工位：**① 原台加载 → ② 原件接收 → ③ 补强工单 → ④ 套卡复核**
（也可直接访问 `/#originals`、`/#wo`、`/#sleeve`）。

## 0. 一键再生成与自检

```bash
node scripts/build_artifacts.mjs   # 生成全部 JSON/CSV/班档（含负例夹具）并当场自核
python3 scripts/browser_check.py    # 驱动真实页面导出 PNG、跑 39 项端到端验收、写 png-check.json
node scripts/verify.mjs            # 交叉核验 manifest 哈希、全部数值与判定
npm test                           # 59 项 node:test（原 30 项 + 工单/接收/套卡/交付件 29 项）
```

`scripts/browser_check.py` 使用环境内自带的 headless Chromium
（`/opt/pointwise-env/browsers/...`，并挂载 `/opt/pointwise-env/libs`）；
在普通桌面浏览器里直接打开页面即可，不需要它。

## 1. 两套同外形原台（AD / BC，各装一条斜撑）

几何与约束：A(0,0) 锁两向、B(4,0) 只锁竖向、C(0,3)/D(4,3) 自由；
底杆 AB=4、顶杆 CD=4、左直杆 AC=3、右直杆 BD=3、斜撑 AD/BC 各长 5。
D 点实载两档加到 **(6,−8)**。

| 原件 | 脚反力 A | 脚反力 B | 斜撑真实轴力 | 真零杆 |
|---|---|---|---|---|
| `originals/AD/original-package.json` | (−6,−4.5) | (0,12.5) | **AD 真拉 +7.5** | AB、AC、CD（各 0） |
| `originals/BC/original-package.json` | (−6,−4.5) | (0,12.5) | **BC 真压 −7.5** | 无（AB+6, AC+4.5, BD−8, CD+6） |

- `originals/<Layout>/foot.png`：由首页 **Foot PNG** 按钮导出的原脚反力图。
  两张脚图**逐像相同**（`png-check.json`：像素差异 0、SHA-256 相同 `b9b14938…`）。
- `originals/<Layout>/bars.png`：**Bar PNG** 导出的原杆图（蓝拉/红压/灰零），两图因斜撑不同而不同。
- `originals/<Layout>/bars.csv`：**Bar CSV** 原杆票（9 位小数，零杆为 `0.000000000`，不是空读）。
- `originals/<Layout>/bars-half.csv`、`frame-half.json`、`frame-full.json`：半程 [3,−4] 杆票与
  `rivet-frame/load@1` 班档（可被首页 Open frame / 工单台重开）。
- `originals/<Layout>/original-package.json`：完整原件包（几何/支座/拓扑/负载/脚板/杆票/班档），
  由 `src/intake.mjs` 的 `verifyOriginal` 核验：拓扑、实际负载、脚反力、逐杆轴力符号、真零行、班档回放。
- `swapped/AD-with-BC-ticket.json`：**负例**——AD 的脚图配 BC 的杆票，核验必须 `rejected`
  （杆力逐行不符 + AD 斜撑行缺失/BC 符号串架）。页面“演练：AD 脚图配 BC 杆票（应拒）”可复现。
- `swapped/AD-incomplete.json`：缺杆票与负载记录，核验状态 `pending`（待补）。

## 2. BC 架补强工单（本次采用 WO-BC-BD）

规则：E=100；原杆 A=1；至多一根实换为 A=2 圆杆。
M=Σ L·A；C=满载 F·u=Σ N²L/(EA)；限值 **C ≤ 7.6**、**|σ| ≤ 9**。

全部六种真实装法（`work-orders/WO-BC-BD.json` 的 `comparison` 与工单页比较表）：

| 装法 | M | C | 最大 \|σ\|（杆） | 判定 |
|---|---:|---:|---:|---|
| 不换杆 | 19 | 8.22000 | 8.0（BD） | 柔度超限，且无实际补强 |
| 加粗 AB（长4） | 23 | 7.50000 | 8.0（BD） | 合格但被 BD 两项支配 |
| 加粗 AC（长3） | 22 | 7.91625 | 8.0（BD） | **柔度超限** |
| **加粗 BD（长3）** | **22** | **7.26000** | **7.5（BC）** | **采用：省料非支配解** |
| 加粗 CD（长4） | 23 | 7.50000 | 8.0（BD） | 合格但被 BD 两项支配 |
| **加粗 BC（长5）** | **24** | **6.81375** | 8.0（BD） | **另一可做装法：柔度最小非支配解** |

AB/CD 的 (M,C)=(23,7.5) 被 BD 的 (22,7.26) 在两项上同时压住，页面标“被 BD 两项压住”，
不列为最优；AC 与不换杆不满足限值。所选 **WO-BC-BD** 已用页面真实手柄两档完成：
半载班档 `archives/frame-BC-BD-half.json`（events=["load"]）可存档重开，
满载班档 `archives/frame-BC-BD-full.json`；工单内含采纳/半载重开/完工三条签认。
备选 **WO-BC-BC**（`work-orders/WO-BC-BC.json` + `archives/frame-BC-BC-full.json`）同样真实可做。
工单页采纳任意装法都会生成新 `WO-…` id 并写入浏览器本机台账；换布局/粗杆不会覆盖旧单。
`e2e/wo-live-BD-signed.json` 是浏览器 E2E 在页面上当场采纳→半载→重开→满载→签认下载的活工单；
`e2e/frame-live-BD-half.json` 是其半载班档；`e2e/e2e-report.json` 是 39 项浏览器验收记录；
`e2e/tab-*.png`、`e2e/bench-BC-BD-*.png` 是页面与画布截图。

## 3. 侧向保护套卡片（同一 WO-BC-BD）

BC 未加粗（A=1 实圆杆），满载重算 **N_BC = −7.5**（压）。
I = A²/(4π) = 0.0795774715；P_cr = π²·100·I / L_eff²。

| 套卡 | 实测 L_eff | P_cr | 实际压力 | 判定 | 文件 |
|---|---:|---:|---:|---|---|
| L=3 | 3 | 25π/9 = **8.726646** | 7.5 | **收**（7.5 < 8.7266） | `sleeves/SC-WO-BC-BD-L3.json` |
| L=5 | 5 | π = **3.141593** | 7.5 | **退**（7.5 > 3.1416） | `sleeves/SC-WO-BC-BD-L5.json` |
| 缺读数 | — | — | 7.5（来源重算留档） | **待补** | `sleeves/SC-WO-BC-BD-MISSING.json` |

两张卡互相独立、都引用 `WO-BC-BD`；发卡不修改原始架与加载记录（套卡站来源快照只读）。
防错已在代码、测试与页面演练中固化：

- 欧拉长度只用套卡实测等效长度；L=3 卡若误用 B–C 原杆长 5 会算成 P_cr=π 而把“收”错判“退”
  （卡片 `geometricLengthMisuseChangesVerdict=true`，页面显示红色对照说明）。
- BC 是受压负轴力；把压力错填成正拉 +7.5 会被 `validateSleeveCard` 以
  `pressure sign/value tampered` 拒收；页面“防错演练：压力错填成正拉”可复现。
- 拉杆（如 BC 架的 CD=+6）走“拉杆免判”，零杆走“零杆免判”。

## 4. 代码地图

- `src/stock.mjs` / `src/stiffness.mjs` / `src/bench.mjs` / `src/records.mjs` / `src/archive.mjs` / `src/panel.mjs` / `src/app.mjs`：
  原试架算法与首页，**未改物理语义**，原 30 项测试保持全绿。
- `src/intake.mjs`：原件包构造与接收核验（拓扑/负载/脚/杆票符号/真零/班档/配对/换票拒绝）。
- `src/workorder.mjs`：六种真实装法指标、限值、帕累托支配、工单记录与台账。
- `src/sleeve.mjs`：圆杆 I、欧拉临界、套卡判定、卡片校验与防错。
- `src/station-*.mjs` / `src/ui-dom.mjs` / `src/station-tabs.mjs` / `src/stations.mjs`：四个工位页面控制器。
- `test/workorder.test.mjs`、`test/intake.test.mjs`、`test/sleeve.test.mjs`、`test/deliverables.test.mjs`：新增可执行规格。
