"""自己レビュー（v1.5.22 リリース前）で見つけた不具合の修正

   指摘はいずれも「黙って見落とす」「していないことを書く」の2型。
   1. 2行続くヘッダー（題名＋文書番号）が1行も見つからなかった
   2. 外した行・列に違いがあっても「✓ テキスト内容は同一です」と言い切っていた
   3. 「行のずれを合わせない」ときは外していないのに、外したと画面・レポートに書いていた
   4. レポートに「H/F の印を付けています」と書きながら、印を出していなかった
   5. ヘッダーの設定を変えると「比較しない列」が黙って元に戻っていた
   6. 書式だけを変えた Excel のセルが、差分に出ないまま消えていた
   7. 1つのまとまりの中の「本当に増えた行」にも「移動」の印が付いていた
"""
import asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, OUT as O
import openpyxl

D = os.path.join(O, 'rv8')


def pdf2(path, ver, body_change=False):
    """ヘッダーが2行（題名＋文書番号・版名）、フッターが1行の PDF"""
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    try:
        pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5')); f = 'HeiseiKakuGo-W5'
    except Exception:
        f = 'Helvetica'
    W, H = A4
    c = canvas.Canvas(path, pagesize=A4)
    for p in range(1, 7):
        c.setFont(f, 9)
        c.drawString(40, H - 28, '品質管理規程')                        # ヘッダー1行目
        c.drawString(40, H - 42, f'文書番号 QM-001　第{ver}版　社外秘')   # ヘッダー2行目（間隔14pt）
        c.drawString(40, 24, f'品質保証部　{p} / 6')                     # フッター
        c.setFont(f, 11)
        for k in range(16):
            n = (p - 1) * 16 + k + 1
            s = f'第{n}条　記録は5年間保存するものとする。'
            if body_change and p == 2 and k == 3:
                s = f'第{n}条　記録は7年間保存するものとする。'
            c.drawString(40, H - 80 - k * 20, s)
        c.showPage()
    c.save()


