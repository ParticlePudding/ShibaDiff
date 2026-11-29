"""移動したかたまりを「移動」として示す（v1.5.22。FR-R3-03・FR-R4-01。累計11人の要望）
   いまは段落を動かすと「左のみ（削除）」と「右のみ（追加）」の2つの差分になり、
   何十行が消えて何十行が増えたように見える。"""
import asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, OUT as O

D = os.path.join(O, 'move')

P = {
    1: ['第1条（目的）', 'この規程は、品質の確保に必要な事項を定める。', ''],
    2: ['第2条（適用範囲）', 'この規程は、当社の全部門に適用する。', ''],
    # 第3条は長い条（10行）。移動＋書き換えのとき、対応付けはこちらが選ばれる
    3: ['第3条（責任者）', '品質管理の責任者は、品質保証部長とする。',
        '責任者は、次に掲げる職務を行う。',
        '一　品質方針の立案', '二　内部監査の実施', '三　是正処置の指示',
        '四　教育訓練の計画', '五　外部審査への対応',
        '責任者は、年1回以上の内部監査を行い、結果を社長に報告する。',
        '責任者が欠けたときは、品質保証部の次席がその職務を代行する。', ''],
    # 第4条は6行。動かしたうえで1行書き換える条
    4: ['第4条（記録）', '記録は、次に掲げる区分に従い保存する。',
        '一　品質管理記録　5年', '二　内部監査記録　5年',
        '三　教育訓練記録　3年', '四　苦情処理記録　7年', ''],
}
P4MOD = ['第4条（記録）', '記録は、次に掲げる区分に従い保存する。',
         '一　品質管理記録　5年', '二　内部監査記録　5年',
         '三　教育訓練記録　5年', '四　苦情処理記録　7年', '']


def w(name, lines):
    p = os.path.join(D, name)
    open(p, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    return p


def make():
    os.makedirs(D, exist_ok=True)
    w('規程_前.txt', P[1] + P[2] + P[3] + P[4])
    w('規程_後.txt', P[1] + P[2] + P[4] + P[3])            # 第3条をうしろへ動かした
    w('規程_後2.txt', P[1] + P[2] + P4MOD + P[3])          # 動かしたうえで1行書き換えた（第4条）
    w('規程_削除.txt', P[1] + P[2] + P[4])                  # 第3条を消しただけ
    w('規程_別追加.txt', P[1] + P[2] + P[3] + P[4]
      + ['第5条（委任）', 'この規程に定めのない事項は、別に定める。', ''])   # 関係のない追加


ST = """(() => ({
  箇所: TV.st.blocks.length,
  移動の組: TV.st.moves ? TV.st.moves.size / 2 : 0,
  種類: [...document.querySelectorAll('#tvNotes .nt-k')].map(e => e.textContent),
  案内: [...document.querySelectorAll('#tvNotes .mv-clue')].map(e => e.textContent.trim()),
  行の印: document.querySelectorAll('#diffwrap .mvmk').length,
  状態: (document.querySelector('#textStatus').textContent || '').replace(/\\s+/g, ' '),
}))()"""


async def main():
    make()
    async with Tool(os.path.join(D, 'out')) as t:
        ck, p = t.check, t.page

        async def load(x, y):
            await t.load(os.path.join(D, x), os.path.join(D, y))
            await t.wait_idle(900)
            if not await t.js("document.querySelectorAll('#tvNotes .nt-item').length"):
                await t.click('#tNotes')
            await p.wait_for_timeout(700)
            return await t.js(ST)

        # ---- そのまま動かした段落 ----
        r = await load('規程_前.txt', '規程_後.txt')
        ck('段落をうしろへ動かすと「移動」1組として示す', r['移動の組'] == 1, r)
        ck('一覧の種類が「移動」になる（「左のみ」「右のみ」ではなく）',
           r['種類'].count('移動') == 2 and '左のみ' not in r['種類'] and '右のみ' not in r['種類'], r['種類'])
        ck('行き先（または出どころ）を書き、中身が同じなら「中身も変更」とは書かない',
           len(r['案内']) == 2 and any('行目へ' in x for x in r['案内']) and not any('中身も変更' in x for x in r['案内']), r['案内'])
        ck('移動した行に ⇄ の印を付ける', r['行の印'] > 0, r['行の印'])
        ck('状態表示に移動の組の数を出す', '（うち移動 1 組）' in r['状態'], r['状態'][:90])

        # 押すと相手の差分へ移る（出どころと行き先を往復できる）
        cur0 = await t.js('TV.st.cur')
        mv0 = int(await t.js("document.querySelector('#tvNotes .mv-clue').dataset.mv"))
        await p.click('#tvNotes .mv-clue')
        await p.wait_for_timeout(600)
        cur1 = await t.js('TV.st.cur')
        ck('「⇄ 移動」を押すと、移動の相手の差分へ移る', cur1 == mv0 and cur1 != cur0, [cur0, mv0, cur1])
        await p.click(f'#tvNotes .nt-item:nth-of-type({cur1 + 1}) .mv-clue')
        await p.wait_for_timeout(600)
        ck('相手側の「⇄ 移動」で元の差分へ戻れる', await t.js('TV.st.cur') == cur0, [cur0, await t.js('TV.st.cur')])

        # ---- 動かしたうえで書き換えた段落 ----
        r = await load('規程_前.txt', '規程_後2.txt')
        ck('動かしたうえで1行書き換えた条も「移動」として示す（そのまま同じでなくても組にする）',
           r['移動の組'] == 1 and r['種類'].count('移動') == 2, r)
        ck('中身が違うときは「中身も変更」と添える', any('中身も変更' in x for x in r['案内']), r['案内'])

        # ---- 消しただけ・関係のない追加は「移動」としない ----
        r = await load('規程_前.txt', '規程_削除.txt')
        ck('消しただけのものを「移動」と言わない', r['移動の組'] == 0 and '左のみ' in r['種類'], r)
        r = await load('規程_前.txt', '規程_別追加.txt')
        ck('関係のない追加を「移動」と言わない', r['移動の組'] == 0 and '右のみ' in r['種類'], r)
        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
