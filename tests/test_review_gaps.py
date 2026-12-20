"""テストケースのレビュー（Gemini 2026-12-19）で足りないと言われたケース
・TC-C12 透過 PNG（透明＝白として比べる）・大きさの違う画像（注意を出す）
・TC-C10 位置合わせで右をずらしたとき、左の外にはみ出した帯に枠を付けない（右下・左上の両方向）
・TC-C13 比較条件を重ねた表（空白・大小文字・全角半角・比較しない列を画面から選ぶ）：変わった列の手がかりと、行の中の印
・TC-P05 ページを回転して注釈：描いた場所に出る・Delete と Ctrl+Z
・TC-R07 フォルダの比較中に、左のフォルダを差し替える
・TC-U05 末尾だけ違う長いファイル名を、狭い幅で左右同じ表示にしない
・TC-C05 PowerPoint の mc:AlternateContent の図形の文字を1回だけ取り出す（Fallback を読まない）
・TC-R02 大きなファイルの読み込み中に「閉じる」「入れ替え」「すべて閉じる」：読み終えた古いファイルが、あとから出てこない"""
import asyncio, sys, os, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O, SAMPLES as SM

D = os.path.join(O, 'gaps')
C = SM + '00_共通サンプル（形式別）/'
FONT = '/usr/share/fonts/truetype/fonts-japanese-gothic.ttf'


def make():
    from PIL import Image, ImageDraw, ImageFont
    os.makedirs(D, exist_ok=True)

    def base(W, H, mode='RGBA', bg=(0, 0, 0, 0), circle=(30, 30, 200, 255)):
        im = Image.new(mode, (W, H), bg); d = ImageDraw.Draw(im)
        d.rectangle([40, 40, 160, 120], outline=(0, 0, 0, 255), width=3)
        d.ellipse([200, 60, 300, 160], fill=circle)
        d.line([20, 250, 380, 250], fill=(0, 0, 0, 255), width=2)
        return im
    base(400, 300).save(os.path.join(D, 'tr_a.png'))                                            # 背景が透明
    base(400, 300, bg=(255, 255, 255, 255)).save(os.path.join(D, 'tr_w.png'))                   # 背景が白（透明と同じに見える）
    base(400, 300, bg=(255, 255, 255, 255), circle=(200, 30, 30, 255)).save(os.path.join(D, 'tr_b.png'))  # 円の色だけ違う
    base(400, 300, 'RGB', (255, 255, 255)).save(os.path.join(D, 'sz_a.png'))
    base(450, 320, 'RGB', (255, 255, 255)).save(os.path.join(D, 'sz_b.png'))                   # 余白を広げた（縦横の比が違う）

    f = ImageFont.truetype(FONT, 22) if os.path.exists(FONT) else None
    def shifted(sx, sy):
        im = Image.new('RGB', (600, 400), 'white'); d = ImageDraw.Draw(im)
        for i, y in enumerate(range(60, 360, 40)):
            d.text((60 + sx, y + sy), f'LINE {i} left edge text', fill='black', font=f)
            d.text((430 + sx, y + sy), f'R{i} 12345', fill='black', font=f)   # 右の端に文字
        d.rectangle([30 + sx, 30 + sy, 570 + sx, 370 + sy], outline='black', width=2)
        return im
    shifted(0, 0).save(os.path.join(D, 'sh_a.png')); shifted(20, 20).save(os.path.join(D, 'sh_p.png')); shifted(-20, -20).save(os.path.join(D, 'sh_m.png'))

    with open(os.path.join(D, 'c13_a.csv'), 'w', encoding='utf-8', newline='') as fp:
        fp.write('id,name,qty,note,total\r\n1,ＡＢＣ商事,10,  hello world ,100\r\n2,xyz,5,Test,150\r\n3,テスト,7,same,157\r\n')
    with open(os.path.join(D, 'c13_b.csv'), 'w', encoding='utf-8', newline='') as fp:
        fp.write('id,name,qty,note,total\r\n1,ABC商事,10,hello   world,200\r\n2,XYZ,6,test,250\r\n3,テスト,8,same,265\r\n')

    # フォルダ：比較に時間のかかる組（1,500 ファイル）と、小さなフォルダ
    for nm, n, tag in (('多_v1', 1500, b'a'), ('多_v2', 1500, b'a'), ('少_v3', 5, b'b')):
        p = os.path.join(D, nm); os.makedirs(p, exist_ok=True)
        for i in range(n):
            q = os.path.join(p, f'f{i:04d}.bin')
            if not os.path.exists(q):
                with open(q, 'wb') as fp: fp.write(tag * 16384)

    # PowerPoint：図形を mc:AlternateContent で包み、Choice と Fallback の両方に同じ文字を入れる（Office が古い版向けに書く形）
    q = os.path.join(D, 'altc.pptx')
    if not os.path.exists(q):
        import zipfile
        from pptx import Presentation
        from pptx.util import Inches
        pr = Presentation(); sl = pr.slides.add_slide(pr.slide_layouts[6])
        sl.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)).text_frame.text = '図形の中の文字'
        sl.shapes.add_textbox(Inches(1), Inches(3), Inches(4), Inches(1)).text_frame.text = 'ふつうの文字'
        tmp = q + '.tmp'; pr.save(tmp)
        with zipfile.ZipFile(tmp) as zi, zipfile.ZipFile(q, 'w', zipfile.ZIP_DEFLATED) as zo:
            for it in zi.infolist():
                b = zi.read(it.filename)
                if it.filename == 'ppt/slides/slide1.xml':
                    x = b.decode('utf-8')
                    i = x.index('<p:sp>'); j = x.index('</p:sp>', i) + len('</p:sp>'); sp = x[i:j]
                    alt = ('<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
                           f'<mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">{sp}</mc:Choice>'
                           f'<mc:Fallback>{sp}</mc:Fallback></mc:AlternateContent>')
                    b = (x[:i] + alt + x[j:]).encode('utf-8')
                zo.writestr(it, b)
        os.remove(tmp)

    # 読み込みに時間のかかるテキスト（40 万行）
    q = os.path.join(D, 'big.txt')
    if not os.path.exists(q):
        with open(q, 'w', encoding='utf-8') as fp: fp.write(''.join(f'{i} 行目の文章です。読み込みに時間がかかるように、たくさん並べます。\n' for i in range(400000)))
    for nm, body in (('a.txt', '左の小さなファイル\n'), ('b.txt', '右の小さなファイル\n')):
        with open(os.path.join(D, nm), 'w', encoding='utf-8') as fp: fp.write(body)

    # 末尾だけ違う長い名前
    import shutil
    for v in ('v1', 'v2'):
        q = os.path.join(D, f'共通の長いプロジェクト名_業務委託基本契約書_最終稿_{v}.pdf')
        if not os.path.exists(q): shutil.copy(C + ('10_PDF_テキスト/見積書_初回.pdf' if v == 'v1' else '10_PDF_テキスト/見積書_再提出.pdf'), q)


