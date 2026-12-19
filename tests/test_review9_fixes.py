"""外部の添削（2026-12-16）の「実際に動かして見つかった不具合」の確かめ
・比較しない列だけが違う行を「数式の番号ずれ」と数えない
・タブ区切りの表では、数の差の札を行の終わりにまとめ、列の記号を添える（列の位置がずれない）
・変更点の一覧に閉じるボタン
・ページ一覧の「?」の説明の誤字
・スマホの重ね合わせ：右下のページ番号が「左2・右2」（「左219」のように数がつながらない）
・スマホのページ表示：右だけを表示しているときは、右下のページ数も右のもの
・重ね合わせ：数画素ずれただけの文字は、変更箇所（枠・件数）に数えない（利用者の報告 2026-12-19：Web の画面の PDF の「DLsite」）。
  書き換えた数字・1文字だけ変わった番号は、これまでどおり変更として数える"""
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


def make_shift():
    # 左右で「DLsite」の字が 3px 右・1px 下にずれただけ。金額と番号は書き換えている
    from PIL import Image, ImageDraw, ImageFont
    F = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
    for tag, (sx, sy), amt, oid in (('a', (0, 0), '3,570', 'ID 5596532'), ('b', (3, 1), '3,102', 'ID 5596533')):
        im = Image.new('RGB', (1600, 1000), 'white'); d = ImageDraw.Draw(im)
        d.text((100 + sx, 100 + sy), 'D L s i t e', fill=(70, 70, 70), font=ImageFont.truetype(F, 60))   # 濃い字（縁に白と黒に近い差が出る）
        # 字の太さだけが違う（右は線を1画素太く）。利用者の PDF の「DLsite」「新規登録」はこれだった（左が細い字）
        d.text((900, 100), 'PayPay', fill=(70, 70, 70), font=ImageFont.truetype(F, 60), stroke_width=1 if tag == 'b' else 0, stroke_fill=(70, 70, 70))
        # 色の付いた字の太さだけが違う（利用者の PDF の青いリンク「プライバシーポリシー」）
        d.text((900, 250), 'Privacy', fill=(30, 120, 230), font=ImageFont.truetype(F, 50), stroke_width=1 if tag == 'b' else 0, stroke_fill=(30, 120, 230))
        # 字の色を本当に変えた（灰色 → 赤）。形は同じでも変更として数える
        d.text((900, 800), 'Color', fill=(70, 70, 70) if tag == 'a' else (220, 30, 30), font=ImageFont.truetype(F, 50))
        d.text((100, 400), amt, fill=(30, 30, 30), font=ImageFont.truetype(F, 80))
        d.text((100, 650), oid, fill=(60, 60, 60), font=ImageFont.truetype(F, 40))
        im.save(os.path.join(D, f'ずれ_{tag}.png'))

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
        # 重ね合わせ：数画素ずれただけの字は数えない
        make_shift()
        await t.load(os.path.join(D, 'ずれ_a.png'), os.path.join(D, 'ずれ_b.png')); await t.tab('overlay')
        await t.wait_for("OV.st.cur && OV.st.cur.regions && /箇所|ありません|見つかりません/.test(document.querySelector('#ovStats').textContent)", 60)
        # 枠の位置は描いた画像の画素なので、元の画像（1600px 幅）の座標に直す
        regs = await t.js("(k => OV.st.cur.regions.map(r => [Math.round(r.y / k), Math.round((r.y + r.h) / k)]))(OV.st.cl.width / 1600)")
        stats = await t.ov_stats()
        ck('重ね合わせ：数画素ずれただけの「DLsite」と、太さだけ違う「PayPay」には枠を付けない', not any(y0 < 200 for y0, y1 in regs), (regs, stats[:80]))
        # 枠を付けない所も、違いは紫で塗って示す（赤・青は残さない）。上の帯（y < 200）の左半分（DLsite）と右半分（PayPay）
        pur = await t.js("""(() => { const r = OV.st.cur.res, k = OV.st.cl.width / 1600, m = r.mask, W = r.W, c = [0, 0, 0, 0, 0, 0];
          for (let y = 0; y < 200 * k; y++) for (let x = 0; x < W; x++) { const v = m[y * W + x]; if (v) c[(x < 800 * k ? 0 : 3) + (v === 3 ? 0 : v)]++; }
          return c; })()""")
        ck('重ね合わせ：ずれ・太さだけの所は、紫で塗る（赤・青にしない）', pur[0] > 50 and pur[1] + pur[2] == 0 and pur[3] > 50 and pur[4] + pur[5] == 0, pur)
        ck('重ね合わせ：書き換えた金額と、1文字だけ変わった番号は変更として数える', any(y0 < 480 and y1 > 420 for y0, y1 in regs) and any(y0 < 690 and y1 > 660 for y0, y1 in regs) and len(regs) == 3, regs)
        ck('重ね合わせ：色の付いた字の太さだけの違いには枠を付けない', not any(y0 < 330 and y1 > 270 for y0, y1 in regs), regs)
        ck('重ね合わせ：字の色を変えた所は、形が同じでも変更として数える', any(y0 < 850 and y1 > 810 for y0, y1 in regs), regs)
        ck('重ね合わせ：ずれだけで数えなかったことを結果の欄で知らせる', '太さの違いだけの 3 か所' in stats, stats)
        await t.tab('text')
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
        ck('重ね合わせ：右下のページ番号は「左1・右1」の形', re.fullmatch(r'ページ 左(\d+|—)・右(\d+|—)', lab.strip()) is not None, lab)
        await t.tab('page'); await t.page.wait_for_timeout(1500)
        await t.js("(() => { const x = document.querySelector('#pvShow'); x.value = '1'; x.dispatchEvent(new Event('change')); })()")
        await t.page.wait_for_timeout(800)
        pg = await t.page.inner_text('#mFab .m-pg')
        tot = await t.js("document.querySelector('.pv-col[data-side=\"1\"] .pvTotal').textContent.trim()")
        ck('ページ表示：右だけ表示のときは右のページ数を出す', pg.strip().endswith(tot), (pg, tot))
        t.finish()

if __name__ == "__main__": asyncio.run(main())
