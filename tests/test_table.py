"""表（Excel・CSV）として比べるための支援（v1.5.21）
   利用者の指示（2026-11-29）で、保留中の最多クラスタ「Excel・CSV を表として比べる」
   （延べ32件の要望）のうち3つを実装した：
   (a) 表示形式どおりに出す  (b) 変わった列の名前とセル番地  (c) 比較しない列"""
import asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, OUT as O
import openpyxl

D = os.path.join(O, 'table')


def make():
    os.makedirs(D, exist_ok=True)

    # ---- 表示形式いろいろの Excel ----
    for tag, d in (('a', 0), ('b', 1)):
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = '価格'
        ws['A1'] = '価格改定表'                                  # 題名の行（見出しではない）
        for i, h in enumerate(['品番', '品名', '旧価格', '新価格', '改定率', '金額', '増減']):
            ws.cell(2, i + 1, h)                                 # 見出しの行
        rows = [('CD-3012', 'こいくちしょうゆ', 540, 580 + d * 10),
                ('CD-3025', 'うすくちしょうゆ', 580, 610),
                ('CD-3038', '米酢', 620, 620)]
        for k, (code, nm, old, new) in enumerate(rows):
            r = k + 3
            ws.cell(r, 1, code); ws.cell(r, 2, nm)
            ws.cell(r, 3, old); ws.cell(r, 4, new)
            c = ws.cell(r, 5, (new / old - 1)); c.number_format = '0.0%'
            c = ws.cell(r, 6, new * 1000); c.number_format = '#,##0'
            c = ws.cell(r, 7, new - old - 40); c.number_format = '#,##0;[Red]▲#,##0;"－"'
        wb.save(os.path.join(D, f'価格_{tag}.xlsx'))

    # ---- 累計の列がある CSV（1行消すと以降の累計が全部ずれる）----
    def ledger(path, skip):
        out = ['日付,伝票,科目,摘要,金額,残高']
        bal = 0
        for i in range(1, 41):
            if skip and i == 5:
                continue
            bal += i * 100
            out.append(f'2026/11/{i:02d},D{i:04d},現金,取引{i},{i * 100},{bal}')
        open(path, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    ledger(os.path.join(D, '元帳_前.csv'), False)
    ledger(os.path.join(D, '元帳_後.csv'), True)


async def main():
    make()
    async with Tool(os.path.join(D, 'out')) as t:
        ck, p = t.check, t.page

        # ---- (a) 表示形式どおりに出す。比較は生の値 ----
        await t.load(os.path.join(D, '価格_a.xlsx'), os.path.join(D, '価格_b.xlsx'))
        await t.wait_idle(1200)
        r = await t.js("""(() => {
          const L = S[0].lines, K = S[0].cmpKeys || [];
          const row = L.find(l => l.startsWith('CD-3012')) || '';
          const key = K[L.indexOf(row)] || '';
          return { 表示: row, 比較: key }; })()""")
        ck('Excel：％の書式は 0.074… ではなく 7.4% と出す',
           '7.4%' in r['表示'] and '0.07' in r['比較'], [r['表示'][:90], r['比較'][:90]])
        ck('Excel：桁区切りの書式は 580,000 と出す', '580,000' in r['表示'], r['表示'][:90])
        ck('Excel：比較は生の値で行う（丸めで差を隠さない）', '0.0740' in r['比較'], r['比較'][:90])
        neg = await t.js("S[0].lines.find(l => l.startsWith('CD-3038')) || ''")
        ck('Excel：負の数とゼロの書式（▲・－）どおりに出す', '－' in neg or '▲' in neg, neg[:90])

        # ---- (b) 変わった列の名前とセル番地 ----
        if not await t.js("document.querySelectorAll('#tvNotes .nt-item').length"):
            await t.click('#tNotes')
        await p.wait_for_timeout(800)
        cl = await t.js("[...document.querySelectorAll('#tvNotes .tb-clue')].map(e => e.textContent)")
        ck('変わった列の「番号・見出し名・セル番地」を添える（題名の行ではなく見出しの行を使う）',
           cl and any('新価格' in x and 'D3' in x for x in cl), cl[:3])

        # ---- (c) 比較しない列 ----
        await t.load(os.path.join(D, '元帳_前.csv'), os.path.join(D, '元帳_後.csv'))
        await t.wait_idle(1200)
        before = await t.js("(() => { const c = {}; for (const r of TV.st.rows) c[r.t] = (c[r.t]||0)+1; return c; })()")
        ck('累計の列があると、1行消しただけで以降の全行が「変更」になる',
           (before.get('c') or 0) >= 30, before)
        info = await t.js("""(() => { const b = document.querySelector('#oColsBtn');
          return { 押せる: !!b && !b.disabled, 表示: (document.querySelector('#oColsInfo')||{}).textContent }; })()""")
        ck('表のときは「列を選ぶ…」が押せる', info['押せる'] and info['表示'] == '（なし）', info)
        await t.js("(() => { TV.st.skipCols = new Set([5]); TV.compare(); })()")
        await p.wait_for_timeout(1000)
        after = await t.js("(() => { const c = {}; for (const r of TV.st.rows) c[r.t] = (c[r.t]||0)+1; return c; })()")
        ck('残高の列を外すと、消した1行が「左のみ」として素直に出る',
           (after.get('d') or 0) == 1 and (after.get('c') or 0) <= 2, [before, after])
        ck('外している列の数を状態表示に出す', '列を比較から外しています' in await t.status(), (await t.status())[:110])

        # ---- 表でないものには出さない ----
        open(os.path.join(D, 'ふつう_a.txt'), 'w', encoding='utf-8').write('あいうえお\nかきくけこ\n')
        open(os.path.join(D, 'ふつう_b.txt'), 'w', encoding='utf-8').write('あいうえお\nかきくけご\n')
        await t.load(os.path.join(D, 'ふつう_a.txt'), os.path.join(D, 'ふつう_b.txt'))
        await t.wait_idle(900)
        ck('ふつうのテキストでは、列の手がかりを出さず「列を選ぶ…」も押せない',
           not await t.js("document.querySelectorAll('#tvNotes .tb-clue').length")
           and await t.js("document.querySelector('#oColsBtn').disabled"))
        ck('文書が変わると、選んだ列は捨てる', await t.js("TV.st.skipCols.size === 0"))
        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