async def overlay_pair(t, a, b):
    await t.load(os.path.join(D, a), os.path.join(D, b))
    if await t.js('App.tab') != 'overlay': await t.tab('overlay')
    await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 60); await t.wait_idle(800)
    return await t.ov_frames()


async def main():
    make()
    async with Tool(D, 1440, 900) as t:
        ck = t.check
        # ---- TC-C12 透過 PNG ----
        fr = await overlay_pair(t, 'tr_a.png', 'tr_w.png')
        ck('透過 PNG：透明な背景と白い背景は同じとみなす（枠なし）', fr == [], fr)
        fr = await overlay_pair(t, 'tr_a.png', 'tr_b.png')
        ck('透過 PNG：円の色の違いだけに枠が付く（円の中心 横 62.5%・縦 36.7%）', len(fr) == 1 and t.covered(fr, 62.5, 36.7), fr)
        ck('透過 PNG：変わっていない四角・線には枠が付かない', not t.covered(fr, 25, 13, 0.5) and not t.covered(fr, 50, 83.3, 0.5), fr)
        # 大きさの違う画像は、同じ幅にそろえて重ねる（中身の大きさがずれる）。そのことを必ず知らせる
        fr = await overlay_pair(t, 'sz_a.png', 'sz_b.png')
        s = await t.ov_stats()
        ck('大きさの違う画像：「左右でページの大きさが違います」と縦横の比の違いを知らせる', '左右でページの大きさが違います' in s and '縦横の比も違い' in s, s[-160:])

        # ---- TC-C10 位置合わせで右をずらしても、はみ出した帯に枠を付けない（両方向） ----
        # 600px の画像を 900px に描くので、元の 20px のずれは画面の 30px
        for b, v, nm in (('sh_p.png', -30, '右下へずれた右を左上へ戻す'), ('sh_m.png', 30, '左上へずれた右を右下へ戻す')):
            fr = await overlay_pair(t, 'sh_a.png', b)
            ck(f'位置合わせ前：ずれた組には枠が出る（{nm}）', len(fr) >= 1, fr)
            for sel in ('#ovDx', '#ovDy'):
                await t.page.fill(sel, str(v)); await t.js(f"document.querySelector('{sel}').dispatchEvent(new Event('change'))")
            await t.settle(cap=1200); await t.wait_idle(800)
            fr = await t.ov_frames()
            ck(f'位置合わせ後：はみ出した帯にも、端の文字にも枠を付けない（{nm}・X {v}・Y {v}）', fr == [], (await t.js("[OV.st.dx, OV.st.dy]"), fr))

        # ---- TC-C13 比較条件を重ねた表 ----
        await t.load(os.path.join(D, 'c13_a.csv'), os.path.join(D, 'c13_b.csv'))
        if await t.js('App.tab') != 'text': await t.tab('text')
        async def opt(sel, v):
            await t.js(f"(() => {{ const e = document.querySelector('{sel}'); if (e.type === 'checkbox') e.checked = true; else e.value = '{v}'; e.dispatchEvent(new Event('change', {{ bubbles: true }})); }})()")
            await t.settle(cap=300)
        await opt('#oWs', 'all'); await opt('#oZen', 1); await opt('#oCase', 1)
        # 比較しない列は、画面のダイアログから選ぶ（内部の値を直接書き換えない）
        await t.js("document.querySelector('#oColsBtn').click()"); await t.settle(cap=400)
        await t.page.check('#modal input[data-c="4"]'); await t.page.click('#modal .foot button.primary'); await t.settle(cap=600); await t.wait_idle()
        ck('表：比較しない列をダイアログで選ぶと、外したことを状態に出す', '1 列を比較から外しています' in await t.status(), await t.status())
        rows = await t.js("TV.st.rows.filter(r => r.t !== 'e').map(r => [r.t, S[0].lines[r.a], S[1].lines[r.b]])")
        ck('表：値が本当に変わった行（qty）だけが変更になる（全角半角・空白・大小文字・total 列だけの違いは変更にしない）',
           [r[1].split(',')[0] for r in rows] == ['2', '3'], rows)
        await t.click('#tNotes'); await t.settle(cap=400)
        clue = await t.js("[...document.querySelectorAll('#tvNotes .nt-item .tb-clue')].map(e => e.innerText)")
        ck('表：変わった列の手がかりは qty だけ（比較条件で同じになる列・比較しない列を挙げない）', clue == ['3列目「qty」: 5 → 6'], clue)
        ins = await t.js("""[...document.querySelectorAll('ins.cd')].map(e => e.textContent).filter(x => x.trim())""")
        ck('表：行の中の印は、変わった数字（6・8）にだけ付ける', sorted(set(ins)) == ['6', '8'], ins)

        # ---- TC-U05 末尾だけ違う長い名前（PC：幅 1024） ----
        await t.page.set_viewport_size({'width': 1024, 'height': 768}); await t.settle(cap=300)
        await t.load(*(os.path.join(D, f'共通の長いプロジェクト名_業務委託基本契約書_最終稿_{v}.pdf') for v in ('v1', 'v2')))
        await t.settle(cap=400)
        nm = await t.js("[0, 1].map(s => document.querySelector(`#hdrFiles .hf[data-side=\"${s}\"] .nm`).textContent)")
        ck('長い名前（幅 1024）：左右で違う部分（v1・v2）が見え、左右が同じ表示にならない', nm[0] != nm[1] and 'v1' in nm[0] and 'v2' in nm[1], nm)
        t.finish()

    # ---- TC-U05（スマホ：幅 390） ----
    async with Tool(D, 390, 844, mobile=True) as t:
        await t.load(*(os.path.join(D, f'共通の長いプロジェクト名_業務委託基本契約書_最終稿_{v}.pdf') for v in ('v1', 'v2')))
        await t.settle(cap=500)
        nm = await t.js("[...document.querySelectorAll('#mTop .m-file .nm')].map(e => e.textContent)")
        t.check('長い名前（スマホ 390）：左右で違う部分（v1・v2）が見え、左右が同じ表示にならない', len(nm) == 2 and nm[0] != nm[1] and 'v1' in nm[0] and 'v2' in nm[1], nm)
        t.finish()

    # ---- TC-P05 回転したページに注釈 ----
    async with Tool(D, 1440, 900) as t:
        ck = t.check
        await t.load(C + '10_PDF_テキスト/見積書_初回.pdf', C + '10_PDF_テキスト/見積書_再提出.pdf')
        await t.tab('page'); await t.wait_idle(800)
        await t.click('.pv-col[data-side="1"] .pvRot'); await t.settle(cap=800); await t.wait_idle(500)
        ck('回転：右のページを 90° 回す', await t.js("PV.st.rot[1]") == 90)
        pg = t.page.locator('.pv-col[data-side="1"] .pv-page').first; bb = await pg.bounding_box()
        await t.click('[data-tool=rect]')
        x0, y0, x1, y1 = bb['x'] + bb['width'] * .25, bb['y'] + bb['height'] * .30, bb['x'] + bb['width'] * .55, bb['y'] + bb['height'] * .45
        await t.page.mouse.move(x0, y0); await t.page.mouse.down(); await t.page.mouse.move(x1, y1, steps=5); await t.page.mouse.up()
        await t.settle(cap=300)
        r = await t.js("""(() => { const e = [...document.querySelectorAll('.pv-col[data-side="1"] .pv-page > svg:not(.pv-chg) rect')].pop();
            if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; })()""")
        ok = r is not None and all(abs(p - q) < 6 for p, q in zip(r, (x0, y0, x1, y1)))
        ck('回転：四角が、ドラッグした画面の場所に描かれる（6px 以内）', ok, (r, [round(v) for v in (x0, y0, x1, y1)]))
        n = lambda: t.js("Object.values(PV.st.ann[1]).flat().filter(a => a.t === 'rect').length")
        ck('回転：注釈が 1 件', await n() == 1)
        await t.click('[data-tool=select]')
        await t.page.mouse.click(x0 + 1, (y0 + y1) / 2); await t.settle(cap=300)
        await t.page.keyboard.press('Delete'); await t.settle(cap=300)
        ck('回転：枠を選んで Delete で消せる', await n() == 0, await t.js("PV.st.sel"))
        await t.page.keyboard.press('Control+z'); await t.settle(cap=300)
        ck('回転：Ctrl+Z で戻る', await n() == 1)
        t.finish()

    # ---- TC-C05 PowerPoint の Fallback ----
    async with Tool(D, 1440, 900) as t:
        ck = t.check
        await t.load(os.path.join(D, 'altc.pptx'), os.path.join(D, 'altc.pptx'))
        n = await t.js("S[0].lines.filter(l => l.includes('図形の中の文字')).length")
        ck('PowerPoint：AlternateContent の図形の文字を 1 回だけ取り出す（Fallback を読まない）', n == 1, await t.js("S[0].lines"))
        ck('PowerPoint：ほかの図形の文字も取り出す', await t.js("S[0].lines.some(l => l.includes('ふつうの文字'))"))

        # ---- TC-R02 読み込み中に閉じる・入れ替える・すべて閉じる ----
        big = os.path.join(D, 'big.txt')
        async def start_big():
            await t.load(os.path.join(D, 'a.txt'), os.path.join(D, 'b.txt'))
            await t.page.set_input_files('.slot[data-side="0"] input[type=file]', big)
            await t.page.wait_for_timeout(30)  # 読み込みの途中で操作するため、ここは決め打ちで待つ（終わるまで待つと意味がない）
        settle = lambda: t.page.wait_for_timeout(5000)
        # 対照：何もしなければ、待つ間に大きなファイルが左に入る（待ち時間が足りていることの確かめ）
        await start_big(); await settle(); await t.wait_idle()
        ck('対照：何もしなければ、待つ間に大きなファイルが読み終わる', await t.js("S[0] && S[0].name") == 'big.txt')
        await start_big()
        await t.js("document.querySelector('.slot[data-side=\"0\"] button[data-act=close]').click()"); await settle(); await t.wait_idle()
        r = await t.js("[S[0] && S[0].name, S[1] && S[1].name]")
        ck('読み込み中に左を「閉じる」：読み終えた大きなファイルが、あとから左に出てこない', r == [None, 'b.txt'], r)
        await start_big()
        await t.js("document.querySelector('#btnSwap').click()"); await settle(); await t.wait_idle()
        r = await t.js("[S[0] && S[0].name, S[1] && S[1].name]")
        ck('読み込み中に「入れ替え」：入れ替えた結果のまま（大きなファイルで上書きしない）', r == ['b.txt', 'a.txt'], r)
        await start_big()
        await t.js("document.querySelector('#btnClear').click()"); await settle(); await t.wait_idle()
        r = await t.js("[S[0] && S[0].name, S[1] && S[1].name]")
        ck('読み込み中に「すべて閉じる」：どちらも空のまま', r == [None, None], r)
        t.finish()

    # ---- TC-R07 フォルダの比較中に、左を差し替える ----
    async with Tool(D, 1440, 900) as t:
        ck = t.check
        await t.tab('folder')
        await t.page.set_input_files('.fd-slot[data-side="1"] input', os.path.join(D, '多_v2'))
        await t.page.set_input_files('.fd-slot[data-side="0"] input', os.path.join(D, '多_v1'))
        await t.wait_for("FD.st.running && FD.st.rows.length === 1500", 60)
        await t.page.set_input_files('.fd-slot[data-side="0"] input', os.path.join(D, '少_v3'))
        await t.wait_for("FD.st.names[0] === '少_v3' && !FD.st.running", 120); await t.settle(cap=800)
        r = await t.js("""[FD.st.rows.length, FD.st.rows.filter(r => r.st === 'wait').length,
            FD.st.rows.filter(r => r.a && r.a.size !== 16384).length, document.querySelector('#fdStatus').textContent,
            FD.st.rows.filter(r => r.a && r.b).map(r => r.st)]""")
        ck('差し替え：古い比較の行が残らない（行の数は新しいフォルダの組の分）', r[0] == 1500 and r[1] == 0, r[:2])
        ck('差し替え：同じ名前の 5 ファイルは新しい中身で比べ直す（中身が違うので「相違」）', r[4] == ['diff'] * 5, r[4])
        ck('差し替え：状態の表示も新しい組のもの', '全 1,500 ファイル' in r[3] and '相違 5' in r[3], r[3])
        t.finish()

    # ---- ヘッダー・フッターの既定：初めて使うときは「比較する」。選んだ値は次に開いたときも残る（利用者の指示 2026-12-20） ----
    async with Tool(D, 1440, 900) as t:
        ck = t.check
        r = await t.js("[document.querySelector('#oHf').value, document.querySelector('#ovHf').value, localStorage.getItem('doccmp:settings')]")
        ck('初めて開いたとき、ヘッダー・フッターは「比較する」（テキスト・重ね合わせとも）', r[:2] == ['off', 'off'], r)
        await t.tab('text'); await t.click('#oPop summary')
        await t.page.select_option('#oHf', 'auto'); await t.settle()
        ck('選んだ値はこのブラウザに保存する', await t.js("Settings.get('hfSkip') === 'auto' && JSON.parse(localStorage.getItem('doccmp:settings')).hfSkip === 'auto'"))
        await t.page.reload(); await t.page.wait_for_load_state('load'); await t.settle()
        try: await t.wait_for("document.querySelector('#oHf').value === 'auto' && document.querySelector('#ovHf').value === 'auto'", 10)
        except TimeoutError: pass
        r = await t.js("[document.querySelector('#oHf').value, document.querySelector('#ovHf').value]")
        ck('選んだ値（自動で見つけて外す）は、開き直しても残る', r == ['auto', 'auto'], r)
        await t.click('#oPop summary')
        r = await t.js("[document.querySelector('#oHfTip').hidden, document.querySelector('#oHfNote').textContent]")
        ck('比較条件：短い説明は常に出し、詳しい説明は「？」を押すまで隠す', r[0] is True and 'PDF / Word' in r[1], r)
        await t.click('#oHfHelp')
        r = await t.js("[document.querySelector('#oHfTip').hidden, document.querySelector('#oHfHelp').getAttribute('aria-expanded'), document.querySelector('#oHfTip').textContent.includes('比較しません')]")
        ck('「？」で詳しい説明を開く（重ね合わせでは比較しないと書く）', r == [False, 'true', True], r)
        t.finish()


if __name__ == "__main__": asyncio.run(main())
