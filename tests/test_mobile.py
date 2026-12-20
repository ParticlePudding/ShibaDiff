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
import asyncio, re, sys, os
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
        ck('最初の案内は「ドロップ」とは言わず、ファイルを選ぶボタンを出す', 'ドロップ' not in hint and await t.page.is_visible('#hintPick'), hint)
        ck('フォルダ比較の切り替えを出さない', not await t.page.is_visible('#modeSw'))
        await t.shot('mobile_start')

        # 2つまとめて選ぶと左右に入る
        await t.page.set_input_files('.slot[data-side="0"] input[type=file]', list(WORD))
        await t.wait_for("!!(S[0] && S[1] && TV.st.blocks)", 60)
        ck('2つまとめて選ぶと左右に入る', await t.js("[S[0].name, S[1].name]") == [os.path.basename(WORD[0]), os.path.basename(WORD[1])], await t.js("[S[0] && S[0].name, S[1] && S[1].name]"))
        await t.page.wait_for_timeout(800)
        ck('狭い画面では、最初から長い行を折り返す', await t.js("Settings.get('wrap') === true") and await t.page.is_visible('#wrapView'))
        # 折り返しているので、行の中身が横にはみ出さない
        over = await t.js("[...document.querySelectorAll('#wrapView .tx')].filter(e => e.scrollWidth > e.clientWidth + 2).length")
        ck('行の後ろが画面の外に切れない', over == 0, over)
        ck('ページが横にはみ出さない', await t.js("document.documentElement.scrollWidth <= innerWidth"))
        await t.shot('mobile_text')
        ck('大きなファイル欄は出さず、上にファイル名だけ出す', not await t.page.is_visible('#slots')
           and await t.page.inner_text('#mTop .m-file[data-side="0"] .nm') == os.path.basename(WORD[0]))

        # スマートフォン用の画面：横にスクロールするツールバーは出さず、下のタブとメニュー、右下のよく使う操作で使う
        ck('スマホ用の画面になる', await t.js("document.documentElement.classList.contains('m')"))
        ck('PC 用のヘッダ・ツールバーは出さない', not await t.page.is_visible('#top') and not await t.js("[...document.querySelectorAll('.toolbar')].some(b => b.offsetParent)"))
        ck('下にタブとメニューがある', await t.page.is_visible('#mNav button[data-tab=text]') and await t.page.is_visible('#mNav button[data-tab=menu]'))
        ck('下のタブで今のタブが分かる', await t.js("document.querySelector('#mNav button[data-tab=text]').classList.contains('on')"))
        ck('ボタンはどれも画面の中', await t.js("[...document.querySelectorAll('#mNav button, #mFab button, #mTop button')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; })"))
        cur0 = await t.js("TV.st.cur")
        await t.click('#mFab button[aria-label=次の変更]'); await t.page.wait_for_timeout(300)
        ck('右下の「次」で次の変更へ', await t.js("TV.st.cur") == cur0 + 1, (cur0, await t.js("TV.st.cur")))
        await t.page.wait_for_timeout(200)
        cnt = await t.page.inner_text('#mFab .m-cnt')
        ck('右下に今の変更の番号と数（2 / n）', cnt == f"変更 {cur0 + 2} / {await t.js('TV.st.blocks.length')}", cnt)
        ck('検索欄の案内はスマホ向け', await t.js("document.querySelector('#searchBox').placeholder") == '文字を検索')
        await t.click('#mNav button[data-tab=menu]'); await t.page.wait_for_timeout(400)
        ck('メニューを押すと、下から操作の一覧が出る', await t.page.is_visible('#mSheet .m-panel') and await t.page.inner_text('#mSheetT') == 'メニュー')
        txt = await t.page.inner_text('#mSheet .m-body')
        ck('メニューに比較条件・検索・保存が名前付きで並ぶ', all(w in txt for w in ['比較条件', '検索', 'レポートを保存', '大文字・小文字を区別しない', '最初の変更', '変更一覧']), txt[:200])
        secs = await t.js("[...document.querySelectorAll('#mSheet .m-sec')].map(e => e.textContent)")
        ck('テキストのメニューは 検索→表示→比較条件→変更の移動→保存 の順', secs[:5] == ['検索', '表示', '比較条件', '変更の移動', '保存'], secs)
        ck('比較条件の長い説明（ヘッダー・フッター）はメニューに出さない', not await t.page.is_visible('#mSheet #oHfNote'))
        ck('検索欄はメニューの中で使える', await t.js("!!document.querySelector('#mSheet #searchBox')"))
        # メニューの中のチェックは、そのまま比較に効く
        await t.click('#mSheet label:has(#oFold)'); await t.page.wait_for_timeout(500)
        ck('メニューの「違う行だけ表示」が効く', await t.js("document.querySelector('#oFold').checked"))
        await t.click('#mSheet label:has(#oFold)'); await t.page.wait_for_timeout(300)
        await t.page.keyboard.press('Escape'); await t.page.wait_for_timeout(300)
        ck('Esc でメニューを閉じる', not await t.page.is_visible('#mSheet .m-panel'))
        # つまみを下へ引くと閉じる
        await t.click('#mNav button[data-tab=menu]'); await t.page.wait_for_timeout(400)
        bb = await t.page.locator('#mSheet .m-grab').bounding_box()
        await t.js(f"""(() => {{ const g = document.querySelector('#mSheet .m-grab'), o = {{ pointerId: 7, bubbles: true, clientX: {bb['x'] + 20}, pointerType: 'touch' }};
          g.dispatchEvent(new PointerEvent('pointerdown', {{ ...o, clientY: {bb['y'] + 3} }}));
          g.dispatchEvent(new PointerEvent('pointermove', {{ ...o, clientY: {bb['y'] + 60} }}));
          g.dispatchEvent(new PointerEvent('pointermove', {{ ...o, clientY: {bb['y'] + 140} }}));
          g.dispatchEvent(new PointerEvent('pointerup', {{ ...o, clientY: {bb['y'] + 140} }})); }})()""")
        await t.page.wait_for_timeout(300)
        ck('シートのつまみを下へ引くと閉じる', not await t.page.is_visible('#mSheet .m-panel'))
        ck('閉じると、借りていた欄は元の場所に戻る', await t.js("!!document.querySelector('#tab-text .toolbar #searchBox') && !!document.querySelector('#oPop > .pop-body') && !!document.querySelector('#tab-text .toolbar #oFold')"))
        # ファイル名を押すと、ファイルの操作
        await t.click('#mTop .m-file[data-side="1"]'); await t.page.wait_for_timeout(400)
        ftxt = await t.page.inner_text('#mSheet .m-body')
        ck('ファイル名を押すと、左右のファイルの操作が出る', os.path.basename(WORD[0]) in ftxt and os.path.basename(WORD[1]) in ftxt and '左右を入れ替え' in ftxt)
        await t.click('#mSheet .m-close'); await t.page.wait_for_timeout(300)

        # ページ表示：2本指で拡大
        await t.tab('page'); await t.page.wait_for_timeout(1500)
        ck('ページ表示：右下にページ送りと今のページ', await t.page.is_visible('#mFab button[aria-label=次のページ]') and '/' in await t.page.inner_text('#mFab .m-pg'))
        # 書き込みの道具はメニューから選び、選んでいる間は右下に出して、すぐ「選択」に戻せる
        await t.click('#mNav button[data-tab=menu]'); await t.page.wait_for_timeout(400)
        psecs = await t.js("[...document.querySelectorAll('#mSheet .m-sec')].map(e => e.textContent)")
        ck('ページのメニューは表示が先、書き込みの道具はその次', psecs[:2] == ['表示', '書き込みの道具'], psecs)
        ck('片側だけのときは「スクロール連動」を薄くして使えなくする', await t.js("document.querySelector('#pvSync').disabled && document.querySelector('#pvSync').closest('label').classList.contains('off')"))
        await t.click('#mSheet .m-act:has-text("ペン")'); await t.page.wait_for_timeout(400)
        ck('ページ表示：メニューでペンを選べる', await t.js("document.querySelector('#toolGrp button[data-tool=pen]').classList.contains('on')") and not await t.page.is_visible('#mSheet .m-panel'))
        ck('ページ表示：ペンを選んでいる間は、右下に出す', 'ペン' in await t.page.inner_text('#mFab .m-tool'))
        await t.click('#mFab .m-tool'); await t.page.wait_for_timeout(300)
        ck('ページ表示：右下の道具を押すと選択に戻る', await t.js("document.querySelector('#toolGrp button[data-tool=select]').classList.contains('on')") and not await t.page.is_visible('#mFab .m-tool'))
        sv0 = await t.js("document.querySelector('#pvShow').value")
        await t.click('#mFab .m-side'); await t.page.wait_for_timeout(600)
        sv1 = await t.js("document.querySelector('#pvShow').value")
        ck('ページ表示：右下のボタンで左右を切り替える', sv0 in ('0', '1') and sv1 == ('1' if sv0 == '0' else '0') and await t.page.is_visible(f'.pv-col[data-side="{sv1}"]'), (sv0, sv1))
        await t.click('#mFab .m-side'); await t.page.wait_for_timeout(600)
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
        await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 60); await t.page.wait_for_timeout(500)
        ck('重ね合わせ：パネルは出さず、表示を画面いっぱいに使う', not await t.page.is_visible('#ovSetPanel') and not await t.page.is_visible('#ovResPanel'))
        ck('重ね合わせ：右下に表示方法・前後の変更・一覧', await t.page.is_visible('#mFab .m-mode') and await t.page.is_visible('#mFab button[aria-label=次の変更]') and '一覧' in await t.page.inner_text('#mFab'))
        cnt = (await t.page.inner_text('#mFab .m-cnt')).strip()
        m = re.fullmatch(r'変更 (\d+|–) / (\d+)', cnt); nreg = await t.js("OV.st.cur.regions.length")
        ck('重ね合わせ：右下に変更の番号（変更 n / m。m は枠の数と同じ、n は m 以下）', bool(m) and int(m.group(2)) == nreg >= 1 and (m.group(1) == '–' or 1 <= int(m.group(1)) <= int(m.group(2))), cnt)
        await t.click('#mFab button:has-text("一覧")'); await t.page.wait_for_timeout(400)
        ck('重ね合わせ：結果のシートに変更箇所の結果', await t.js("!!document.querySelector('#mSheet #ovStats')") and await t.page.is_visible('#mSheet #ovScan'))
        await t.click('#mSheet .m-close'); await t.page.wait_for_timeout(300)
        ck('重ね合わせ：閉じると結果はパネルに戻る', await t.js("!!document.querySelector('#ovResPanel #ovStats')"))
        # 表示方法は右下の札から選ぶ
        await t.click('#mFab .m-mode'); await t.page.wait_for_timeout(400)
        await t.click('#mSheet .m-act:has-text("透かし重ね")'); await t.page.wait_for_timeout(1200)
        ck('重ね合わせ：右下の札から表示方法を選べる', await t.js("OV.st.mode") == 'overlay' and '透かし' in await t.page.inner_text('#mFab .m-mode'))
        # 表示の設定はメニューの中。そこで変えた設定が効く
        await t.click('#mNav button[data-tab=menu]'); await t.page.wait_for_timeout(400)
        ck('重ね合わせ：メニューに表示の設定がある', await t.page.is_visible('#mSheet #ovTint') and await t.page.is_visible('#mSheet #ovOpacity'))
        await t.click('#mSheet label:has(#ovTint)'); await t.page.wait_for_timeout(800)
        ck('重ね合わせ：メニューの設定が効く', await t.js("document.querySelector('#ovTint').checked"))
        await t.click('#mSheet label:has(#ovTint)'); await t.page.wait_for_timeout(300)
        await t.click('#mSheet .m-act:has-text("違いを色分け")'); await t.page.wait_for_timeout(1200)
        ck('重ね合わせ：閉じると設定はパネルに戻る', await t.js("OV.st.mode === 'diff' && !!document.querySelector('#ovSetPanel #ovTint')"))
        ck('重ね合わせ：最初から全ページを縦に並べてスクロールで送る', await t.js("!!OV.st.slots && Settings.get('ovScroll') === true"))
        w0 = await t.js("document.querySelector('#ovView canvas').getBoundingClientRect().width")
        await pinch(t, '#ovView', 2.0)
        w1 = await t.js("document.querySelector('#ovView canvas').getBoundingClientRect().width")
        ck('重ね合わせ：2本指で広げると拡大する', w1 > w0 * 1.6, (w0, w1))
        ck('重ね合わせ：画面全体は拡大しない', await t.js("visualViewport.scale") == 1)
        await t.shot('mobile_overlay')
        await t.js("document.body.classList.remove('bars-hidden')")   # 拡大でスクロールして帯が隠れていたら出す（上へ戻したのと同じ）
        # スワイプ：境界のつまみの近くを指で横に動かすと境界が動き、離れた所では動かない（縦になぞればスクロールになる）
        # 2本指で拡大した後は境界が画面の外にあるので、幅に合わせてから
        await t.js("(z => { z.value = 'fit'; z.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#ovZoom'))")
        await t.js("document.querySelector('#ovModes button[data-mode=swipe]').click()"); await t.page.wait_for_timeout(1500)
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
        await t.js("document.querySelector('#ovModes button[data-mode=overlay]').click()"); await t.page.wait_for_timeout(1200)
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
        await t.js("document.querySelector('#ovModes button[data-mode=diff]').click()"); await t.page.wait_for_timeout(500)

        a, b = make_long()
        await t.load(a, b)
        if await t.js('App.tab') != 'text': await t.tab('text')
        await t.wait_for("TV.st.blocks && document.querySelector('#wrapView').scrollHeight > 2000", 60); await t.page.wait_for_timeout(500)
        # 長い文書：下へ読み進めると帯を隠し、見ていた所は画面の上で動かない。上へ戻すと出す
        await t.page.mouse.move(195, 500)
        for i in range(5): await t.page.mouse.wheel(0, 120); await t.page.wait_for_timeout(120)
        await t.page.wait_for_timeout(500)
        ck('下へ読み進めると上下の帯を隠す', await t.js("document.body.classList.contains('bars-hidden')") and not await t.page.is_visible('#mTop') and not await t.page.is_visible('#mNav'))
        ck('帯を隠しても、右下のよく使う操作は残す', await t.page.is_visible('#mFab button[aria-label=次の変更]'))
        ck('帯を隠すと、文書が画面の上から始まる', await t.js("document.querySelector('#wrapView').getBoundingClientRect().top") < 5)
        for i in range(3): await t.page.mouse.wheel(0, -120); await t.page.wait_for_timeout(120)
        await t.page.wait_for_timeout(500)
        ck('上へ戻すと帯を出す', not await t.js("document.body.classList.contains('bars-hidden')") and await t.page.is_visible('#mTop') and await t.page.is_visible('#mNav'))
        # 下までスクロールすると、最後の行が右下の浮いた操作より上に来る（隠れない）
        await t.page.wait_for_timeout(300)
        r = await t.js("""(((sel, item) => { document.body.classList.add('bars-hidden'); const v = document.querySelector(sel); v.scrollTop = v.scrollHeight; const it = [...v.querySelectorAll(item)].pop(), f = document.querySelector('#mFab');
            return [Math.round(it.getBoundingClientRect().bottom), Math.round(f.getBoundingClientRect().top)]; })('#wrapView', '.row'))"""); await t.page.wait_for_timeout(200)
        r = await t.js("""(((sel, item) => { document.body.classList.add('bars-hidden'); const v = document.querySelector(sel); v.scrollTop = v.scrollHeight; const it = [...v.querySelectorAll(item)].pop(), f = document.querySelector('#mFab');
            return [Math.round(it.getBoundingClientRect().bottom), Math.round(f.getBoundingClientRect().top)]; })('#wrapView', '.row'))""")
        ck('テキスト：下までスクロールすると、最後の行が右下の操作に隠れない（上下の帯を隠したとき）', r[0] <= r[1], r)
        await t.js("document.querySelector('#wrapView').scrollTop = 0"); await t.page.wait_for_timeout(300); await t.js("document.body.classList.remove('bars-hidden')")
        await t.shot('mobile_bars')
        # 並べて表示（全ページ）：先の数ページは先に描いておき、通り過ぎたページも捨てずに残す（戻ったときに待たせない）
        await t.tab('overlay'); await t.js("document.body.classList.remove('bars-hidden')")
        await t.js("document.querySelector('#ovModes button[data-mode=side]').click()")
        await t.wait_for("OV.st.slots && OV.st.slots.length >= 12 && OV.st.slots[4].v && !OV.st.slots[4].v.lite", 60)
        ck('並べて表示：今のページの先（4ページ先）まで先に描いておく', await t.js("OV.st.slots.slice(0, 5).every(s => s.v && !s.v.lite)"))
        await t.js("document.querySelector('#ovView').scrollTop = document.querySelector('#ovView').scrollHeight")
        await t.wait_for("OV.st.slots[11].v && !OV.st.slots[11].v.lite", 60); await t.page.wait_for_timeout(500)
        # 通り過ぎたページは、描いた画素の合計が上限（4800 万画素）に収まる間は残す。超えたら遠いページから仮の枠に戻す
        # （以前は列の中の絵を数えておらず、何ページでも残していた。Gemini コードレビュー No.7）
        r = await t.js("[OV._slotPx(), OV.st.slots.slice(5, 11).every(s => s.v && !s.body.querySelector('.ov-ph')), OV.st.slots.filter(s => !s.v).map(s => [...s.body.querySelectorAll('.ov-ph')].map(x => Math.round(x.getBoundingClientRect().height)))]")
        rb = await t.js("""(((sel, item) => { document.body.classList.add('bars-hidden'); const v = document.querySelector(sel); v.scrollTop = v.scrollHeight; const it = [...v.querySelectorAll(item)].pop(), f = document.querySelector('#mFab');
            return [Math.round(it.getBoundingClientRect().bottom), Math.round(f.getBoundingClientRect().top)]; })('#ovView', 'canvas, .ov-ph'))"""); await t.page.wait_for_timeout(300)
        rb = await t.js("""(((sel, item) => { document.body.classList.add('bars-hidden'); const v = document.querySelector(sel); v.scrollTop = v.scrollHeight; const it = [...v.querySelectorAll(item)].pop(), f = document.querySelector('#mFab');
            return [Math.round(it.getBoundingClientRect().bottom), Math.round(f.getBoundingClientRect().top)]; })('#ovView', 'canvas, .ov-ph'))""")
        ck('重ね合わせ：下までスクロールすると、最後のページの下端が右下の操作に隠れない（上下の帯を隠したとき）', rb[0] <= rb[1], rb)
        await t.js("document.body.classList.remove('bars-hidden')")
        ck('並べて表示：通り過ぎた近くのページは残しておく（戻ったときに描き直さない）', r[1], r)
        ck('並べて表示：描いた画素の合計は上限（4800 万画素）以内', r[0] <= 48e6, r[0])
        ck('並べて表示：手放したページは、ページと同じ大きさの仮の枠になる（左右とも）', all(len(x) == 2 and min(x) > 100 for x in r[2]), r[2])
        ck('並べて表示：変更箇所を調べた結果を示す', await t.js("OV.st.slots.filter(s => s.v && s.v.side && s.v.side.res).length") >= 10)
        t.finish()

    # ---- スマートフォンの横持ち：高さが低いので、スマホ用の画面にする ----
    async with Tool(O, 844, 390, mobile=True) as t:
        ck = t.check
        ck('横持ち：スマホ用の画面になる', await t.js("document.documentElement.classList.contains('m')") and await t.page.is_visible('#mNav'))
        await t.load(*PDF)
        await t.tab('overlay'); await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 60)
        ck('横持ち：右下の操作が画面の中', await t.js("(r => r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0)(document.querySelector('#mFab').getBoundingClientRect())"))
        await t.shot('mobile_landscape')
        t.finish()

    # ---- タブレット（縦・横）もスマホ用の画面（2026-12-17。利用者「スマホと同じ UI じゃダメ？」）----
    for w, h, nm in ((820, 1180, '縦'), (1180, 820, '横')):
        async with Tool(O, w, h, mobile=True) as t:
            ck = t.check
            ck(f'タブレット{nm}：スマホ用の画面になる', await t.js("document.documentElement.classList.contains('m')") and await t.page.is_visible('#mNav') and not await t.page.is_visible('#top'))
            await t.load(*PDF)
            await t.tab('overlay'); await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 60)
            view = await t.js("(r => [r.width, r.height])(document.querySelector('#ovView').getBoundingClientRect())")
            ck(f'タブレット{nm}：重ね合わせは横のパネルを出さず、画面の幅いっぱいに図を出す', view[0] >= w - 2 and not await t.page.is_visible('#ovResPanel'), view)
            await t.click('#mNav button[data-tab=menu]'); await t.page.wait_for_timeout(400)
            box = await t.js("(r => [r.left, r.right, r.width])(document.querySelector('#mSheet .m-panel').getBoundingClientRect())")
            ck(f'タブレット{nm}：メニューは真ん中に読みやすい幅で出す', box[2] <= 601 and abs((box[0] + box[1]) / 2 - w / 2) < 2, box)
            await t.shot(f'tablet_{w}x{h}')
            await t.page.keyboard.press('Escape'); await t.page.wait_for_timeout(300)
            ck(f'タブレット{nm}：Esc で閉じる', not await t.page.is_visible('#mSheet .m-panel'))
            t.finish()

    # ---- PC の狭い窓（601〜760px）は PC 用の画面のまま ----
    async with Tool(O, 700, 800) as t:
        ck = t.check
        ck('PC の狭い窓：PC 用の画面のまま', not await t.js("document.documentElement.classList.contains('m')") and await t.page.is_visible('#top') and not await t.page.is_visible('#mNav'))
        t.finish()

    # ---- PC（マウスの画面）は今までどおり ----
    async with Tool(O, 1366, 768, ov_scroll=True) as t:
        ck = t.check
        ck('PC：指で操作する画面としては扱わない', not await t.js("document.documentElement.classList.contains('touch')"))
        ck('PC：スマホ用の画面は出さない', not await t.js("document.documentElement.classList.contains('m')") and not await t.page.is_visible('#mNav') and not await t.page.is_visible('#mTop') and await t.page.is_visible('#top'))
        ck('PC：案内は「ドロップ」のまま', 'ドロップ' in await t.page.inner_text('.slot[data-side="0"] .fname'))
        ck('PC：フォルダ比較の切り替えを出す', await t.page.is_visible('#modeSw'))
        ck('PC：長い行は既定で折り返さない', await t.js("Settings.get('wrap') === false"))
        ck('PC：重ね合わせも既定で全ページ表示（2026-12-19 から）', await t.js("Settings.get('ovScroll') === true"))
        # PC でも、選ぶ画面で2つまとめて選べば左右に入る
        await t.page.set_input_files('.slot[data-side="1"] input[type=file]', list(WORD))
        await t.wait_for("S[0] && S[1]", 60)
        ck('PC：2つまとめて選ぶと左右に入る', await t.js("[S[0].name, S[1].name]") == [os.path.basename(WORD[0]), os.path.basename(WORD[1])])
        t.finish()

asyncio.run(main())
