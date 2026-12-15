"""スマートフォン対応（ユーザー要望 2026-12-15）
指で操作する画面では：
・ドロップの案内を「タップして選ぶ」に替え、ファイルを選ぶ画面で2つまとめて選ぶと左右に入る
・フォルダは選べないので、フォルダ比較の切り替えを出さない
・テキスト比較は最初から長い行を折り返す（行の後ろが画面の外で見えなくならないように）
・重ね合わせは表示の設定のパネルを最初はたたみ、表示領域を広く取る
・ページ表示と重ね合わせは、2本指で広げる・つまむと、画面全体ではなく文書を拡大・縮小する
・重ね合わせは最初から全ページ表示（ページ送りよりスクロールで送る。2026-12-15 の要望）
・左右とも読み込んだら、ファイル欄は1行。文書を下へ読み進めると上下の帯を隠し、上へ戻すと出す
PC（マウスの画面）は今までどおり"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O, SAMPLES

S = SAMPLES + '00_共通サンプル（形式別）/'
WORD = (S + '07_Word/議事録_初版.docx', S + '07_Word/議事録_修正版.docx')
PDF = (S + '10_PDF_テキスト/見積書_初回.pdf', S + '10_PDF_テキスト/見積書_再提出.pdf')


def make_long():
    """12ページの文書（左右で少しずつ違う）。スクロールで読み進める確かめ用"""
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
    out = []
    for v in (1, 2):
        path = os.path.join(O, f'mobile_long_v{v}.pdf'); out.append(path)
        c = canvas.Canvas(path, pagesize=A4)
        for n in range(1, 13):
            c.setFont('HeiseiKakuGo-W5', 14); c.drawString(50, 780, f'{n}. 第{n}章')
            c.setFont('HeiseiKakuGo-W5', 10)
            for k in range(1, 16):
                c.drawString(50, 750 - k * 22, f'手順{k}：記録簿に日付と氏名を記入し、責任者の確認を受けること' + ('（変更）' if v == 2 and k == n else ''))
            c.showPage()
        c.save()
    return out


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
        ck('左右とも読み込んだら、ファイル欄は1行', await t.js("document.querySelector('#slots').offsetHeight") < 45, await t.js("document.querySelector('#slots').offsetHeight"))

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
        ck('重ね合わせ：最初から全ページを縦に並べてスクロールで送る', await t.js("!!OV.st.slots && Settings.get('ovScroll') === true"))
        w0 = await t.js("document.querySelector('#ovView canvas').getBoundingClientRect().width")
        await pinch(t, '#ovView', 2.0)
        w1 = await t.js("document.querySelector('#ovView canvas').getBoundingClientRect().width")
        ck('重ね合わせ：2本指で広げると拡大する', w1 > w0 * 1.6, (w0, w1))
        ck('重ね合わせ：画面全体は拡大しない', await t.js("visualViewport.scale") == 1)
        await t.shot('mobile_overlay')
        await t.js("document.body.classList.remove('bars-hidden')")   # 拡大でスクロールして帯が隠れていたら出す（上へ戻したのと同じ）
        # 表示方法は、ツールバーの先頭にアイコンで並べる（横スクロールの奥に隠れない）
        ck('重ね合わせ：表示方法のボタンが画面の中に見える', await t.js("[...document.querySelectorAll('#ovModes button')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })"))
        # スワイプ：境界のつまみの近くを指で横に動かすと境界が動き、離れた所では動かない（縦になぞればスクロールになる）
        # 2本指で拡大した後は境界が画面の外にあるので、幅に合わせてから
        await t.js("(z => { z.value = 'fit'; z.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#ovZoom'))")
        await t.click('#ovModes button[data-mode=swipe]'); await t.page.wait_for_timeout(1500)
        cdp = await t.ctx.new_cdp_session(t.page)
        async def drag(x0, x1, y):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y, 'id': 1}]})
            for k in range(1, 6):
                await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + (x1 - x0) * k / 5, 'y': y, 'id': 1}]}); await t.page.wait_for_timeout(30)
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await t.page.wait_for_timeout(200)
        r = await t.js("(c => { const r = c.getBoundingClientRect(); return [r.left, r.width, Math.max(r.top, 0) + 100]; })(document.querySelector('#ovView canvas.swipe'))")
        edge = r[0] + r[1] * float(await t.js("document.querySelector('#ovSwipe').value")) / 100
        v0 = float(await t.js("document.querySelector('#ovSwipe').value"))
        await drag(r[0] + 20, r[0] + 60, r[2])
        ck('スワイプ：境界から離れた所を指でなぞっても、境界は動かない', abs(float(await t.js("document.querySelector('#ovSwipe').value")) - v0) < 0.5)
        await drag(edge, edge - 80, r[2])
        ck('スワイプ：境界のつまみを指で動かすと、境界が動く', float(await t.js("document.querySelector('#ovSwipe').value")) < v0 - 10, await t.js("document.querySelector('#ovSwipe').value"))
        await cdp.detach()
        # 透かし重ね：色付けでは、両方にある線は濃く（左の色にならない）、左右の色を選ぶとその色になる
        COUNT = """(([lr, lg, lb], [rr, rg, rb]) => { const c = [...document.querySelectorAll('#ovView canvas')].find(c => c.width > 0);
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, near = (i, r, g, b) => Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) < 60;
          let L = 0, R = 0, dark = 0; for (let i = 0; i < d.length; i += 4) { if (near(i, lr, lg, lb)) L++; else if (near(i, rr, rg, rb)) R++; else if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++; }
          return [L, R, dark]; })"""
        await t.click('#ovModes button[data-mode=overlay]'); await t.page.wait_for_timeout(1200)
        await t.js("(x => { x.checked = true; x.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#ovTint'))"); await t.page.wait_for_timeout(1200)
        L, R, dark = await t.js(COUNT + "([229, 50, 45], [26, 115, 232])")
        ck('透かし重ね（色付け）：両方にある線は濃く表示し、左の色にならない', dark > L * 3 and dark > 1000, (L, R, dark))
        await t.js("(x => { x.checked = false; x.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#ovTint'))"); await t.page.wait_for_timeout(600)
        await t.js("(x => { x.value = '#00a000'; x.dispatchEvent(new Event('input', { bubbles: true })); })(document.querySelector('#ovColL'))"); await t.page.wait_for_timeout(1200)
        ck('透かし重ね：色を選ぶと「色を付けて見分ける」がオンになる', await t.js("document.querySelector('#ovTint').checked"))
        L2, _, _ = await t.js(COUNT + "([0, 160, 0], [26, 115, 232])")
        ck('透かし重ね：選んだ左の色で表示する（選んでいる途中でも描き直す）', L2 > 50, L2)
        await t.js("(x => { x.value = '#e5322d'; x.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#ovColL'))")
        await t.js("(x => { x.checked = false; x.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#ovTint'))")
        await t.click('#ovModes button[data-mode=diff]'); await t.page.wait_for_timeout(500)

        a, b = make_long()
        await t.load(a, b)
        if await t.js('App.tab') != 'text': await t.tab('text')
        await t.wait_for("TV.st.blocks && document.querySelector('#wrapView').scrollHeight > 2000", 60); await t.page.wait_for_timeout(500)
        # 長い文書：下へ読み進めると帯を隠し、見ていた所は画面の上で動かない。上へ戻すと出す
        await t.page.mouse.move(195, 500)
        for i in range(5): await t.page.mouse.wheel(0, 120); await t.page.wait_for_timeout(120)
        await t.page.wait_for_timeout(500)
        ck('下へ読み進めると上下の帯を隠す', await t.js("document.body.classList.contains('bars-hidden')") and not await t.page.is_visible('#top') and not await t.page.is_visible('#textStatus'))
        ck('帯を隠すと、文書が画面の上から始まる', await t.js("document.querySelector('#wrapView').getBoundingClientRect().top") < 5)
        for i in range(3): await t.page.mouse.wheel(0, -120); await t.page.wait_for_timeout(120)
        await t.page.wait_for_timeout(500)
        ck('上へ戻すと帯を出す', not await t.js("document.body.classList.contains('bars-hidden')") and await t.page.is_visible('#top'))
        await t.shot('mobile_bars')
        # 並べて表示（全ページ）：先の数ページは先に描いておき、通り過ぎたページも捨てずに残す（戻ったときに待たせない）
        await t.tab('overlay'); await t.js("document.body.classList.remove('bars-hidden')")
        await t.click('#ovModes button[data-mode=side]')
        await t.wait_for("OV.st.slots && OV.st.slots.length >= 12 && OV.st.slots[4].v && !OV.st.slots[4].v.lite", 60)
        ck('並べて表示：今のページの先（4ページ先）まで先に描いておく', await t.js("OV.st.slots.slice(0, 5).every(s => s.v && !s.v.lite)"))
        await t.js("document.querySelector('#ovView').scrollTop = document.querySelector('#ovView').scrollHeight")
        await t.wait_for("OV.st.slots[11].v && !OV.st.slots[11].v.lite", 60); await t.page.wait_for_timeout(500)
        ck('並べて表示：通り過ぎたページも残しておく（戻ったときに描き直さない）', await t.js("!!OV.st.slots[0].v && !OV.st.slots[0].body.querySelector('.ov-ph')"))
        ck('並べて表示：変更箇所を調べた結果を示す', await t.js("OV.st.slots.filter(s => s.v && s.v.side && s.v.side.res).length") >= 10)
        t.finish()

    # ---- PC（マウスの画面）は今までどおり ----
    async with Tool(O, 1366, 768) as t:
        ck = t.check
        ck('PC：指で操作する画面としては扱わない', not await t.js("document.documentElement.classList.contains('touch')"))
        ck('PC：案内は「ドロップ」のまま', 'ドロップ' in await t.page.inner_text('.slot[data-side="0"] .fname'))
        ck('PC：フォルダ比較の切り替えを出す', await t.page.is_visible('#modeSw'))
        ck('PC：長い行は既定で折り返さない', await t.js("Settings.get('wrap') === false"))
        ck('PC：重ね合わせは既定で1ページ表示', await t.js("Settings.get('ovScroll') === false"))
        # PC でも、選ぶ画面で2つまとめて選べば左右に入る
        await t.page.set_input_files('.slot[data-side="1"] input[type=file]', list(WORD))
        await t.wait_for("S[0] && S[1]", 60)
        ck('PC：2つまとめて選ぶと左右に入る', await t.js("[S[0].name, S[1].name]") == [os.path.basename(WORD[0]), os.path.basename(WORD[1])])
        t.finish()

asyncio.run(main())
