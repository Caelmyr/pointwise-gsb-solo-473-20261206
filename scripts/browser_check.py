#!/usr/bin/env python3
"""Rivet Frame 交付件浏览器校验 + 真实 PNG 导出。

- 启动本地静态服务器（端口 8123）指向仓库根；
- 驱动首页原台：AD/BC 各两档满载，用页面真实 Foot/Bar PNG 与 CSV 按钮导出交付图；
- 用 PIL 核两张脚图逐像相同，写 deliverables/png-check.json；
- 走完三个工位的关键验收：原件核验/换票拒绝/缺件待补、WO 比较与
  采纳→半载存档→重开→满载→签认、套卡 L3 收 / L5 退 / 缺读数待补 / 正拉错填被拒；
- 另用首页“原手柄 + Open frame”完成随档 BC-BD 半载班档到满载的互操作。

用法：python3 scripts/browser_check.py
"""
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEL = ROOT / "deliverables"
E2E = DEL / "e2e"
E2E.mkdir(parents=True, exist_ok=True)

for p in ["/opt/pointwise-env/site-packages"]:
    if p not in sys.path:
        sys.path.insert(0, p)

from playwright.sync_api import sync_playwright  # noqa: E402
from PIL import Image  # noqa: E402
import numpy as np  # noqa: E402

CHROME = "/opt/pointwise-env/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
LIBPATH = "/opt/pointwise-env/libs/usr/lib/x86_64-linux-gnu:/opt/pointwise-env/libs/lib/x86_64-linux-gnu"
PORT = 8123
BASE = f"http://127.0.0.1:{PORT}/"

results = []
page_errors = []


def check(name, condition, detail=""):
    results.append({"name": name, "ok": bool(condition), "detail": str(detail)[:500]})
    print(f"[{'PASS' if condition else 'FAIL'}] {name}" + (f" — {detail}" if detail and not condition else ""))


