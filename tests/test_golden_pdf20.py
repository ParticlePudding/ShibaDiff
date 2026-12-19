"""正解つきの 20 ページ PDF（pdf20/。正解.md に用意した変更点）で、テキスト比較が変更を見落とさないこと（TC-C01）
・数字・日付の変更、1 文字の文言の変更・挿入、条の新設と削除が、すべて変更の行に出る
・番号も中身も変わらない条（不可抗力）は、変更の行に出ない
・重ね合わせ（本番の既定：全ページ表示）でも、文言を変えたページに枠が付く"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O, ROOT

A = os.path.join(ROOT, 'pdf20', '業務委託基本契約書_第1版_20260401.pdf')
B = os.path.join(ROOT, 'pdf20', '業務委託基本契約書_第2版_20261129.pdf')
# 左の変更の行に出るはずの文字 → 右の変更の行に出るはずの文字（正解.md より）
EXPECT = [('1,250,000', '1,380,000'), ('8,750', '9,200'), ('7,800', '8,100'), ('5営業日', '3営業日'), ('10営業日', '7営業日'),
          ('12か月', '24か月'), ('5年間', '3年間'), ('2027年3月31日', '2028年3月31日'),
          ('甲の負担', '乙の負担'), ('翌月末日', '翌々月10日'), ('速やかに', '遅滞なく'), ('東京地方裁判所', '横浜地方裁判所'),
          ('乙誠意', '乙が誠意'), ('99.5', '99.9'), ('4時間', '3時間')]
ONLY_RIGHT = ['情報セキュリティ事故の報告', 'ひなたデータ']   # 第2版で新しく足したもの
ONLY_LEFT = ['輸出管理']                                        # 第2版で削った条
NOT_CHANGED = ['不可抗力']                                      # 番号も中身も変わらない条


def flat(s): return s.replace(' ', '').replace('\u3000', '')


async def main():
    async with Tool(O, 1440, 900) as t:
        ck = t.check
        await t.load(A, B); await t.tab('text'); await t.wait_idle()
        rows = await t.js("TV.st.rows.filter(r => r.t !== 'e').map(r => [r.a >= 0 ? S[0].lines[r.a] : '', r.b >= 0 ? S[1].lines[r.b] : ''])")
        left = flat(''.join(a for a, _ in rows)); right = flat(''.join(b for _, b in rows))
        allL = flat(''.join(await t.js("S[0].lines"))); allR = flat(''.join(await t.js("S[1].lines")))
        for l, r in EXPECT:
            # 取り出した文字にあるのに、変更の行に出ないのが見落とし（取り出せていないときは、そう分かるように別に書く）
            ck(f'変更を見落とさない：{l} → {r}', flat(l) in left and flat(r) in right,
               {'左の文字にある': flat(l) in allL, '右の文字にある': flat(r) in allR, '左の変更行': flat(l) in left, '右の変更行': flat(r) in right})
        for w in ONLY_RIGHT: ck(f'足した部分が右の変更に出る：{w}', flat(w) in right and flat(w) not in left, w)
        for w in ONLY_LEFT: ck(f'削った条が左の変更に出る：{w}', flat(w) in left and flat(w) not in right, w)
        for w in NOT_CHANGED: ck(f'変わらない条は変更にならない：{w}', flat(w) not in left and flat(w) not in right, w)
        # TC-U03：違いの多くがページ番号（n / 19 → n / 20）なので、ヘッダー・フッターを外すボタンが出て、押すと変更が減る
        import re
        n0 = int(re.search(r'変更箇所 \S+ / (\d+)', await t.status()).group(1))
        has = await t.js("!!document.querySelector('#hfOnBtn')")
        ck('ページ番号の違いが多いとき「ヘッダー・フッターを外す」を出す', has, await t.status())
        if has:
            await t.click('#hfOnBtn'); await t.page.wait_for_timeout(800); await t.wait_idle()
            n1 = int(re.search(r'変更箇所 \S+ / (\d+)', await t.status()).group(1))
            ck('押すと外す設定になり、変更の数が減る', await t.js("Settings.get('hfSkip')") == 'auto' and n1 < n0, (n0, n1))
            ck('外しても本文の変更は残る（1,250,000 → 1,380,000）', await t.js(
                "TV.st.rows.some(r => r.t !== 'e' && r.a >= 0 && S[0].lines[r.a].replace(/\\s/g,'').includes('1,250,000'))"))
        t.finish()

    # 本番の既定（全ページ表示・自動チェックあり）で、重ね合わせでも見落とさない
    async with Tool(O, 1440, 900, ov_scroll=True, auto_scan=True) as t:  # True＝設定を書き込まない＝本番の既定のまま
        ck = t.check
        await t.load(A, B); await t.tab('overlay')
        await t.wait_for("!!(OV.st.slots && PageMatch.computed())", 120); await t.wait_idle()
        await t.page.wait_for_timeout(2000); await t.wait_for("!OV.st.scanning", 300); await t.wait_idle()
        ck('既定：重ね合わせは全ページ表示で開く', await t.js("!!OV.st.slots"))
        pairs = await t.js("JSON.stringify(PageMatch.ready().map(p => [p.l, p.r]))")
        ck('既定：ページの対応を見つける（右で1ページ増えた）', pairs.count('-1') >= 1, pairs)
        await t.click('#ovRegNext'); await t.page.wait_for_timeout(2500); await t.wait_idle()
        ck('既定：「次の変更」で変更のあるページへ移る', await t.js("!!(OV.st.curSlot && OV.st.curSlot.v && OV.st.curSlot.v.regions.length)"))
        t.finish()


if __name__ == "__main__": asyncio.run(main())