def make():
    os.makedirs(D, exist_ok=True)
    pdf2(os.path.join(D, '規程_第1版.pdf'), 1)
    pdf2(os.path.join(D, '規程_第2版.pdf'), 2)                       # 違いはヘッダーの版名だけ
    pdf2(os.path.join(D, '規程_第2版_本文変更.pdf'), 2, True)

    # 書式だけを変えた Excel（生の値はまったく同じ）
    for tag, fmt in (('a', '0.0%'), ('b', '0.00%')):
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = '構成比'
        ws.cell(1, 1, '部門'); ws.cell(1, 2, '構成比')
        for k, (nm, v) in enumerate([('営業', 0.074074074074), ('製造', 0.251234567), ('管理', 0.674691358)]):
            ws.cell(k + 2, 1, nm)
            c = ws.cell(k + 2, 2, v); c.number_format = fmt
        wb.save(os.path.join(D, f'構成比_{tag}.xlsx'))

    # 累計の列がある元帳（「比較しない列」を使う）
    def ledger(path, skip):
        out, bal = ['日付,伝票,金額,残高'], 0
        for i in range(1, 31):
            if skip and i == 5:
                continue
            bal += i * 100
            out.append(f'2026/11/{i:02d},D{i:04d},{i * 100},{bal}')
        open(path, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    ledger(os.path.join(D, '元帳_前.csv'), False)
    ledger(os.path.join(D, '元帳_後.csv'), True)

    # まとまりの中に「移動した並び」と「本当に増えた並び」が同居する組
    A = [f'第{i}条　総則の第{i}項を定める。' for i in range(1, 11)]
    B = [f'別表第{i}　様式の定め第{i}号' for i in range(1, 11)]     # うしろへ動かす10行
    Dd = ['付則第1項　施行期日', '付則第2項　経過措置']              # 同じ場所に入った別の2行
    C = [f'第{i}条　雑則の第{i}項を定める。' for i in range(11, 21)]
    open(os.path.join(D, '規程文_前.txt'), 'w', encoding='utf-8').write('\n'.join(A + B + C) + '\n')
    open(os.path.join(D, '規程文_後.txt'), 'w', encoding='utf-8').write('\n'.join(A + Dd + C + B) + '\n')


ST = """(() => ({
  箇所: TV.st.blocks.length,
  外した行: [0,1].map(i => { const v = App.hfLines(i); return v ? [...v].reduce((a,b)=>a+b,0) : 0; }),
  状態: (document.querySelector('#textStatus').textContent || '').replace(/\\s+/g,' '),
  印: document.querySelectorAll('#diffwrap .hfmk').length,
  移動印: document.querySelectorAll('#diffwrap .mvmk').length,
  種類: [...document.querySelectorAll('#tvNotes .nt-k')].map(e => e.textContent),
}))()"""


async def main():
    make()
    async with Tool(os.path.join(D, 'out')) as t:
        ck, p = t.check, t.page

        # ---- 1. 2行続くヘッダーを外す ----
        await t.js("Settings.set('hfSkip','auto')")
        await t.load(os.path.join(D, '規程_第1版.pdf'), os.path.join(D, '規程_第2版_本文変更.pdf'))
        await t.wait_idle(1800)
        r = await t.js(ST)
        ck('2行続くヘッダー（題名＋文書番号・版名）とフッターを、6ページ分すべて外す（3行×6ページ）',
           r['外した行'] == [18, 18], r['外した行'])
        ck('外すと、本文の変更1か所だけが残る', r['箇所'] == 1, [r['箇所'], r['状態'][:90]])

        # ---- 2. 外した行に違いがあるときは「テキスト内容は同一」と言い切らない ----
        await t.load(os.path.join(D, '規程_第1版.pdf'), os.path.join(D, '規程_第2版.pdf'))
        await t.wait_idle(1800)
        r = await t.js(ST)
        ck('版名だけが違う2つの文書で、差分の箇所は0になる', r['箇所'] == 0, r['箇所'])
        ck('「テキスト内容は同一です」とは言わず、条件の範囲での同一だと書く',
           '条件の範囲で同一' in r['状態'] and 'テキスト内容は同一' not in r['状態'], r['状態'][:120])
        ck('何を外したせいかを書く（ヘッダー・フッターの行数）',
           '比較から外しています' in r['状態'], r['状態'][:120])

        # ---- 3. 「行のずれを合わせない」ときは、外したと書かない ----
        await t.load(os.path.join(D, '規程_第1版.pdf'), os.path.join(D, '規程_第2版_本文変更.pdf'))
        await t.wait_idle(1800)
        await t.js("$('#oPos').checked = true; $('#oPos').dispatchEvent(new Event('change', {bubbles:true}))")
        await p.wait_for_timeout(1400)
        r = await t.js(ST)
        ck('行のずれを合わせないときは、ヘッダー・フッターを外していないと示す（印も件数も出さない）',
           r['印'] == 0 and '比較から外しています' not in r['状態'], [r['印'], r['状態'][:120]])
        await t.js("$('#oPos').checked = false; $('#oPos').dispatchEvent(new Event('change', {bubbles:true}))")
        await p.wait_for_timeout(1400)

        # ---- 4. レポートに H/F の印を出す ----
        r = await t.js(ST)
        ck('画面には H/F の印が出ている（レポートの前提）', r['印'] > 0, r['印'])
        await t.click('#tReport')
        await p.wait_for_selector('#modal.on .rep-opts')
        await p.check('#modal input[data-k=range][value=all]')
        async with p.expect_download() as dl:
            await p.click('#modal.on .foot button:has-text("出力")')
        d = await dl.value
        rp = os.path.join(D, d.suggested_filename)
        await d.save_as(rp)
        html = open(rp, encoding='utf-8').read()
        ck('レポートにも H/F の印と薄い表示を出す（出していると書いているとおりに）',
           '>H/F<' in html and 'hfr' in html, [len(html), '>H/F<' in html, 'hfr' in html])
        ck('レポートの比較条件に、外していることを書く', 'ヘッダー・フッター' in html)

        # ---- 5. ヘッダーの設定を変えても「比較しない列」が残る ----
        await t.js("Settings.set('hfSkip','off')")
        await t.load(os.path.join(D, '元帳_前.csv'), os.path.join(D, '元帳_後.csv'))
        await t.wait_idle(1200)
        await t.js("TV.st.skipCols.add(3); TV.compare()")
        await p.wait_for_timeout(900)
        before = await t.js("[TV.st.skipCols.size, TV.st.blocks.length]")
        await t.js("Settings.set('hfSkip','auto')")
        await p.wait_for_timeout(1200)
        after = await t.js("[TV.st.skipCols.size, TV.st.blocks.length]")
        ck('ヘッダー・フッターの設定を変えても、選んだ「比較しない列」が残る',
           after[0] == 1 and after[1] == before[1], [before, after])

        # ---- 6. 書式だけを変えた Excel のセルを見落とさない ----
        await t.js("Settings.set('hfSkip','off')")
        await t.load(os.path.join(D, '構成比_a.xlsx'), os.path.join(D, '構成比_b.xlsx'))
        await t.wait_idle(1200)
        r = await t.js(ST)
        ck('表示形式だけを変えたセル（0.0% → 0.00%）を差分に出す（画面の文字が違うのに「同一」としていた）',
           r['箇所'] >= 1, [r['箇所'], r['状態'][:110]])
        ck('「数式の番号ずれ」として数から外さない', '番号ずれ' not in r['状態'], r['状態'][:110])

        # ---- 7. 移動の印は、動いた並びの行だけに付ける ----
        await t.load(os.path.join(D, '規程文_前.txt'), os.path.join(D, '規程文_後.txt'))
        await t.wait_idle(1200)
        if not await t.js("document.querySelectorAll('#tvNotes .nt-item').length"):
            await t.click('#tNotes')
        await p.wait_for_timeout(700)
        r = await t.js(ST)
        ck('まとまりの一部だけが移動のときは、「移動」と言い切らない（残りは本当の増減）',
           any('一部が移動' in k for k in r['種類']), r['種類'])
        ck('動いた並びは「移動」として組にする（別の場所へ出たことを示す）',
           await t.js('TV.st.moves.size / 2') == 1, await t.js('TV.st.moves.size / 2'))
        ck('⇄ の印は、動いた行にだけ付ける（同じまとまりの書き換えの行には付けない）',
           r['移動印'] > 0 and await t.js("document.querySelectorAll('#diffwrap .row.t-c .mvmk').length") == 0,
           [r['移動印'], await t.js("document.querySelectorAll('#diffwrap .row.t-c .mvmk').length")])
        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
