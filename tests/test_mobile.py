"""スマートフォン対応（ユーザー要望 2026-12-15）
指で操作する画面では：
・ドロップの案内を「タップして選ぶ」に替え、ファイルを選ぶ画面で2つまとめて選ぶと左右に入る
・フォルダは選べないので、フォルダ比較の切り替えを出さない
・テキスト比較は最初から長い行を折り返す（行の後ろが画面の外で見えなくならないように）
・重ね合わせは表示の設定のパネルを最初はたたみ、表示領域を広く取る
・ページ表示と重ね合わせは、2本指で広げる・つまむと、画面全体ではなく文書を拡大・縮小する
PC（マウスの画面）は今までどおり"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O, SAMPLES

S = SAMPLES + '00_共通サンプル（形式別）/'
WORD = (S + '07_Word/議事録_初版.docx', S + '07_Word/議事録_修正版.docx')
PDF = (S + '10_PDF_テキスト/見積書_初回.pdf', S + '10_PDF_テキスト/見積書_再提出.pdf')


async def pinch(t, sel, scale, steps=8):
    """sel の要素の真ん中で、2本の指の間を scale 倍に広げる（1 より小さければつまむ）"""
    cdp = await t.ctx.new_cdp_session(t.page)
    r = await t.js(f"(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector('{sel}').getBoundingClientRect())")
    cx, cy = r
    d0 = 60
    async def ev(type_, d):
        pts = [] if type_ == 'touchEnd' else [{'x': cx - d, 'y': cy, 'id': 1}, {'x': cx + d, 'y': cy, 'id': 2}]
        await cdp.send('Input.dispatchTouchEvent', {'type': type_, 'touchPoints': pts})
    await ev('touchStart', d0)
    for i in range(1, steps + 1):
        await ev('touchMove', d0 * (1 + (scale - 1) * i / steps))
        await t.page.wait_for_timeout(30)
    await ev('touchEnd', 0)
    await t.page.wait_for_timeout(400)
    await cdp.detach()


async def main():
    os.makedirs(O, exist_ok=True)
    async with Tool(O, 390, 844, mobile=True) as t:
        ck = t.check
        ck('指で操作する画面として扱う', await t.js("document.documentElement.classList.contains('touch')"))
        ck('ファイル欄の案内は「タップして選択」', 'タップ' in await t.page.inner_text('.slot[data-side="0"] .fname'), await t.page.inner_text('.slot[data-side="0"] .fname'))
        hint = await t.page.inner_text('#textHint')
        ck('最初の案内も「タップ」で、「ドロップ」とは言わない', 'タップ' in hint and 'ドロップ' not in hint, hint)
        ck('フォルダ比較の切り替えを出さない', not await t.page.is_visible('#modeSw'))
        await t.shot('mobile_start')

        # 2つまとめて選ぶと左右に入る
        await t.page.set_input_files('.slot[data-side="0"] input[type=file]', list(WORD))
        await t.wait_for("S[0] && S[1] && TV.st.blocks", 60)
        ck('2つまとめて選ぶと左右に入る', await t.js("[S[0].name, S[1].name]") == [os.path.basename(WORD[0]), os.path.basename(WORD[1])], await t.js("[S[0] && S[0].name, S[1] && S[1].name]"))
        await t.page.wait_for_timeout(800)
        ck('狭い画面では、最初から長い行を折り返す', await t.js("Settings.get('wrap') === true") and await t.page.is_visible('#wrapView'))
        # 折り返しているので、行の中身が横にはみ出さない
        over = await t.js("[...document.querySelectorAll('#wrapView .tx')].filter(e => e.scrollWidth > e.clientWidth + 2).length")
        ck('行の後ろが画面の外に切れない', over == 0, over)
        ck('ページが横にはみ出さない', await t.js("document.documentElement.scrollWidth <= innerWidth"))
        await t.shot('mobile_text')

        # ページ表示：2本指で拡大
        await t.tab('page'); await t.page.wait_for_timeout(1500)
        side = await t.js("document.querySelector('#pvShow').value")
        sc = f'.pv-col[data-side="{side}"] .pv-scroll'
        z0 = await t.js("(PV.st.sides[0] || PV.st.sides[1]).z")
        await pinch(t, sc, 2.0)
        z1 = await t.js("(PV.st.sides[0] || PV.st.sides[1]).z")
        ck('ページ表示：2本指で広げると拡大する', z1 > z0 * 1.6, (z0, z1))
        ck('ページ表示：画面全体は拡大しない', await t.js("visualViewport.scale") == 1)
        ck('ページ表示：倍率の欄に今の倍率を出す', await t.js("document.querySelector('#zSel').selectedOptions[0].textContent.endsWith('%')"), await t.js("document.querySelector('#zSel').value"))
        ck('ページ表示：倍率を覚える', await t.js("String(store.get('pv:zoom')) === PV.st.zoom"))
        await pinch(t, sc, 0.5)
        z2 = await t.js("(PV.st.sides[0] || PV.st.sides[1]).z")
        ck('ページ表示：つまむと縮小する', z2 < z1 * 0.7, (z1, z2))
        ck('ページ表示：その他の倍率の項目は1つだけ', await t.js("document.querySelectorAll('#zSel option[data-custom]').length") == 1)
        await t.shot('mobile_page')

        # 重ね合わせ：表示の設定は最初はたたむ。2本指で拡大
        await t.load(*PDF)
        if await t.js('App.tab') != 'overlay': await t.tab('overlay')
        await t.wait_for("OV.st.cur && OV.st.cur.regions", 60); await t.page.wait_for_timeout(500)
        ck('重ね合わせ：表示の設定は最初はたたんでおく', not await t.page.is_visible('#ovSetPanel') and await t.page.is_visible('.dk-tab[data-dock=set]'))
        ck('重ね合わせ：結果は開いている', await t.page.is_visible('#ovResPanel'))
        w0 = await t.js("document.querySelector('#ovView canvas').getBoundingClientRect().width")
        await pinch(t, '#ovView', 2.0)
        w1 = await t.js("document.querySelector('#ovView canvas').getBoundingClientRect().width")
        ck('重ね合わせ：2本指で広げると拡大する', w1 > w0 * 1.6, (w0, w1))
        ck('重ね合わせ：画面全体は拡大しない', await t.js("visualViewport.scale") == 1)
        await t.shot('mobile_overlay')
        t.finish()

    # ---- PC（マウスの画面）は今までどおり ----
    async with Tool(O, 1366, 768) as t:
        ck = t.check
        ck('PC：指で操作する画面としては扱わない', not await t.js("document.documentElement.classList.contains('touch')"))
        ck('PC：案内は「ドロップ」のまま', 'ドロップ' in await t.page.inner_text('.slot[data-side="0"] .fname'))
        ck('PC：フォルダ比較の切り替えを出す', await t.page.is_visible('#modeSw'))
        ck('PC：長い行は既定で折り返さない', await t.js("Settings.get('wrap') === false"))
        # PC でも、選ぶ画面で2つまとめて選べば左右に入る
        await t.page.set_input_files('.slot[data-side="1"] input[type=file]', list(WORD))
        await t.wait_for("S[0] && S[1]", 60)
        ck('PC：2つまとめて選ぶと左右に入る', await t.js("[S[0].name, S[1].name]") == [os.path.basename(WORD[0]), os.path.basename(WORD[1])])
        t.finish()

asyncio.run(main())
