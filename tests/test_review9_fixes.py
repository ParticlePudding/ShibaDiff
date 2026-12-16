"""外部の添削（2026-12-16）の「実際に動かして見つかった不具合」の確かめ
・比較しない列だけが違う行を「数式の番号ずれ」と数えない
・タブ区切りの表では、数の差の札を行の終わりにまとめ、列の記号を添える（列の位置がずれない）
・変更点の一覧に閉じるボタン
・ページ一覧の「?」の説明の誤字
・スマホの重ね合わせ：右下のページ番号が「左2・右2」（「左219」のように数がつながらない）
・スマホのページ表示：右だけを表示しているときは、右下のページ数も右のもの"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O

HERE = os.path.dirname(os.path.abspath(__file__))
SM = os.path.join(HERE, '..', 'samples')
XL = [os.path.join(SM, 'R04_購買部_調達担当', n) for n in ('相見積比較_A社B社.xlsx', '相見積比較_A社B社_再見積後.xlsx')]
PDF = [os.path.join(SM, '00_共通サンプル（形式別）', '10_PDF_テキスト', n) for n in ('見積書_初回.pdf', '見積書_再提出.pdf')]


async def main():
    os.makedirs(O, exist_ok=True)
    async with Tool(O, 1280, 800) as t:
        ck = t.check
        await t.load(*XL); await t.wait_idle(800)
        # 比較しない列：列を1つずつ外しても、「数式の番号ずれ」の行の数は増えない（外した列の違いは番号ずれではない）
        base = await t.js("TV.st.shifted = undefined, (() => { TV.compare(true); return document.querySelector('#textStatus').textContent; })()")
        import re
        n0 = int((re.search(r'数式の番号ずれだけの (\d+) 行', base) or [0, 0])[1])
        worst = []
        for i in range(10):
            s = await t.js(f"(() => {{ TV.st.skipCols = new Set([{i}]); TV.compare(true); return document.querySelector('#textStatus').textContent; }})()")
            n = int((re.search(r'数式の番号ずれだけの (\d+) 行', s) or [0, 0])[1])
            if n > n0: worst.append((i, n))
        await t.js("(() => { TV.st.skipCols = new Set(); TV.compare(true); })()")
        ck('比較しない列だけが違う行を「数式の番号ずれ」と数えない', not worst, (n0, worst))
        # 数の差の札：タブ区切りの表では行の終わりにまとめ、列の記号を付ける
        info = await t.js("""(() => { const out = [];
          for (const e of document.querySelectorAll('#diffwrap .dnum')) { const row = e.closest('.tx') || e.parentElement; out.push([e.textContent, !e.nextSibling || !(e.nextSibling.textContent || '').replace(/\\s/g, '') || e.nextSibling.classList && e.nextSibling.classList.contains('dnum')]); }
          return out; })()""")
        ck('表の数の差の札は行の終わりにまとめ、「C列」のように列を示す', info and all(x[1] for x in info) and all(re.match(r'^[A-Z]+列 Δ', x[0]) for x in info), info[:6])
        # 変更点の一覧の閉じるボタン
        await t.click('#tNotes'); await t.page.wait_for_timeout(500)
        ck('変更点の一覧に閉じるボタンがある', await t.page.is_visible('#ntClose'))
        await t.click('#ntClose'); await t.page.wait_for_timeout(300)
        ck('閉じるボタンで一覧が閉じる', not await t.js("document.querySelector('#diffwrap').classList.contains('notes-on')") and not await t.js("document.querySelector('#tNotes').classList.contains('on')"))
        # ページ一覧の「?」の説明
        await t.load(*PDF); await t.tab('page'); await t.page.wait_for_timeout(1500)
        src = await t.js("document.documentElement.outerHTML.includes('付いたます')")
        ck('ページ一覧の説明に誤字（付いたます）がない', not src)
        t.finish()

    async with Tool(O, 390, 844, mobile=True) as t:
        ck = t.check
        await t.load(*PDF); await t.tab('overlay'); await t.page.wait_for_timeout(2500)
        if not await t.page.is_visible('#mFab .m-mode'): await t.wait_for("OV.usable()", 60); await t.page.wait_for_timeout(1000)
        await t.click('#mFab .m-mode'); await t.page.wait_for_timeout(300)
        await t.click('#mSheet .m-act:has-text("透かし")'); await t.page.wait_for_timeout(1200)
        lab = await t.page.inner_text('#mFab .m-pg')
        import re
        ck('重ね合わせ：右下のページ番号は「左1・右1」の形', re.fullmatch(r'左(\d+|—)・右(\d+|—)', lab.strip()) is not None, lab)
        await t.tab('page'); await t.page.wait_for_timeout(1500)
        await t.js("(() => { const x = document.querySelector('#pvShow'); x.value = '1'; x.dispatchEvent(new Event('change')); })()")
        await t.page.wait_for_timeout(800)
        pg = await t.page.inner_text('#mFab .m-pg')
        tot = await t.js("document.querySelector('.pv-col[data-side=\"1\"] .pvTotal').textContent.trim()")
        ck('ページ表示：右だけ表示のときは右のページ数を出す', pg.strip().endswith(tot), (pg, tot))
        t.finish()

asyncio.run(main())
