"""重ね合わせ：ページを手で合わせる（利用者の要望 2026-12-19「改版により途中ページ挿入があったときに、位置合わせを簡単にできる機能が欲しい」）
・文字のない図面（スキャン）でページ数が同じでも、自動で見た目で対応を調べる。ただし1分を超えそうなら調べず、同じページ番号どうしを組にする。
  途中に1ページ挿入され、最後の1ページが消えた改版では、挿入より後ろがすべて1ページずれる
・［ページを合わせる］で左右のページの一覧を出し、ページを反対側の同じページの行へドラッグする（または左・右と順に押す）と、その組を固定し、後ろもまとめて合わせ直す
  （利用者の要望 2026-12-19「操作が直感的じゃない。ドラッグ＆ドロップで合わせたい」）。スマホは長押ししてからドラッグ
・並べて表示では、片側だけのページをその側に置き、反対側は空き枠にする（利用者の要望 2026-12-19）
・合わせた組は一覧に出て、外せる。ページ表示（連動）も同じ組を使う
・組み立ての規則（PageMatch._merge）：ピンの間は、信頼できる自動の組を使い、残りは前から順に組にする"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O
D = os.path.join(O, 'pagepin')
A, B = os.path.join(D, '図面_改訂前.pdf'), os.path.join(D, '図面_改訂後.pdf')


def make():
    # 文字を使わず、図形だけでページを描く（ページごとに違う形）
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    os.makedirs(D, exist_ok=True)
    W, H = A4

    def page(c, k):
        c.setLineWidth(3)
        c.rect(40, 40, W - 80, H - 80)
        for q in range(k + 1):   # ページ k には丸が k+1 個
            c.circle(90 + (q % 6) * 80, H - 120 - (q // 6) * 80, 26, fill=1)
        c.rect(60 + k * 50, 120, 120, 60 + k * 30, fill=0)
        c.showPage()

    for path, ids in ((A, [0, 1, 2, 3, 4, 5, 6, 7]), (B, [0, 1, 2, 9, 3, 4, 5, 6])):
        c = canvas.Canvas(path, pagesize=A4)
        for k in ids: page(c, k)
        c.save()


async def main():
    make()
    async with Tool(O, 1440, 900) as t:
        ck = t.check
        # ---- 組み立ての規則 ----
        r = await t.js("""JSON.stringify(PageMatch._merge(null, 8, 8, [{l:3, r:4}]))""")
        ck('ピンの前は前から順に組にし、挿入されたページは右だけ', r == '[{"l":0,"r":0},{"l":1,"r":1},{"l":2,"r":2},{"l":-1,"r":3},{"l":3,"r":4,"pin":true},{"l":4,"r":5},{"l":5,"r":6},{"l":6,"r":7},{"l":7,"r":-1}]', r)
        # 信頼できる自動の組（左2＝右3 など）は、ピンの間でも使う
        r = await t.js("JSON.stringify(PageMatch._merge(null, 3, 4, [], [{side:1, i:0}]))")
        ck('相手のないページ（右の表紙）は飛ばして順に組にする', r == '[{"l":-1,"r":0,"solo":true},{"l":0,"r":1},{"l":1,"r":2},{"l":2,"r":3}]', r)
        r = await t.js("""JSON.stringify(PageMatch._merge([{l:0,r:0},{l:1,r:-1},{l:2,r:1},{l:3,r:2},{l:4,r:3}], 5, 4, [{l:3, r:2}]))""")
        ck('ピンの間は自動の組を使う', r == '[{"l":0,"r":0},{"l":1,"r":-1},{"l":2,"r":1},{"l":3,"r":2,"pin":true},{"l":4,"r":3}]', r)

        # ページ数が同じスキャンでも、自動で見た目で調べて挿入を見つける（利用者の報告 2026-12-19）
        await t.load(A, B); await t.tab('overlay'); await t.wait_for('PageMatch.computed()', 60); await t.page.wait_for_timeout(800)
        pairs = await t.js("JSON.stringify(PageMatch.ready().map(p => [p.l, p.r]))")
        ck('ページ数が同じスキャン：自動で見た目で調べ、挿入されたページを見つける', pairs == '[[0,0],[1,1],[2,2],[-1,3],[3,4],[4,5],[5,6],[6,7],[7,-1]]', pairs)
        # ここからは、時間がかかりそうで調べなかったとき（同じページ番号どうしの組）を手で合わせる
        await t.js("PageMatch._limit(0); PageMatch.invalidate(); 0")
        await t.load(A, B); await t.tab('overlay'); await t.page.wait_for_timeout(1500)
        info = await t.page.inner_text('#ovMatchInfo')
        ck('時間がかかりそうなら同じページ番号どうしの組（調べていない）', 'かかるため' in info, info)
        await t.click('#ovPairBtn'); await t.page.wait_for_timeout(1500)
        ck('［ページを合わせる］で左右のページの一覧が出る', await t.page.is_visible('#pairDlg') and await t.js("document.querySelectorAll('#pairDlg .pd-row').length") == 8)
        await t.js("document.querySelector('#pairDlg .pd-cell[data-side=\"1\"][data-i=\"4\"]').scrollIntoView({block: 'center'})"); await t.page.wait_for_timeout(800)
        ck('縮小画像を描く', await t.js("document.querySelectorAll('#pairDlg canvas.ok').length") >= 4)
        await t.shot('pagepin_dialog')
        # 右5ページ目（右の4番目の次）を、左4ページ目の行へマウスでドラッグする
        src = await t.page.locator('#pairDlg .pd-cell[data-side="1"][data-i="4"]').bounding_box()
        dst = await t.page.locator('#pairDlg .pd-row[data-l="3"]').bounding_box()
        await t.page.mouse.move(src['x'] + src['width'] / 2, src['y'] + 30); await t.page.mouse.down()
        for k in range(1, 11):
            await t.page.mouse.move(src['x'] + src['width'] / 2, src['y'] + 30 + (dst['y'] + dst['height'] / 2 - src['y'] - 30) * k / 10); await t.page.wait_for_timeout(30)
        ck('ドラッグ中は運ぶ先の行を示す', await t.js("!!document.querySelector('#pairDlg .pd-row.pd-target[data-l=\"3\"]')"))
        await t.page.mouse.up(); await t.page.wait_for_timeout(1200)
        pairs = await t.js("JSON.stringify(PageMatch.ready().map(p => [p.l, p.r]))")
        ck('合わせると、挿入の後ろもずれが直る', pairs == '[[0,0],[1,1],[2,2],[-1,3],[3,4],[4,5],[5,6],[6,7],[7,-1]]', pairs)
        ck('一覧の行も組み直す', await t.js("[...document.querySelectorAll('#pairDlg .pd-row')].map(r => r.dataset.l + ':' + r.dataset.r).join(' ')") == '0:0 1:1 2:2 -1:3 3:4 4:5 5:6 6:7 7:-1')
        ck('合わせた行に印', await t.js("!!document.querySelector('#pairDlg .pd-row.pinned[data-l=\"3\"][data-r=\"4\"]')"))
        await t.page.keyboard.press('Escape'); await t.page.wait_for_timeout(500)
        ck('Esc で閉じる', not await t.page.is_visible('#pairDlg'))
        info = await t.page.inner_text('#ovMatchInfo'); desc = await t.js("PageMatch.describe(PageMatch.ready())")
        ck('合わせた組が出る（片側だけのページの一覧はパネルに出さない）', '左 4 ＝ 右 5' in info and 'だけにある' not in info and '右の 4 ページ目' in desc and '左の 8 ページ目' in desc, [info, desc])
        # 連動で送ると、合わせた組の順に進む
        await t.page.select_option('#ovLPage', '3'); await t.page.wait_for_timeout(800)
        ck('左4を選ぶと右5', await t.js("[OV.st.l, OV.st.r]") == [3, 4], await t.js("[OV.st.l, OV.st.r]"))
        await t.click('#ovLNext'); await t.page.wait_for_timeout(800)
        ck('次へで 左5・右6', await t.js("[OV.st.l, OV.st.r]") == [4, 5], await t.js("[OV.st.l, OV.st.r]"))
        # ページ表示（連動）も同じ組を使う
        ck('ページ表示も同じ組（左5 → 右6）', await t.js("PageMatch.other(0, 4, 8)") == 5)
        # 並べて表示：片側だけのページは、その側に置く（反対側は空き枠）
        await t.click('#ovModes button[data-mode="side"]'); await t.js("OV.st.l = -1; OV.st.r = 3; $('#ovRPage').value = '3'; $('#ovRPage').dispatchEvent(new Event('change'))"); await t.page.wait_for_timeout(1500)
        pos = await t.js("(() => { const cv = document.querySelector('#ovView canvas'), b = document.querySelector('#ovView .ov-blank'), v = document.querySelector('#ovView').getBoundingClientRect(); return cv && b ? [cv.getBoundingClientRect().left > v.left + v.width / 2 - 20, b.getBoundingClientRect().left < v.left + v.width / 2, b.textContent] : null; })()")
        ck('並べて表示：右だけのページは右に置き、左は空ける', pos and pos[0] and pos[1] and '左にはない' in pos[2], pos)
        await t.click('#ovModes button[data-mode="diff"]'); await t.page.wait_for_timeout(800)
        # 外す
        await t.click('#ovMatchInfo [data-unpin="3"]'); await t.page.wait_for_timeout(800)
        ck('外すと同じページ番号どうしに戻る', await t.js("PageMatch.pins().length") == 0 and await t.js("PageMatch.other(0, 4, 8)") == 4)
        # 入れ替えると、ピンは使わない（別の組なので）
        # 相手のないページ：いちばん上の帯へドラッグ（表紙を足したとき）
        await t.click('#ovPairBtn'); await t.page.wait_for_timeout(1200)
        await t.js("document.querySelector('#pairDlg .pd-list').scrollTop = 0"); await t.page.wait_for_timeout(500)
        src = await t.page.locator('#pairDlg .pd-cell[data-side="1"][data-i="1"]').bounding_box()
        dst = await t.page.locator('#pairDlg .pd-edge[data-edge="top"]').bounding_box()
        await t.page.mouse.move(src['x'] + src['width'] / 2, src['y'] + 30); await t.page.mouse.down()
        for k in range(1, 11):
            await t.page.mouse.move(src['x'] + src['width'] / 2, src['y'] + 30 + (dst['y'] + dst['height'] / 2 - src['y'] - 30) * k / 10); await t.page.wait_for_timeout(30)
        ck('上の帯へ運ぶと帯を示す', await t.js("!!document.querySelector('#pairDlg .pd-edge.pd-target')"))
        await t.page.mouse.up(); await t.page.wait_for_timeout(1000)
        pairs = await t.js("JSON.stringify(PageMatch.ready().map(p => [p.l, p.r]))")
        ck('上の帯へ運ぶと相手のないページになり、後ろがずれる', pairs == '[[0,0],[-1,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,-1]]', pairs)
        ck('相手のないページの行に印', await t.js("!!document.querySelector('#pairDlg .pd-row .pd-link.solo [data-unsolo=\"1:1\"]')"))
        await t.click('#pairDlg [data-unsolo="1:1"]'); await t.page.wait_for_timeout(600)
        ck('× で外せる', await t.js("PageMatch.solos().length") == 0)
        # 押して：ページを選んでから下の帯を押す
        await t.click('#pairDlg .pd-cell[data-side="0"][data-i="7"]'); await t.page.wait_for_timeout(200)
        await t.click('#pairDlg .pd-edge[data-edge="bottom"]'); await t.page.wait_for_timeout(600)
        ck('ページを選んで下の帯を押しても相手なしにできる', await t.js("JSON.stringify(PageMatch.solos())") == '[{"side":0,"i":7}]', await t.js("JSON.stringify(PageMatch.solos())"))
        await t.click('#pdClear'); await t.page.wait_for_timeout(600)
        ck('すべて外す', await t.js("PageMatch.solos().length + PageMatch.pins().length") == 0)
        await t.click('#pdClose'); await t.page.wait_for_timeout(300)
        # 押して合わせる：左を押してから右を押す
        await t.click('#ovPairBtn'); await t.page.wait_for_timeout(1200)
        await t.click('#pairDlg .pd-cell[data-side="0"][data-i="1"]'); await t.page.wait_for_timeout(200)
        ck('押すと選んだことを示す', 'を選びました' in await t.page.inner_text('#pdMsg'))
        await t.click('#pairDlg .pd-cell[data-side="1"][data-i="2"]'); await t.page.wait_for_timeout(600)
        ck('押して合わせられる', await t.js("JSON.stringify(PageMatch.pins())") == '[{"l":1,"r":2}]', await t.js("JSON.stringify(PageMatch.pins())"))
        await t.click('#pdClose'); await t.page.wait_for_timeout(300)
        await t.js("$('#btnSwap').click()"); await t.page.wait_for_timeout(1000)
        ck('左右を入れ替えるとピンは使わない', len(await t.js("PageMatch.pins()")) == 0)
        t.finish()

    async with Tool(O, 390, 844, mobile=True) as t:
        ck = t.check
        await t.js("PageMatch._limit(0); 0")   # 調べなかったとき（同じページ番号どうしの組）を手で合わせる
        await t.load(A, B); await t.tab('overlay'); await t.page.wait_for_timeout(1200)
        await t.click('#mNav button[data-tab="menu"]'); await t.page.wait_for_timeout(500)
        await t.page.get_by_role('button', name='ページを手で合わせる').click(); await t.page.wait_for_timeout(1500)
        ck('スマホ：メニューから一覧を出せる', await t.page.is_visible('#pairDlg'))
        bb = await t.page.locator('#pairDlg .pd-panel').bounding_box()
        ck('スマホ：画面いっぱいに出す', bb and bb['width'] >= 389 and bb['height'] >= 800, bb)
        await t.js("document.querySelector('#pairDlg .pd-cell[data-side=\"1\"][data-i=\"4\"]').scrollIntoView({block: 'center'})"); await t.page.wait_for_timeout(800)
        await t.shot('pagepin_mobile')
        # 指で長押ししてからドラッグ（右5を左4の行へ）
        src = await t.page.locator('#pairDlg .pd-cell[data-side="1"][data-i="4"]').bounding_box()
        dst = await t.page.locator('#pairDlg .pd-row[data-l="3"]').bounding_box()
        cdp = await t.page.context.new_cdp_session(t.page)
        x, y0, y1 = src['x'] + src['width'] / 2, src['y'] + 30, dst['y'] + dst['height'] / 2
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y0}]})
        await t.page.wait_for_timeout(500)
        for k in range(1, 11):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y0 + (y1 - y0) * k / 10}]}); await t.page.wait_for_timeout(30)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await t.page.wait_for_timeout(1000)
        ck('スマホ：長押ししてドラッグで合わせられる', await t.js("JSON.stringify(PageMatch.pins())") == '[{"l":3,"r":4}]', await t.js("JSON.stringify(PageMatch.pins())"))
        # 長押しせずに動かすと、一覧のスクロール（合わせない）
        src = await t.page.locator('#pairDlg .pd-cell[data-side="1"][data-i="6"]').bounding_box()
        x, y0 = src['x'] + src['width'] / 2, src['y'] + 30
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y0}]})
        for k in range(1, 11):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y0 + 20 * k}]}); await t.page.wait_for_timeout(16)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await t.page.wait_for_timeout(600)
        # （試験用の指の操作では、1回目の後のスワイプでは一覧が動かないため、スクロールしたかは見ない。
        #   セルの上から始めたスワイプでスクロールすることは、別途、最初のスワイプで確かめた）
        ck('スマホ：すぐ動かしてもドラッグを始めず、合わせない', len(await t.js("PageMatch.pins()")) == 1 and not await t.js("!!document.querySelector('.pd-ghost') || document.querySelector('#pairDlg').classList.contains('dragging')"))
        t.finish()


if __name__ == "__main__":
    asyncio.run(main())
