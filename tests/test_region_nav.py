"""重ね合わせ：前・次の変更でページをまたぐ・確認の状態をすぐ反映する（利用者の要望 2026-12-19）
・「次の変更」でそのページの最後の箇所まで来たら、変更のある次のページの最初の箇所へ移る（変更のないページは飛ばす）。
  最後のページの最後の箇所では止まる。「前の変更」は逆（前のページの最後の箇所へ）
・差分ハイライトと並べて表示の両方、1ページずつ・全ページ表示の両方
・確認の状態のボタンは押したその場で切り替わる（枠の描き直しは後で行い、操作を止めない）"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O
D = os.path.join(O, 'regnav')
A, B = os.path.join(D, '図面_前.pdf'), os.path.join(D, '図面_後.pdf')


def make():
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    os.makedirs(D, exist_ok=True)
    W, H = A4
    # 5ページ。右は2ページ目に2か所、4ページ目に1か所の変更（1・3・5ページは同じ）
    for path, right in ((A, False), (B, True)):
        c = canvas.Canvas(path, pagesize=A4)
        for k in range(5):
            c.setLineWidth(3); c.rect(40, 40, W - 80, H - 80)
            for q in range(k + 1): c.circle(90 + q * 80, H - 120, 26, fill=1)
            if right and k == 1:
                c.rect(100, 300, 120, 80, fill=1); c.rect(380, 560, 100, 100, fill=1)
            if right and k == 3:
                c.circle(300, 400, 60, fill=1)
            c.showPage()
        c.save()


async def where(t):
    return await t.js("[OV.st.l, OV.st.r, OV.st.cur ? OV.st.cur.regIdx : null, OV.st.cur ? OV.st.cur.regions.length : null]")


async def run(t, label):
    ck = t.check
    await t.js("OV.st.l = 0; OV.st.r = 0; $('#ovLPage').value = '0'; $('#ovLPage').dispatchEvent(new Event('change'))"); await t.page.wait_for_timeout(2500)
    await t.click('#ovRegNext'); await t.page.wait_for_timeout(3500)
    ck(f'{label}：変更のない1ページから、次の変更で2ページの1つ目へ', await where(t) == [1, 1, 0, 2], await where(t))
    await t.click('#ovRegNext'); await t.page.wait_for_timeout(1200)
    ck(f'{label}：2つ目', await where(t) == [1, 1, 1, 2], await where(t))
    await t.click('#ovRegNext'); await t.page.wait_for_timeout(3500)
    ck(f'{label}：変更のない3ページは飛ばして4ページへ', await where(t) == [3, 3, 0, 1], await where(t))
    await t.click('#ovRegNext'); await t.page.wait_for_timeout(3500)
    ck(f'{label}：最後の箇所で止まる', await where(t) == [3, 3, 0, 1] and '最後の変更箇所' in (await t.toast() or ''), [await where(t), await t.toast()])
    await t.click('#ovRegPrev'); await t.page.wait_for_timeout(3500)
    ck(f'{label}：前の変更で2ページの最後の箇所へ', await where(t) == [1, 1, 1, 2], await where(t))


async def main():
    make()
    async with Tool(O, 1440, 900) as t:
        ck = t.check
        await t.load(A, B); await t.tab('overlay'); await t.page.wait_for_timeout(1500)
        await run(t, '差分ハイライト')
        # 確認の状態：押したその場でボタンが切り替わる
        r = await t.js("""(() => { const b = document.querySelector('#ovNotes .nt-st button[data-st="ok"]'); if (!b) return null;
            const t0 = performance.now(); b.click(); return [b.classList.contains('on'), performance.now() - t0]; })()""")
        ck('確認済を押すと、その場でボタンが切り替わる', r and r[0] and r[1] < 100, r)
        await t.page.wait_for_timeout(600)
        ck('少し後に、枠の番号にも反映される（一覧の札）', '確認済' in await t.page.inner_text('#ovNotes'))
        await t.click('#ovModes button[data-mode="side"]'); await t.page.wait_for_timeout(2500)
        await run(t, '並べて表示')
        r = await t.js("""(() => { const b = document.querySelector('#ovNotes .nt-st button[data-st="ask"]'); if (!b) return null;
            const t0 = performance.now(); b.click(); return [b.classList.contains('on'), performance.now() - t0]; })()""")
        ck('並べて表示：要確認を押すと、その場で切り替わる', r and r[0] and r[1] < 100, r)
        await t.page.wait_for_timeout(600)
        ck('並べて表示：色付けした画像を今のページの分だけ覚える', await t.js("!!(OV.st.cur && OV.st.cur.side && OV.st.cur.side.hlCache)"))
        # 全ページ表示でもページをまたぐ
        await t.click('#ovViewSw button[data-v="scroll"]'); await t.page.wait_for_timeout(3000)
        await run(t, '全ページ表示・並べて')
        await t.click('#ovViewSw button[data-v="single"]'); await t.page.wait_for_timeout(800)
        t.finish()


if __name__ == "__main__":
    asyncio.run(main())
