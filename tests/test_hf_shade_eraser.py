"""重ね合わせの検査範囲の灰色表示と、タブレットでの消しゴム（利用者の要望・報告 2026-12-19）
・「検出範囲として外す場合に検査範囲外をグレーアウトしてください。グレーアウト表示はオン・オフできるチェックボックスを」
・「上下の幅で外す」を選ぶと、その場で上端・下端の mm を入れられる
・「タブレットからだとペンの消去効かなくない？」：指・ペンでは、なぞるとスクロールに取られ、線をぴったり押さないと消えなかった。
  描く道具・消しゴムの間はページの上でスクロールしない。消しゴムは押した所の近く（画面で約 12px）を消し、なぞると通った注釈を消す"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O
import test_page_pin as PP

PIX = "(() => { const cv = OV.st.cur && OV.st.cur.out; if (!cv) return null; const x = cv.getContext('2d').getImageData(Math.round(cv.width * 0.05), Y, 1, 1).data; return [x[0], x[1], x[2]]; })()"


async def touch(t, cdp, pts, wait=16):
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': pts[0][0], 'y': pts[0][1]}]})
    for x, y in pts[1:]:
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y}]}); await t.page.wait_for_timeout(wait)
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await t.page.wait_for_timeout(400)


async def main():
    PP.make()
    async with Tool(O, 1440, 900, ov_scroll=False) as t:
        ck = t.check
        await t.load(PP.A, PP.B); await t.tab('overlay'); await t.wait_for('PageMatch.computed()', 60); await t.wait_idle(); await t.page.wait_for_timeout(800)
        ck('ページ全体のときは mm の欄・灰色のチェックを出さない', not await t.page.is_visible('#ovHfMm') and not await t.page.is_visible('#ovHfShadeRow'))
        await t.page.select_option('#ovHf', 'mm'); await t.page.wait_for_timeout(300)
        await t.page.fill('#ovHfTop', '25'); await t.page.dispatch_event('#ovHfTop', 'change')
        await t.page.fill('#ovHfBottom', '25'); await t.page.dispatch_event('#ovHfBottom', 'change')
        await t.page.wait_for_timeout(1500); await t.wait_idle()
        ck('上下の幅で外すと mm の欄と灰色のチェックを出す（既定でオン）', await t.page.is_visible('#ovHfMm') and await t.page.is_visible('#ovHfShadeRow') and await t.page.is_checked('#ovHfShade'))
        y = "Math.round(OV.st.cur.out.height * 0.01)"
        on = await t.js(PIX.replace('Y', y)); mid = await t.js(PIX.replace('Y', 'Math.round(OV.st.cur.out.height * 0.5)'))
        ck('外した上端の帯を灰色で覆う（中ほどは白いまま）', on and mid and max(on) < 215 and min(mid) > 240, [on, mid])
        await t.page.click('#ovHfShade'); await t.page.wait_for_timeout(1200); await t.wait_idle()
        off = await t.js(PIX.replace('Y', y))
        ck('チェックを外すと灰色にしない', off and min(off) > 240 and not await t.js("Settings.get('ovHfShade')"), off)
        await t.page.click('#ovHfShade'); await t.page.wait_for_timeout(300)
        for m in ('side', 'overlay', 'swipe', 'blink'):
            await t.click(f'#ovModes button[data-mode="{m}"]'); await t.page.wait_for_timeout(1500); await t.wait_idle()
            cv = "(OV.st.cur.side ? OV.st.cur.side.canvases[1] : OV.st.cur.out)"
            px = await t.js(f"(() => {{ const cv = {cv}; const x = cv.getContext('2d').getImageData(Math.round(cv.width * 0.05), Math.round(cv.height * 0.01), 1, 1).data; return [x[0], x[1], x[2]]; }})()")
            ck(f'{m}：外した帯を灰色で覆う', max(px) < 215, px)
        await t.click('#ovModes button[data-mode="diff"]'); await t.page.select_option('#ovHf', 'off'); await t.page.wait_for_timeout(300)
        ck('ページ全体に戻すと欄を隠す', not await t.page.is_visible('#ovHfMm') and not await t.page.is_visible('#ovHfShadeRow'))
        t.finish()

    # ---- タブレット：指でペン・消しゴム ----
    async with Tool(O, 1024, 1366, mobile=True) as t:
        ck = t.check
        await t.load(PP.A, PP.B); await t.tab('page'); await t.page.wait_for_timeout(2500)
        cdp = await t.page.context.new_cdp_session(t.page)
        n = "JSON.stringify(PV.st.ann[0][0] || [])"
        await t.js("document.querySelector('#toolGrp button[data-tool=\"pen\"]').click()"); await t.page.wait_for_timeout(300)
        bb = await t.page.locator('.pv-col').first.locator('.pv-page').first.bounding_box()
        x0, y0 = bb['x'] + bb['width'] * 0.3, bb['y'] + bb['height'] * 0.3
        st0 = await t.js("document.querySelector('.pv-scroll').scrollTop")
        await touch(t, cdp, [(x0 + 6 * k, y0 + 2 * k) for k in range(15)])
        a = await t.js("PV.st.ann[0][0] ? PV.st.ann[0][0].map(x => x.p ? x.p.length : 0) : []")
        ck('指でなぞると最後まで線を描く（スクロールに取られない）', a and a[0] >= 12 and await t.js("document.querySelector('.pv-scroll').scrollTop") == st0, [a, st0])
        await touch(t, cdp, [(x0, y0 + 60 + 4 * k) for k in range(12)])   # 2本目（縦の線）
        ck('2本目も描ける', len(await t.js("PV.st.ann[0][0]")) == 2)
        await t.js("document.querySelector('#toolGrp button[data-tool=\"eraser\"]').click()"); await t.page.wait_for_timeout(300)
        await touch(t, cdp, [(x0 + 30, y0 + 10 + 8)])   # 線から 8px 外れた所を押す
        ck('消しゴム：線から少し外れた所を押しても消える', len(await t.js("PV.st.ann[0][0]")) == 1, await t.js(n))
        await t.js("document.querySelector('#toolGrp button[data-tool=\"pen\"]').click()"); await t.page.wait_for_timeout(200)
        await touch(t, cdp, [(x0 + 6 * k, y0 + 2 * k) for k in range(15)])
        await t.js("document.querySelector('#toolGrp button[data-tool=\"eraser\"]').click()"); await t.page.wait_for_timeout(200)
        await touch(t, cdp, [(x0 - 20 + 80 * k / 15, y0 + 90 - 100 * k / 15) for k in range(16)])   # 2本をまたいでなぞる
        ck('消しゴム：なぞると通った注釈をまとめて消す', len(await t.js("PV.st.ann[0][0]")) == 0, await t.js(n))
        await t.js("document.querySelector('#annUndo').click()"); await t.page.wait_for_timeout(300)
        ck('なぞって消した分は1回の「元に戻す」で戻る', len(await t.js("PV.st.ann[0][0]")) == 2)
        t.finish()


if __name__ == "__main__":
    asyncio.run(main())
