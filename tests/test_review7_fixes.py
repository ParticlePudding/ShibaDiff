"""5回目の利用者レビュー（20人、2026-11-29）で見つかった不具合の修正（v1.5.17）"""
import asyncio, json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, OUT as O
import openpyxl

D = os.path.join(O, 'r7')


def w(name, s, enc='utf-8', eol='\n'):
    p = os.path.join(D, name)
    open(p, 'wb').write(s.replace('\n', eol).encode(enc))
    return p


def make():
    os.makedirs(D, exist_ok=True)

    # --- R08 B1：Excel の mm:ss・経過時間の書式 ---
    # 行2=8秒 行3=2700秒(45:00ちょうど) 行4=142/160秒 行5=2690秒(44:50) 行6=2621/2741秒
    for tag, secs in [('a', [8, 2700, 142, 2690, 2621]), ('b', [8, 2700, 160, 2690, 2741])]:
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = '尺'
        ws['A1'] = '項目'; ws['B1'] = '分秒'; ws['C1'] = '経過'; ws['D1'] = '時分'; ws['E1'] = '時分秒'
        for i, s in enumerate(secs):
            r = i + 2
            ws.cell(r, 1, f'C{i + 1:03d}')
            for col, fmt in [(2, 'mm:ss'), (3, '[h]:mm:ss'), (4, 'h:mm'), (5, 'h:mm:ss')]:
                c = ws.cell(r, col, s / 86400.0); c.number_format = fmt
        ws['F1'] = '日付'
        c = ws['F2']; c.value = 46023.0; c.number_format = 'yyyy/mm/dd'      # 2026/01/01 相当
        wb.save(os.path.join(D, f'尺_{tag}.xlsx'))

    # --- R20 B5：見えない文字（U+00AD を含む） ---
    zw = ['ゼロ幅スペース', 'ゼロ幅非接合子', 'ゼロ幅接合子', '語結合子', 'BOM', 'ソフトハイフン']
    ins = ['​', '‌', '‍', '⁠', '﻿', '­']
    w('見えない文字_a.txt', ''.join(f'{i + 1} {t}なし\n' for i, t in enumerate(zw)))
    w('見えない文字_b.txt', ''.join(f'{i + 1} {t}{c}なし\n' for i, (t, c) in enumerate(zip(zw, ins))))

    # --- R20 B8：0バイトのファイル（左右をまとめて読み込む） ---
    open(os.path.join(D, '0バイト.pdf'), 'wb').write(b'')
    w('ふつう.txt', '1行目\n2行目\n3行目\n')

    # --- R10 B5：備考に日付の入った CSV ---
    head = '伝票,日付,品番,数量,単価,金額,備考\n'
    w('発注_a.csv', head + 'PO-0001,2026/11/10,HK-01,40,10200,408000,\nPO-0002,2026/11/10,HK-02,20,9800,196000,\n')
    w('発注_b.csv', head + 'PO-0001,2026/11/10,HK-01,110,10200,1122000,数量変更（11/26）\nPO-0002,2026/11/10,HK-02,20,9800,196000,\n')

    # --- R12 B3：ページのフッターだけが目印になる、繰り返しの多い文書 ---
    # 各ページに「表題・フッター・ページ区切り」があり、ページの区切りが動いて本文が隣へ流れる
    def doc(ver, shift):
        out = []
        for p in range(1, 9):
            out.append(f'===== ページ {p} =====')
            out.append(f'あやめ市手数料条例の一部を改正する条例 新旧対照表（第{ver}次案）')
            body = [f'第{p}条（手数料）', '改 正 後　現 行', '1 前項の申請は、市長が定める様式によって行わなければ',
                    'ならない。ただし、市長が特別の理由があると認めるとき', 'は、この限りでない。',
                    '2 この条例の規定による権限は、規則で定めるところにより', 'その一部を支所長に委任することができる。']
            if shift and p == 4:
                body.insert(0, '（新設）第3条の2　電子申請に係る手数料は、別表のとおりとする。')
            out += body
            out.append(f'あやめ市総務部法制課 {p} / 8')
        return '\n'.join(out) + '\n'
    w('対照表_a.txt', doc(1, False))
    w('対照表_b.txt', doc(2, True))

    # --- R07 B1：固定長3万行（A4 への組み直しの速さ） ---
    rows = []
    for i in range(30000):
        rows.append(f'OSK{i % 5 + 1:03d}局{"　" * 2}SB{i:08d}000{i % 7}0655{i:07d}ADSL2017020710811{i % 1000:04d}淀川区西中島7-1-20')
    w('固定長_a.dat', '\n'.join(rows) + '\n', 'cp932', '\r\n')
    rows[1234] = rows[1234].replace('ADSL', 'VDSL')
    w('固定長_b.dat', '\n'.join(rows) + '\n', 'cp932', '\r\n')

    # --- R20 B4：仕掛けのある注釈ファイル（正しい JSON） ---
    ann = {'app': 'shibadiff', 'version': 2, 'savedAt': '2026-11-29T00:00:00Z', 'author': '',
           '__proto__': {'polluted': 1}, 'constructor': {'prototype': {'polluted': 1}},
           'files': [{'side': 0, 'name': 'ふつう.txt', 'size': 1, 'rot': 0, 'sha256': '',
                      'annotations': {'0': [{'t': 'rect', 'x': {}, 'y': {'valueOf': {}}, 'w': 10, 'h': 10, 'color': '#f00'}]}}],
           'notes': {'t:0': {'st': 'ok', 'text': 'テスト', 'by': '', 'at': 0}}}
    open(os.path.join(D, '注釈_仕掛け.json'), 'w', encoding='utf-8').write(json.dumps(ann, ensure_ascii=False))