def wait_port(port, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                return True
        except OSError:
            time.sleep(0.25)
    return False


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def export_bench_artifacts(page):
    """用首页原网页的真实按钮导出 AD/BC 脚图、杆图、杆票。"""
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector("#tape tr", timeout=15000)
    page.wait_for_function("document.querySelectorAll('#tape tr').length === 5")

    for layout in ["AD", "BC"]:
        page.select_option("#layout", layout)
        page.wait_for_timeout(120)
        page.click("#set")
        page.click("#advance")
        page.wait_for_function("document.getElementById('step').textContent === '1'")
        page.click("#advance")
        page.wait_for_function("document.getElementById('step').textContent === '2'")
        page.wait_for_timeout(150)

        with page.expect_download(timeout=20000) as di:
            page.click("#feet")
        foot_path = DEL / "originals" / layout / "foot.png"
        di.value.save_as(str(foot_path))

        with page.expect_download(timeout=20000) as di:
            page.click("#bars")
        bars_path = DEL / "originals" / layout / "bars.png"
        di.value.save_as(str(bars_path))

        with page.expect_download(timeout=20000) as di:
            page.click("#csv")
        csv_path = DEL / "originals" / layout / "bars.csv"
        di.value.save_as(str(csv_path))
        print(f"  exported {layout}: foot.png {foot_path.stat().st_size}B, bars.png {bars_path.stat().st_size}B, csv {csv_path.stat().st_size}B")


def write_png_check():
    ad_foot = DEL / "originals" / "AD" / "foot.png"
    bc_foot = DEL / "originals" / "BC" / "foot.png"
    ad_bars = DEL / "originals" / "AD" / "bars.png"
    bc_bars = DEL / "originals" / "BC" / "bars.png"
    imgs = {}
    for key, path in [("footAD", ad_foot), ("footBC", bc_foot), ("barsAD", ad_bars), ("barsBC", bc_bars)]:
        im = Image.open(path).convert("RGBA")
        imgs[key] = np.asarray(im)
    foot_same = imgs["footAD"].shape == imgs["footBC"].shape and np.array_equal(imgs["footAD"], imgs["footBC"])
    bars_diff = not np.array_equal(imgs["barsAD"], imgs["barsBC"])
    info = {
        "footSize": [int(imgs["footAD"].shape[1]), int(imgs["footAD"].shape[0])],
        "footPixelIdentical": bool(foot_same),
        "footByteIdentical": sha256(ad_foot) == sha256(bc_foot),
        "footSha256": {"AD": sha256(ad_foot), "BC": sha256(bc_foot)},
        "barsPixelDiffer": bool(bars_diff),
        "barsSha256": {"AD": sha256(ad_bars), "BC": sha256(bc_bars)},
    }
    (DEL / "png-check.json").write_text(json.dumps(info, indent=2) + "\n")
    check("两张原脚图逐像相同（PIL 像素比对）", foot_same, json.dumps(info["footSha256"]))
    check("两张原杆图因斜撑不同而像素不同", bars_diff)
    check("脚图尺寸为画布 560x304", info["footSize"] == [560, 304], info["footSize"])
    return info


def exercise_originals(page):
    page.goto(BASE + "#originals", wait_until="networkidle")
    page.click('[data-testid="tab-originals"]')
    page.wait_for_selector('[data-testid="orig-card-AD"]', timeout=20000)
    page.wait_for_selector('[data-testid="orig-card-BC"]', timeout=20000)
    page.wait_for_function(
        "document.querySelector('[data-testid=orig-badge-AD]')?.textContent.includes('通过') &&"
        " document.querySelector('[data-testid=orig-badge-BC]')?.textContent.includes('通过')", timeout=20000)
    check("AD/BC 随箱原件自动核验通过", True)
    pair = page.text_content('[data-testid="orig-pair-summary"]') or ""
    check("页面对两件脚签名相同与斜撑符号有说明", "逐数相同" in pair and "7.5" in pair, pair[:200])
    page.wait_for_function(
        "document.getElementById('orig-image-check').textContent.includes('逐像相同')", timeout=20000)
    imgcheck = page.text_content("#orig-image-check") or ""
    check("页面内 canvas/哈希比对脚图相同", "差异像素 0" in imgcheck and "字节相同：是" in imgcheck, imgcheck[:200])

    page.click('[data-testid="orig-swap-demo"]')
    page.wait_for_function(
        "document.querySelector('[data-testid=demo-verdict]')?.textContent.includes('拒收')", timeout=15000)
    swap_text = page.text_content("#orig-demo-report") or ""
    check("AD 脚图配 BC 杆票被页面拒绝", "ticket does not match" in swap_text or "不符" in swap_text or "拒收" in swap_text)

    page.click('[data-testid="orig-incomplete-demo"]')
    page.wait_for_function(
        "document.querySelector('[data-testid=demo-verdict]')?.textContent.includes('待补')", timeout=15000)
    check("不完整原件显示待补", True)
    page.screenshot(path=str(E2E / "tab-originals.png"), full_page=True)


def exercise_workorder(page):
    page.goto(BASE + "#wo", wait_until="networkidle")
    page.click('[data-testid="tab-wo"]')
    page.wait_for_selector("#wo-rows tr", timeout=15000)
    for testid, expected in [("m-BD", "22.00"), ("c-BD", "7.26000"), ("c-BC", "6.81375"),
                             ("c-AB", "7.50000"), ("c-AC", "7.91625"), ("c-CD", "7.50000"),
                             ("m-BC", "24.00"), ("m-AC", "22.00")]:
        txt = page.text_content(f'[data-testid="{testid}"]') or ""
        check(f"比较表 {testid}={expected}", expected in txt.replace(" ", ""), txt.strip())
    table = page.text_content("#wo-table") or ""
    check("AB/CD 标记被 BD 两项压住", "被 BD" in table and "两项压住" in table)
    check("AC 判为不满足限值", "不满足限值" in table)
    check("选择卡给出所选 BD 与另一装法 BC",
          page.locator('[data-testid="choice-BD"]').count() == 1 and
          page.locator('[data-testid="choice-BC"]').count() == 1)
    canon = page.text_content('[data-testid="wo-canonical-list"]') or ""
    check("随档班档列出 WO-BC-BD 与 WO-BC-BC", "WO-BC-BD" in canon and "WO-BC-BC" in canon)
    page.screenshot(path=str(E2E / "tab-wo-overview.png"), full_page=True)

    # 采纳 BD 活工单 -> 两档手柄 -> 半载存档 -> 重开 -> 满载 -> 签认
    page.click('[data-testid="choice-adopt-BD"]')
    page.wait_for_function("document.getElementById('wo-desk-id').textContent.startsWith('WO-BC-BD-')", timeout=10000)
    check("采纳后生成新的活工单 id", True, page.text_content("#wo-desk-id"))
    check("初始档数 0/2", page.text_content("#wo-step").strip() == "0 / 2", page.text_content("#wo-step"))

    page.click('[data-testid="wo-advance"]')
    page.wait_for_function("document.getElementById('wo-step').textContent === '1 / 2'")
    load1 = page.text_content("#wo-load") or ""
    check("第一档半载负载 [3,-4]", "3.00, -4.00" in load1.replace("−", "-"), load1)

    half_download = E2E / "frame-live-BD-half.json"
    with page.expect_download(timeout=15000) as di:
        page.click('[data-testid="wo-save"]')
    di.value.save_as(str(half_download))
    saved_half = json.loads(half_download.read_text())
    check("半载班档是合法 load@1 且 events=[load]",
          saved_half.get("schema") == "rivet-frame/load@1" and saved_half.get("events") == ["load"] and
          saved_half["config"] == {"layout": "BC", "heavy": "BD"}, json.dumps(saved_half))

    page.set_input_files('[data-testid="wo-open"]', str(half_download))
    page.wait_for_function("document.getElementById('wo-step').textContent === '1 / 2'", timeout=10000)
    signoffs = page.text_content("#wo-signoffs") or ""
    check("半载班档经重开回到档数 1 并留重签注", "重开" in signoffs, signoffs[:200])

    page.click('[data-testid="wo-advance"]')
    page.wait_for_function("document.getElementById('wo-step').textContent === '2 / 2'")
    work2 = page.text_content("#wo-work") or ""
    mat2 = page.text_content("#wo-material") or ""
    check("WO 台面满载 C=7.26000", "7.26000" in work2, work2)
    check("WO 台面材量 M=22.00", "22.00" in mat2, mat2)

    signed_path = E2E / "wo-live-BD-signed.json"
    with page.expect_download(timeout=15000) as di:
        page.click('[data-testid="wo-sign"]')
    di.value.save_as(str(signed_path))
    signed = json.loads(signed_path.read_text())
    check("签认工单 schema/指标/签认齐全",
          signed.get("schema") == "rivet-frame/work-order@1" and
          signed["results"]["material"] == 22 and
          abs(signed["results"]["compliance"] - 7.26) < 1e-9 and
          len(signed["execution"]["signoffs"]) >= 3 and
          signed["execution"]["status"] == "completed",
          json.dumps({"id": signed.get("woId"), "signoffs": len(signed["execution"]["signoffs"])}))
    page.wait_for_selector('#wo-ledger .ledger-item', timeout=10000)
    ledger_text = page.text_content('[data-testid="wo-ledger"]') or ""
    check("签认后本机台账可找回该工单", signed["woId"] in ledger_text)
    page.screenshot(path=str(E2E / "tab-wo-completed.png"), full_page=True)
    return signed["woId"]


def exercise_bench_original_handle(page):
    """用首页原 Open frame + 原 Apply handle 把随档半载 BD 班档走到满载。"""
    page.goto(BASE, wait_until="networkidle")
    page.set_input_files("#open", str(DEL / "archives" / "frame-BC-BD-half.json"))
    page.wait_for_function("document.getElementById('step').textContent === '1'", timeout=10000)
    check("首页原 Open 重开 BC-BD 半载班档",
          page.eval_on_selector("#layout", "el => el.value") == "BC" and
          page.eval_on_selector("#heavy", "el => el.value") == "BD",
          f"layout={page.eval_on_selector('#layout','el=>el.value')} heavy={page.eval_on_selector('#heavy','el=>el.value')}")
    page.click("#advance")
    page.wait_for_function("document.getElementById('step').textContent === '2'", timeout=10000)
    work = page.text_content("#work") or ""
    mat = page.text_content("#material") or ""
    check("首页原手柄第二档到满载且 C=7.26000/M=22.00", "7.26000" in work and "22.00" in mat, f"work={work} material={mat}")
    page.click("#view")  # no-op focus safety
    page.select_option("#view", "bars")
    page.wait_for_timeout(300)
    page.locator("#board").screenshot(path=str(E2E / "bench-BC-BD-full-bars.png"))
    page.select_option("#view", "feet")
    page.wait_for_timeout(300)
    page.locator("#board").screenshot(path=str(E2E / "bench-BC-BD-full-feet.png"))


def exercise_sleeve(page):
    page.goto(BASE + "#sleeve", wait_until="networkidle")
    page.click('[data-testid="tab-sleeve"]')
    page.wait_for_selector('[data-testid="sl-source-readouts"] dd', timeout=20000)
    page.wait_for_function(
        "Array.from(document.getElementById('sl-source').options).some(o=>o.value==='WO-BC-BD')", timeout=10000)
    page.select_option("#sl-source", "WO-BC-BD")
    src = page.text_content('[data-testid="sl-source-readouts"]') or ""
    check("套卡站来源快照重算 BC N=-7.5000（压）", "-7.5000" in src and "受压" in src, src[:300])

    page.wait_for_function(
        "document.querySelector('[data-testid=sl-verdict]')?.textContent.includes('收')", timeout=15000)
    default_result = page.text_content('[data-testid="sl-result-body"]') or ""
    check("默认 L=3 随档卡判定收且 Pcr=8.726646", "收" in (page.text_content('[data-testid=sl-verdict]') or "")
          and "8.726646" in default_result, default_result[:300])

    page.click('[data-testid="sl-issue-l3"]')
    page.wait_for_function(
        "document.querySelector('[data-testid=sl-result-body]')?.textContent.includes('8.726646')", timeout=10000)
    r3 = page.text_content('[data-testid="sl-result-body"]') or ""
    check("页面签发 L=3 卡：实际压力 7.5 < Pcr 8.726646 → 收",
          "7.5000" in r3 and "8.726646" in r3 and "逐像" not in r3)

    page.click('[data-testid="sl-issue-l5"]')
    page.wait_for_function(
        "document.querySelector('[data-testid=sl-verdict]')?.textContent.includes('退')", timeout=10000)
    r5 = page.text_content('[data-testid="sl-result-body"]') or ""
    check("页面签发 L=5 卡：7.5 > Pcr=π=3.141593 → 退",
          "3.141593" in r5 and "退" in (page.text_content('[data-testid=sl-verdict]') or ""), r5[:300])

    page.click('[data-testid="sl-issue-missing"]')
    page.wait_for_function(
        "document.querySelector('[data-testid=sl-verdict]')?.textContent.includes('待补')", timeout=10000)
    check("缺套读数 → 待补", "待补" in (page.text_content('[data-testid=sl-verdict]') or ""))

    page.click('[data-testid="sl-trap"]')
    page.wait_for_function("document.getElementById('sl-result').textContent.includes('tampered')", timeout=10000)
    trap = page.text_content("#sl-result") or ""
    check("压力错填正拉被校验识破（sign tampered）", "tampered" in trap, trap[:300])

    check("台账含两张独立 canonical 套卡 L3/L5",
          page.locator('[data-testid="sleeve-card-SC-WO-BC-BD-L3"]').count() == 1 and
          page.locator('[data-testid="sleeve-card-SC-WO-BC-BD-L5"]').count() == 1)
    page.click('[data-testid="sleeve-card-SC-WO-BC-BD-L5"]')
    page.wait_for_function(
        "document.querySelector('[data-testid=sl-verdict]')?.textContent.includes('退')", timeout=10000)
    review = page.text_content('[data-testid="sl-result-body"]') or ""
    check("点开台账 L5 卡可复核完整判定（压力/截面/临界）",
          "3.141593" in review and "0.07957747" in review and "A=1" in (page.text_content('[data-testid="sl-source-readouts"]') or ""))
    page.screenshot(path=str(E2E / "tab-sleeve.png"), full_page=True)


def main():
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
                              cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if not wait_port(PORT):
            raise RuntimeError("static server did not start")
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=CHROME,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"],
                env=dict(os.environ, LD_LIBRARY_PATH=LIBPATH),
            )
            page = browser.new_page(viewport={"width": 1360, "height": 1000})
            page.on("pageerror", lambda err: page_errors.append(str(err)))

            export_bench_artifacts(page)
            write_png_check()
            exercise_originals(page)
            exercise_workorder(page)
            exercise_bench_original_handle(page)
            exercise_sleeve(page)
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()

    report = {"results": results, "pageErrors": page_errors,
             "passed": sum(1 for r in results if r["ok"]), "failed": sum(1 for r in results if not r["ok"])}
    (E2E / "e2e-report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    print(f"\n=== browser check: {report['passed']} passed, {report['failed']} failed; pageErrors={len(page_errors)} ===")
    if page_errors:
        print("PAGE ERRORS:\n" + "\n".join(page_errors[:10]))
    if report["failed"] or page_errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
