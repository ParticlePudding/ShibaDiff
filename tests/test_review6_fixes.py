"""4回目の利用者レビュー（20人、2026-11-28〜29）で見つかった不具合の修正と、
   ユーザー指示による変更（編集機能の廃止・重ね合わせを PDF・画像だけに・行のずれを合わせない）の確認（v1.5.15）"""
import asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, SAMPLES as SM, OUT as O
from PIL import Image

D = os.path.join(O, 'r6')
C = SM + '00_共通サンプル（形式別）/'


def w(name, s, enc='utf-8', eol='\n'):
    p = os.path.join(D, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'wb').write(s.replace('\n', eol).encode(enc))
    return p


def wb(name, b):
    p = os.path.join(D, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'wb').write(b)
    return p


async def main():
    os.makedirs(D, exist_ok=True)
    async with Tool(D) as t:
        ck, p = t.check, t.page

        # ================ 編集機能の廃止（ユーザー指示） ================
        a = w('a.txt', '1行目\n2行目\n3行目\n')
        b = w('b.txt', '1行目\n2行目（変更）\n3行目\n')
        await t.load(a, b)
        gone = await t.js("['#tToR','#tToL','#tAllToR','#tAllToL','#tUndo','#tRedo','#edTa'].filter(s => document.querySelector(s))")
        ck('差分のコピー・元に戻す・編集欄のボタンがない', gone == [], gone)
        await t.open_slots('.slot[data-side="0"] [data-act="close"]')
        acts = await t.js("[...new Set([...document.querySelectorAll('#slots [data-act]')].map(b => b.dataset.act))].sort()")
        ck('ファイル欄に残るのは文字コードと閉じるだけ', acts == ['close', 'enc'], acts)
        api = await t.js("['newTextSide','openEditor','afterEdit'].filter(k => typeof App[k] === 'function')")
        ck('編集の入口（App の関数）もない', api == [], api)
        # 行のダブルクリックでも編集画面は開かない
        await p.dblclick('#diffwrap .row >> nth=0'); await p.wait_for_timeout(300)
        ck('行をダブルクリックしても編集画面は開かない', not await p.is_visible('#modal.on'))
        # パッチ・文字コード・注釈の未保存確認は残る
        ck('パッチの出力は残っている', await t.js("!!document.querySelector('#tPatch')"))
        bu = "(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()"
        ck('編集がなくなったので、何も書いていなければ離脱の確認は出ない', await t.js(bu) is False)
        await t.js("Notes.set(Notes.textIds(TV.st.blocks, S[0].lines, S[1].lines)[0], { st: 'ask', text: '要確認' })")
        await p.wait_for_timeout(400)
        ck('コメントの未保存の確認は残っている', await t.js(bu) is True)
        await t.js("Notes.clear(); Unsaved.clear()")
        st = await t.page.inner_text('#textStatus')
        ck('状態表示に「未保存の編集」は出ない', '未保存の編集' not in st and '編集後' not in st, st[:80])

        # ================ 比較条件「行のずれを合わせない」（ユーザー提案） ================
        a2 = w('pos_a.txt', '1行目\n2行目\n3行目\n4行目\n5行目\n')
        b2 = w('pos_b.txt', '1行目\n追加した行\n2行目\n3行目\n4行目\n5行目\n6行目\n')
        await t.load(a2, b2)
        n0 = await t.js("TV.st.blocks.length")
        pad0 = await t.js("TV.st.rows.filter(r => r.a < 0 || r.b < 0).length")
        await t.js("document.querySelector('#oPos').checked = true; document.querySelector('#oPos').dispatchEvent(new Event('change', {bubbles:true}))")
        await t.wait_idle()
        rows = await t.js("TV.st.rows.map(r => `${r.a}/${r.b}:${r.t}`)")
        ck('行のずれを合わせない：左の n 行目と右の n 行目をそのまま組にする',
           rows == ['0/0:e', '1/1:c', '2/2:c', '3/3:c', '4/4:c', '-1/5:i', '-1/6:i'], rows)
        ck('比較条件のバッジに数えられる', await p.inner_text('#oBadge') == '1', await p.inner_text('#oBadge'))
        ck('「空行を無視」は同時に使えない', await t.js("document.querySelector('#oBlank').disabled") is True)
        st = await t.page.inner_text('#textStatus')
        ck('同じ行番号どうしで比べていることを状態表示に出す', '同じ行番号どうし' in st, st[:120])
        await t.js("document.querySelector('#oPos').checked = false; document.querySelector('#oPos').dispatchEvent(new Event('change', {bubbles:true}))")
        await t.wait_idle()
        ck('切り戻すと、もとの行合わせに戻る',
           await t.js("TV.st.blocks.length") == n0 and await t.js("TV.st.rows.filter(r => r.a < 0 || r.b < 0).length") == pad0)

        # ================ R09 B3：区切りのない英数字が続く行は文字単位で比べる ================
        r = await t.js("""(() => { const f = (x, y) => { const cd = Diff.chars(x, y, 'auto'); return cd.a.reduce((n, q) => n + q[1] - q[0], 0); };
          return [f(':100A4000F4012F5B07DBCBAB705F0D06986BEE35C7', ':100A400020032F5B07DBCBAB705F0D06986BEE3599'),
                  f('S01600006669726D776172655F76322E332E302E6D6F7448', 'S01600006669726D776172655F76322E332E312E6D6F7447'),
                  f('The quick brown fox jumps over the lazy dog', 'The quick brown cat jumps over the lazy dog')]; })()""")
        ck('Intel HEX・S レコードは行全体でなく、変わった桁だけに印が付く（英文は語のまま）',
           r[0] < 20 and r[1] < 12 and r[2] == 3, r)

        # ================ R04 B5・B2：桁の多い数字 ================
        r = await t.js("""(() => { const f = (x, y) => { const cd = Diff.chars(x, y, 'char'); return cd.a.map(q => cd.A.slice(q[0], q[1]).join('')); };
          const g = (x, y) => Diff.numberDeltas(Diff.chars(x, y, 'char')).map(d => d.text);
          return { fixed: f('D00041002010012026112750000008', 'D00041002010012026112750000012'),
                   jan: g('4901234567894\\t在庫 120', '4901234967894\\t在庫 120'),
                   amt: g('金額 1234567', '金額 1234599'),
                   comma: g('残高 12,345,678,901,234,567,890', '残高 12,345,678,901,234,567,891') }; })()""")
        ck('固定長テキストは、変わった桁だけに印が付く（数字全体に広げない）', len(''.join(r['fixed'])) <= 4, r['fixed'])
        ck('3桁区切りのない 11 桁以上の整数（JAN コード）には差の札を付けない', r['jan'] == [], r['jan'])
        ck('区切りのない 10 桁までの金額には付ける', r['amt'] == ['+32 / +0.1%未満'], r['amt'])
        ck('3桁区切りがあれば、桁の多い数でも正確に差を出す', r['comma'] == ['+1 / +0.1%未満'], r['comma'])

        # ================ R04 B6：大きすぎるまとまりを区切る ================
        big_a = w('big_a.tsv', ''.join(f'A{i}\tB{i}\n' for i in range(1000)))
        big_b = w('big_b.tsv', ''.join(f'A{i}\tB{i}\tC{i}\n' for i in range(1000)))
        await t.load(big_a, big_b)
        n = await t.js("TV.st.blocks.length")
        mx = await t.js("Math.max(...TV.st.blocks.map(b => b.r1 - b.r0))")
        ck('列が増えて全行が変わっても、1つのまとまりにまとめない（200行ずつ）', n >= 5 and mx <= 200, (n, mx))

        # ================ R20 B5：長い1行でも速い ================
        r = await t.js("""(() => { let s = ''; for (let i = 0; i < 9000; i++) s += `function f${i}(a,b){return a+b+${i * 7 % 1000}}`;
          const s2 = s.replace('function f777(a,b){return a+b+439}', 'function f777(a,b){return a+b+4242}');
          const t0 = performance.now(), cd = Diff.chars(s, s2, 'auto');
          return [s.length, cd.a.length, Math.round(performance.now() - t0)]; })()""")
        ck('30万文字の1行でも、変わった所だけを1秒以内に求める', r[0] > 200000 and r[1] == 1 and r[2] < 1000, r)

        # ================ R20 B8：BOM が2つのファイル ================
        await t.load(wb('bom2.txt', b'\xef\xbb\xbf\xef\xbb\xbf\xe3\x81\x82\n'), wb('bom1.txt', b'\xef\xbb\xbf\xe3\x81\x82\n'))
        st = await t.page.inner_text('#textStatus')
        ck('BOM が2つのファイルと1つのファイルを「内容は同一」と言わない',
           '同一' not in st and await t.js("TV.st.blocks.length") == 1, (st[:80], await t.js("TV.st.blocks.length")))

        # ================ R20 B4：注釈とコメントの片方だけの注釈ファイルを読める ================
        await t.load(a, b)
        only_notes = w('only_notes.json', '{"app":"shibadiff","version":2,"notes":{"t:abc:0":{"st":"ok","text":"確認した"}}}')
        await t.tab('page')
        await p.set_input_files('#annFile', only_notes)
        await p.wait_for_timeout(900)
        # 別の文書のコメントかを確かめる確認が出る（注釈ファイルに文書の名前がないため）→「読み込む」を選ぶ
        asked = await p.is_visible('#modal.on')
        if asked:
            await p.click('#modal.on .foot button.primary')
            await p.wait_for_timeout(600)
        msg = await t.toast()
        ck('コメントだけの注釈ファイルも、拒否せずに読み込む',
           '形式ではありません' not in msg and 'コメント 1 件' in msg and await t.js('Object.keys(Notes.all()).length') == 1, (asked, msg[:100]))
        await t.js("Notes.clear(); Unsaved.clear()")
        await t.tab('text')

        # ================ 重ね合わせは PDF・画像だけ（ユーザー指示） ================
        for name, fa, fb, usable in [('テキストどうし', a, b, False),
                                     ('画像どうし', C + '13_画像_PNG/図面_RevA.png', C + '13_画像_PNG/図面_RevB.png', True)]:
            await t.load(fa, fb)
            if await t.js('App.tab') != 'overlay':
                await t.tab('overlay')
            await t.wait_idle(1200)
            u = await t.js("OV.usable()")
            txt = await t.js("document.querySelector('#ovView').textContent") or ''
            ck(f'重ね合わせ：{name}は{"使える" if usable else "使えない"}',
               u is usable and (('PDF または画像' in txt) is not usable), (u, txt[:60]))
            if not usable:
                ck('使えないときは、テキスト比較への行き先を出す', await p.is_visible('#ovGoText'))
                await t.tab('page')
                await t.wait_idle(600)
                hint = await t.js("(document.querySelector('#pvReflow')||{}).textContent") or ''
                ck('ページ表示に「取り出した文字を組み直した表示」と出す', '組み直した表示' in hint, hint[:60])
            await t.tab('text')

        # ================ R13 B6：位置合わせでずらした縁を数えない ================
        src = Image.open(C + '13_画像_PNG/図面_RevA.png').convert('RGB').resize((2400, 1500), Image.LANCZOS)
        src.save(os.path.join(D, 'shift_base.png'))
        sh = Image.new('RGB', src.size, (255, 255, 255))
        sh.paste(src, (38, -24))
        sh.save(os.path.join(D, 'shift_moved.png'))
        await t.load(os.path.join(D, 'shift_base.png'), os.path.join(D, 'shift_moved.png'))
        if await t.js('App.tab') != 'overlay':
            await t.tab('overlay')
        await t.wait_for("/箇所|差異|変更/.test(document.querySelector('#ovStats').textContent)", 90)
        r = await t.js("""(async () => {
          $('#ovDx').value = -38; $('#ovDy').value = 24; $('#ovRot').value = 0;
          $('#ovDx').dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise(res => setTimeout(res, 3000));
          const c = OV.st.cur && OV.st.cur.res;
          return c ? [c.changed, (OV.st.cur.regions || []).length] : null; })()""")
        ck('位置を合わせたあと、ずらした分の縁は変更に数えない', r == [0, 0], r)

        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