UNIT = """(() => {
  const f = (a, b, csv) => Diff.numberDeltas(Diff.chars(a, b, 'char', !!csv)).map(d => d.text);
  return {
    year:    f('株式会社ひばり食品卸 2026 秋冬号', '株式会社ひばり食品卸 2027 春号'),
    yearBig: f('製造 1990 年式', '製造 2026 年式'),
    qty:     f('在庫 2026個', '在庫 2030個'),
    minsec:  f('本編 12\\'30"', '本編 11\\'50"'),
    code:    f('FZ-1097 冷凍 お好み焼き 300g×20 1,280円', 'FZ-1105 冷凍 鶏つくね 30g×40 1,880円'),
    same:    f('FZ-1021 冷凍 から揚げ 1kg 2,480円', 'FZ-1021 冷凍 から揚げ 1kg 2,730円'),
    longdec: f('改定率 0.07407407407407418', '改定率 0.0'),
    tinydec: f('係数 0.1000000001', '係数 0.1000000002'),
    money:   f('合計 1,280円', '合計 1,380円'),
    pct:     f('税率 8％', '税率 10％'),
    numonly: f('海の 0.1 度の変化が、アナゴの身の質を変えていく。', '100'),
  };
})()"""


async def main():
    make()
    async with Tool(os.path.join(D, 'out')) as t:
        ck, p = t.check, t.page

        # ---- R08 B1［高］Excel の mm:ss で秒が消えて差分を見落とす ----
        await t.load(os.path.join(D, '尺_a.xlsx'), os.path.join(D, '尺_b.xlsx'))
        await t.wait_idle(800)
        cells = await t.js("S[0].lines.map(l => l.replace(/ \\u2039[^\\u203a]*\\u203a/g, '').split('\\t'))")
        r = await t.js("S[1].lines.map(l => l.replace(/ \\u2039[^\\u203a]*\\u203a/g, '').split('\\t'))")
        # 行は lines[2] から。lines[2]=8秒 [3]=2700秒 [4]=142秒 [5]=2690秒 [6]=2621秒
        ck('Excel：mm:ss の書式は「分:秒」で出す（44分50秒が 00:44 にならない）',
           cells[5][1] == '44:50' and cells[4][1] == '02:22', [cells[4][1], cells[5][1]])
        ck('Excel：[h]:mm:ss の経過時間は時:分:秒で出す', cells[5][2] == '00:44:50', cells[5][2])
        ck('Excel：h:mm の書式で、秒がちょうど0なら時:分のまま', cells[3][3] == '00:45', cells[3][3])
        ck('Excel：h:mm の書式でも、値に秒が残っているときは秒を出す（差分を消さないため）',
           cells[5][3] == '00:44:50', cells[5][3])
        ck('Excel：h:mm:ss の書式は秒まで出す', cells[5][4] == '00:44:50', cells[5][4])
        ck('Excel：日付の書式はこれまでどおり日付', cells[2][5] == '2026/01/01', cells[2][5])
        ck('Excel：秒だけ違う行が差分に出る（142秒と160秒）',
           cells[4][1] == '02:22' and r[4][1] == '02:40', [cells[4][1], r[4][1]])

        # ---- R20 B5［中］U+00AD に符号の札が出る ----
        await t.load(os.path.join(D, '見えない文字_a.txt'), os.path.join(D, '見えない文字_b.txt'))
        await t.wait_idle(800)
        cps = await t.js("[...document.querySelectorAll('#diffwrap .wzw, #diffwrap .cpc')].map(e => e.dataset.cp)")
        ck('見えない文字：U+00AD（ソフトハイフン）にも符号の札が出る', 'U+00AD' in cps, cps)
        ck('見えない文字：6種すべてに札が出る', len(set(cps)) >= 6, sorted(set(cps)))

        # ---- R20 B8［低］左右をまとめて読み込むと片方の案内が消える ----
        await t.load(os.path.join(D, '0バイト.pdf'), os.path.join(D, 'ふつう.txt'))
        await t.wait_idle(600)
        ts = await t.toast()
        ck('0バイト：PDF でも「空のファイル」の案内が出て、右の読み込みで消えない',
           '空のファイル' in ts and '0バイト.pdf' in ts, ts[:70])

        # ---- R10 B5［中］CSV の項目ごとの組み合わせ ----
        await t.load(os.path.join(D, '発注_a.csv'), os.path.join(D, '発注_b.csv'))
        await t.wait_idle(800)
        dn = await t.js("[...document.querySelectorAll('#diffwrap .dnum')].map(e => e.textContent)")
        ck('CSV：備考に日付が入っても、数量・金額の増減の札が出る',
           any('+70' in x for x in dn) and any('714,000' in x for x in dn), dn)

        # ---- 数の増減の札の決まり（R18 B2・B3・B4／R08 B4）----
        u = await t.js(UNIT)
        ck('札：年号 2026→2027 には出さない', u['year'] == [], u['year'])
        ck('札：年に見えても差が大きければ出す（1990→2026）', u['yearBig'] != [], u['yearBig'])
        ck('札：単位が付く4桁は数量として出す（2026個→2030個）', u['qty'] != [], u['qty'])
        ck('札：分\'秒" の表記には出さない（12\'30"→11\'50"）', u['minsec'] == [], u['minsec'])
        ck('札：行頭の品番が違う行には出さない（FZ-1097→FZ-1105）', u['code'] == [], u['code'])
        ck('札：同じ品番なら出す', u['same'] == ['+250 / +10.1%'], u['same'])
        ck('札：長い小数は6桁に丸めて「約」を付ける',
           u['longdec'] and u['longdec'][0].startswith('−約0.074074'), u['longdec'])
        ck('札：丸めて0になる差は「0.000001未満」', u['tinydec'] and '0.000001未満' in u['tinydec'][0], u['tinydec'])
        ck('札：ふつうの金額は今までどおり', u['money'] == ['+100 / +7.8%'], u['money'])
        ck('札：％はポイントで出す', u['pct'] == ['+2ポイント'], u['pct'])
        ck('札：片方が数字だけの行には出さない', u['numonly'] == [], u['numonly'])

        # ---- R12 B3［中］ページのフッターが目印になり、流れた本文が対応付かない ----
        await t.load(os.path.join(D, '対照表_a.txt'), os.path.join(D, '対照表_b.txt'))
        await t.wait_idle(1000)
        kinds = await t.js("(() => { const c = {}; for (const x of TV.st.rows) c[x.t] = (c[x.t]||0)+1; return c; })()")
        ck('繰り返しの多い文書：流れた本文を「左のみ／右のみ」に二重に出さない（挿入1行だけが差）',
           kinds.get('i', 0) <= 2 and kinds.get('d', 0) <= 1 and kinds.get('c', 0) <= 8, kinds)

        # ---- R07 B1［高］3万行の A4 組み直しの速さ ----
        await t.load(os.path.join(D, '固定長_a.dat'), os.path.join(D, '固定長_b.dat'))
        await t.wait_idle(1200)
        ms = await t.js("(async () => { const t0 = performance.now(); const g = await S[0].getPages(); return [Math.round(performance.now() - t0), g.length]; })()")
        ck('3万行：A4 への組み直しが3秒以内（以前は約21秒）', ms[0] < 3000 and ms[1] > 100, f'{ms[0]}ms / {ms[1]}ページ')
        t0 = time.time()
        await p.click('#tabs button[data-tab=page]')
        await t.wait_for("document.querySelectorAll('.pv-col[data-side=\"0\"] .pv-slot').length > 100", 60)
        el = time.time() - t0
        ck('3万行：［ページ・注釈］タブがすぐ開く（以前は約41秒固まった）', el < 10, f'{el:.1f}秒')

        # ---- R20 B4［中］仕掛けのある注釈ファイル ----
        await t.load(os.path.join(D, 'ふつう.txt'), os.path.join(D, 'ふつう.txt'))
        await t.tab('page'); await t.wait_idle(800)
        await p.set_input_files('#annFile', os.path.join(D, '注釈_仕掛け.json'))
        for _ in range(8):
            await p.wait_for_timeout(500)
            if await t.js("!!document.querySelector('#modal.on')"):
                await t.js("(() => { const b = [...document.querySelectorAll('#modal button')].find(x => /読み込む/.test(x.textContent)); b && b.click(); })()")
        await p.wait_for_timeout(1200)
        ts = await t.toast()
        ck('注釈ファイル：object が入っていても丸ごと拒否せず、読める分を読む',
           '読み込みました' in ts, ts[:70])
        ck('注釈ファイル：__proto__ で汚染されない', await t.js("(({}).polluted ?? null) === null"))

        # ---- R20 B1・B7：重ね合わせ対象外の組 ----
        await t.load(os.path.join(D, '発注_a.csv'), os.path.join(D, '発注_b.csv'))
        await t.tab('overlay'); await t.wait_idle(1000)
        st = await t.js("""(() => {
          const q = s => document.querySelector(s);
          return { 押せる: ['#ovReport','#ovAuto','#ovScan','#ovRegNext','#ovThr','#ovTolPx'].filter(s => q(s) && !q(s).disabled),
                   対応の説明: (q('#ovMatchInfo') || {}).textContent || '' }; })()""")
        ck('対象外：レポート・位置合わせ・一括チェックが押せない', st['押せる'] == [], st['押せる'])
        ck('対象外：「ページの挿入・削除はありません」と断定しない', 'ありません' not in st['対応の説明'], st['対応の説明'][:40])

        # ---- R18 B6：指で押す的の大きさ（.toolbar に当たっているか）----
        t.finish()

    async with Tool(os.path.join(D, 'out2'), width=820, height=1180, mobile=True) as t:
        await t.load(os.path.join(D, 'ふつう.txt'), os.path.join(D, 'ふつう.txt'))
        await t.wait_idle(800)
        # タブレットもスマホ用の画面（2026-12-17）なので、下のタブ・右下の操作の大きさを見る
        t.check('タブレットもスマホ用の画面になる', await t.js("document.documentElement.classList.contains('m')"))
        small = await t.js("""[...document.querySelectorAll('.toolbar button, #tabs button, #mNav button, #mFab button, #mTop button')]
          .filter(e => e.offsetParent && e.getBoundingClientRect().height < 40)
          .map(e => [(e.textContent || e.id).trim().slice(0, 10), Math.round(e.getBoundingClientRect().height)])""")
        t.check('タッチの画面では、操作のボタンが高さ40px以上（以前は26px）', not small, small[:5])
        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
