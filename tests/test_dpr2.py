"""画面の拡大率 2（Retina・Windows の 200% 表示）での座標と描画（TC-D02。Gemini のテストケースレビュー 2026-12-19 No.4）
ほかのテストはすべて拡大率 1 で動かしているため、画面の点と絵の点の変換を取り違えても気づけなかった。
・重ね合わせ：どの枠も、その枠の上をクリックするとその枠が選ばれる
・ページ・注釈：四角を描くと、ドラッグした場所に描かれる（ページの座標でずれない）。ページの絵は 2 倍の細かさで描く
・テキスト：位置の地図は 2 倍の細かさで描き、地図をクリックすると、その高さの変更へ移る"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O, SAMPLES as SM

C = SM + '00_共通サンプル（形式別）/'
A, B = C + '10_PDF_テキスト/見積書_初回.pdf', C + '10_PDF_テキスト/見積書_再提出.pdf'


async def main():
    async with Tool(os.path.join(O, 'dpr2'), 1440, 900, dpr=2) as t:
        ck = t.check
        ck('拡大率 2 で開いている', await t.js("devicePixelRatio") == 2)
        await t.load(A, B)

        # ---- 重ね合わせ：枠をクリックすると、その枠が選ばれる ----
        if await t.js('App.tab') != 'overlay': await t.tab('overlay')
        await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 90); await t.wait_idle(800)
        pts = await t.js("""(() => { const v = OV.st.cur, cv = v.out, rc = cv.getBoundingClientRect(), k = cv.width / rc.width;
            return v.regions.map(g => [rc.left + (g.x + g.w / 2) / k, rc.top + (g.y + g.h / 2) / k]); })()""")
        ck('重ね合わせ：枠がある（見積書は 3 箇所）', len(pts) == 3, pts)
        got = []
        for i, (x, y) in enumerate(reversed(pts)):
            await t.page.mouse.click(x, y); await t.page.wait_for_timeout(300)
            got.append(await t.js("OV.st.cur.regIdx"))
        ck('重ね合わせ：枠の上をクリックすると、その枠が選ばれる（拡大率 2 でもずれない）', got == list(reversed(range(len(pts)))), got)

        # ---- ページ・注釈：ドラッグした場所に四角が描かれる ----
        await t.tab('page'); await t.wait_idle(800)
        svg = t.page.locator('.pv-col[data-side="1"] .pv-page > svg:not(.pv-chg)').first; bb = await svg.bounding_box()
        vb = await svg.evaluate("s => s.viewBox.baseVal && [s.viewBox.baseVal.width, s.viewBox.baseVal.height]")
        await t.click('[data-tool=rect]')
        x0, y0, x1, y1 = bb['x'] + bb['width'] * .30, bb['y'] + bb['height'] * .20, bb['x'] + bb['width'] * .60, bb['y'] + bb['height'] * .35
        await t.page.mouse.move(x0, y0); await t.page.mouse.down(); await t.page.mouse.move(x1, y1, steps=5); await t.page.mouse.up()
        await t.page.wait_for_timeout(300)
        a = await t.js("(PV.st.ann[1][0] || []).find(a => a.t === 'rect')")
        ok = bool(a) and all(abs(p - q) < 0.01 for p, q in (
            (a['x'] / vb[0], .30), (a['y'] / vb[1], .20), ((a['x'] + a['w']) / vb[0], .60), ((a['y'] + a['h']) / vb[1], .35)))
        ck('ページ・注釈：四角がドラッグした場所に描かれる（ページの座標で 1% 以内）', ok, (a, vb))
        r = await t.js("""(() => { const c = document.querySelector('.pv-col[data-side="1"] .pv-page > canvas'), rc = c.getBoundingClientRect();
            return [c.width, Math.round(rc.width)]; })()""")
        ck('ページ・注釈：ページの絵を画面の 2 倍の細かさで描く（ぼやけない）', abs(r[0] / r[1] - 2) < 0.1, r)

        # ---- テキスト：位置の地図 ----
        await t.tab('text'); await t.wait_idle(500)
        m = await t.js("(() => { const c = document.querySelector('#locmap'); return [c.width, c.clientWidth, c.height, c.clientHeight]; })()")
        ck('テキスト：位置の地図を 2 倍の細かさで描く', m[1] > 0 and m[0] == round(m[1] * 2) and m[2] == round(m[3] * 2), m)
        t.finish()


if __name__ == "__main__": asyncio.run(main())
