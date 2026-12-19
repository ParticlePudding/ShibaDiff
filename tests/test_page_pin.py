"""重ね合わせ：ページを手で合わせる（利用者の要望 2026-12-19「改版により途中ページ挿入があったときに、位置合わせを簡単にできる機能が欲しい」）
・文字のない図面（スキャン）でページ数が同じだと、自動では対応を調べず、同じページ番号どうしを組にする。
  途中に1ページ挿入され、最後の1ページが消えた改版では、挿入より後ろがすべて1ページずれる
・［ページを合わせる］→ 左右を別々に送って同じページを出し →［この2ページを合わせる］で、その組を固定し、後ろもまとめて合わせ直す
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
        r = await t.js("""JSON.stringify(PageMatch._merge([{l:0,r:0},{l:1,r:-1},{l:2,r:1},{l:3,r:2},{l:4,r:3}], 5, 4, [{l:3, r:2}]))""")
        ck('ピンの間は自動の組を使う', r == '[{"l":0,"r":0},{"l":1,"r":-1},{"l":2,"r":1},{"l":3,"r":2,"pin":true},{"l":4,"r":3}]', r)

        await t.load(A, B); await t.tab('overlay'); await t.page.wait_for_timeout(1500)
        info = await t.page.inner_text('#ovMatchInfo')
        ck('最初は同じページ番号どうしの組（調べていない）', 'ページ数が同じ' in info, info)
        await t.click('#ovPairBtn'); await t.page.wait_for_timeout(600)
        ck('［ページを合わせる］で操作バーが出る', await t.page.is_visible('#ovPairBar'))
        ck('合わせている間は左右を別々に送る', not await t.js("$('#ovLink').checked"))
        for _ in range(3): await t.click('#ovPairBar [data-pb="l"][data-d="1"]'); await t.page.wait_for_timeout(250)
        for _ in range(4): await t.click('#ovPairBar [data-pb="r"][data-d="1"]'); await t.page.wait_for_timeout(250)
        await t.wait_idle(300)
        ck('バーに今のページが出る', (await t.page.inner_text('#pbL')).startswith('4 /') and (await t.page.inner_text('#pbR')).startswith('5 /'),
           [await t.page.inner_text('#pbL'), await t.page.inner_text('#pbR')])
        ck('表示もそのページ', await t.js("[OV.st.l, OV.st.r]") == [3, 4])
        await t.shot('pagepin_bar')
        await t.click('#pbPin'); await t.page.wait_for_timeout(1200)
        pairs = await t.js("JSON.stringify(PageMatch.ready().map(p => [p.l, p.r]))")
        ck('合わせると、挿入の後ろもずれが直る', pairs == '[[0,0],[1,1],[2,2],[-1,3],[3,4],[4,5],[5,6],[6,7],[7,-1]]', pairs)
        ck('バーが消え、連動が戻る', not await t.page.is_visible('#ovPairBar') and await t.js("$('#ovLink').checked"))
        info = await t.page.inner_text('#ovMatchInfo')
        ck('合わせた組と、片側だけのページが出る', '左 4 ＝ 右 5' in info and '右の 4 ページ目' in info and '左の 8 ページ目' in info, info)
        # 連動で送ると、合わせた組の順に進む
        await t.click('#ovLNext'); await t.page.wait_for_timeout(800)
        ck('次へで 左5・右6', await t.js("[OV.st.l, OV.st.r]") == [4, 5], await t.js("[OV.st.l, OV.st.r]"))
        # ページ表示（連動）も同じ組を使う
        ck('ページ表示も同じ組（左5 → 右6）', await t.js("PageMatch.other(0, 4, 8)") == 5)
        # Esc でやめられる
        await t.click('#ovPairBtn'); await t.page.wait_for_timeout(400)
        await t.page.keyboard.press('Escape'); await t.page.wait_for_timeout(400)
        ck('Esc で合わせるのをやめる', not await t.page.is_visible('#ovPairBar') and await t.js("$('#ovLink').checked"))
        # 外す
        await t.click('#ovMatchInfo [data-unpin="3"]'); await t.page.wait_for_timeout(800)
        ck('外すと同じページ番号どうしに戻る', await t.js("PageMatch.pins().length") == 0 and await t.js("PageMatch.other(0, 4, 8)") == 4)
        # 入れ替えると、ピンは使わない（別の組なので）
        await t.click('#ovPairBtn'); await t.click('#ovPairBar [data-pb="r"][data-d="1"]'); await t.page.wait_for_timeout(300)
        await t.click('#pbPin'); await t.page.wait_for_timeout(600)
        ck('ピンがある', len(await t.js("PageMatch.pins()")) == 1)
        await t.js("$('#btnSwap').click()"); await t.page.wait_for_timeout(1000)
        ck('左右を入れ替えるとピンは使わない', len(await t.js("PageMatch.pins()")) == 0)
        t.finish()

    async with Tool(O, 390, 844, mobile=True) as t:
        ck = t.check
        await t.load(A, B); await t.tab('overlay'); await t.page.wait_for_timeout(1200)
        await t.click('#mNav button[data-tab="menu"]')
        await t.page.wait_for_timeout(500)
        await t.page.get_by_role('button', name='ページを手で合わせる').click(); await t.page.wait_for_timeout(800)
        ck('スマホ：メニューから合わせる操作バーを出せる', await t.page.is_visible('#ovPairBar'))
        bb = await t.page.locator('#ovPairBar').bounding_box()
        ck('スマホ：操作バーが画面に収まる', bb and bb['x'] >= 0 and bb['x'] + bb['width'] <= 390 and bb['y'] + bb['height'] <= 844, bb)
        pin = await t.page.locator('#pbPin').bounding_box()
        ck('スマホ：ボタンは指で押せる大きさ', pin and pin['height'] >= 40, pin)
        await t.shot('pagepin_mobile')
        await t.click('#ovPairBar [data-pb="r"][data-d="1"]'); await t.page.wait_for_timeout(400)
        await t.click('#pbPin'); await t.page.wait_for_timeout(800)
        ck('スマホ：合わせられる', len(await t.js("PageMatch.pins()")) == 1)
        t.finish()


if __name__ == "__main__":
    asyncio.run(main())
