"""外部の添削（2026-12-16）の「実際に動かして見つかった不具合」の確かめ
・比較しない列だけが違う行を「数式の番号ずれ」と数えない
・タブ区切りの表では、数の差の札を行の終わりにまとめ、列の記号を添える（列の位置がずれない）
・変更点の一覧に閉じるボタン
・ページ一覧の「?」の説明の誤字
・スマホの重ね合わせ：右下のページ番号が「左2・右2」（「左219」のように数がつながらない）
・スマホのページ表示：右だけを表示しているときは、右下のページ数も右のもの"""
import asyncio, sys, os, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O
import openpyxl
D = os.path.join(O, 'review9')


def make():
    # 数の書式がある（比較用の行を作る）見積の表。右は「納期」の列だけが1行違う
    os.makedirs(D, exist_ok=True)
    for tag, due in (('a', '12/1'), ('b', '12/15')):
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = '見積'
        for i, h in enumerate(['品目', '数量', '単価', '金額', '納期']): ws.cell(1, i + 1, h)
        for k, (nm, q, u) in enumerate([('作業費', 1, 100000), ('部品代', 4, 5000), ('運搬費', 1, 8000)]):
            r = k + 2
            ws.cell(r, 1, nm); ws.cell(r, 2, q)
            c = ws.cell(r, 3, u); c.number_format = '#,##0'
            c = ws.cell(r, 4, q * u); c.number_format = '#,##0'
            ws.cell(r, 5, due if k == 1 else '12/1')
        wb.save(os.path.join(D, f'見積_{tag}.xlsx'))

HERE = os.path.dirname(os.path.abspath(__file__))
SM = os.path.join(HERE, '..', 'samples')
XL = [os.path.join(SM, 'R04_購買部_調達担当', n) for n in ('相見積比較_A社B社.xlsx', '相見積比較_A社B社_再見積後.xlsx')]
PDF = [os.path.join(SM, '00_共通サンプル（形式別）', '10_PDF_テキスト', n) for n in ('見積書_初回.pdf', '見積書_再提出.pdf')]


async def main():
    os.makedirs(O, exist_ok=True)
    async with Tool(O, 1280, 800) as t:
        ck = t.check
        make()
        await t.load(os.path.join(D, '見積_a.xlsx'), os.path.join(D, '見積_b.xlsx')); await t.wait_idle(800)
        ck('（前提）比較用の行がある Excel で、納期の違いが1か所', await t.js("!!S[0].cmpKeys && !!S[1].cmpKeys && TV.st.blocks.length === 1"), await t.js("[!!S[0].cmpKeys, TV.st.blocks.length]"))
        st = await t.js("(() => { TV.st.skipCols = new Set([4]); TV.compare(true); return [TV.st.blocks.length, document.querySelector('#textStatus').textContent]; })()")
        ck('比較しない列（納期）だけが違う行を「数式の番号ずれ」と数えない', st[0] == 0 and 'ずれ' not in st[1], st)
        await t.js("(() => { TV.st.skipCols = new Set(); TV.compare(true); })()")
        await t.load(*XL); await t.wait_idle(800)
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
        ck('重ね合わせ：右下のページ番号は「左1・右1」の形', re.fullmatch(r'左(\d+|—)・右(\d+|—)', lab.strip()) is not None, lab)
        await t.tab('page'); await t.page.wait_for_timeout(1500)
        await t.js("(() => { const x = document.querySelector('#pvShow'); x.value = '1'; x.dispatchEvent(new Event('change')); })()")
        await t.page.wait_for_timeout(800)
        pg = await t.page.inner_text('#mFab .m-pg')
        tot = await t.js("document.querySelector('.pv-col[data-side=\"1\"] .pvTotal').textContent.trim()")
        ck('ページ表示：右だけ表示のときは右のページ数を出す', pg.strip().endswith(tot), (pg, tot))
        t.finish()

if __name__ == "__main__": asyncio.run(main())
