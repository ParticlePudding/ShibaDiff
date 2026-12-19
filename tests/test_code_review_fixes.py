"""外部のコードレビュー（ChatGPT・Gemini、2026-12-19）で見つかった不具合の回帰テスト
・Word の図形・テキストボックスの文字を2回取り出さない（mc:Fallback を読まない）
・CSV の「比較しない列」で、引用符の付いた値に、ない違いを出さない
・Excel の別シート参照（=Sheet2!A5）は、行を足しただけでは違いにしない
・Excel の 1904 年基準の日付を正しく読む／壊れた列番地で固まらない
・ZIP の中身が壊れていたら（CRC が合わない）読み込みを止める
・フォルダ比較から開いたファイルの欄に、HTML のタグを文字のまま出さない
・重いファイルを読んでいる間に別のファイルを読んだら、後から終わった古いファイルで上書きしない
・スキャン PDF：白紙に近い表紙が「ずれ 0」でも後ろのページの位置合わせをやめない／図形で描いたページは、ずれを許さずに比べる
・並べて表示の全ページ表示で、見えないページの描画を手放す
・ページ数が違うときも、見た目での対応付けに時間がかかりそうなら打ち切る"""
import asyncio, sys, os, io, zipfile, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O

D = os.path.join(O, 'crfix'); os.makedirs(D, exist_ok=True)
W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'


def docx(path, body, stored=False):
    ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    doc = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{W_NS}" '
           'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
           'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
           'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" mc:Ignorable="wps">'
           f'<w:body>{body}</w:body></w:document>')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', ct); z.writestr('_rels/.rels', rels); z.writestr('word/document.xml', doc)


def para(t): return f'<w:p><w:r><w:t>{t}</w:t></w:r></w:p>'


def textbox(t):
    inner = f'<w:txbxContent>{para(t)}</w:txbxContent>'
    return ('<w:p><w:r><mc:AlternateContent>'
            f'<mc:Choice Requires="wps"><w:drawing><wp:anchor><a:graphic><a:graphicData><wps:wsp><wps:txbx>{inner}</wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice>'
            f'<mc:Fallback><w:pict><v:shape><v:textbox>{inner}</v:textbox></v:shape></w:pict></mc:Fallback>'
            '</mc:AlternateContent></w:r></w:p>')


def make():
    import openpyxl
    from openpyxl.workbook.properties import CalcProperties
    # Word：テキストボックスのある文書
    docx(os.path.join(D, 'tb_a.docx'), para('本文の一行目') + textbox('箱の中の文字') + para('本文の二行目'))
    docx(os.path.join(D, 'tb_b.docx'), para('本文の一行目') + textbox('箱の中の文字') + para('本文の二行目'))
    # 壊れた ZIP：無圧縮で作り、本文の1文字を書き換える（XML としては読めるが、CRC が合わない）
    p = os.path.join(D, 'crc_bad.docx'); docx(p, para('壊れていない文字ABC'), stored=True)
    b = bytearray(open(p, 'rb').read()); i = b.find('ABC'.encode()); b[i] = ord('X'); open(p, 'wb').write(bytes(b))
    # CSV：比較しない列（2列目）の値だけが違う。1列目は引用符付き
    open(os.path.join(D, 'q_a.csv'), 'w', encoding='utf-8').write('品名,数量,単価\n"1,200",100,5\n"A,B",7,8\n')
    open(os.path.join(D, 'q_b.csv'), 'w', encoding='utf-8').write('品名,数量,単価\n"1,200",,5\n"A,B",9,8\n')
    # Excel：別シート参照。右は先頭に1行足した（=Sheet2!A5 はそのまま）
    for name, shift in (('xs_a.xlsx', 0), ('xs_b.xlsx', 1)):
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Sheet1'; s2 = wb.create_sheet('Sheet2')
        for r in range(1, 8): s2.cell(r, 1, r * 10)
        if shift: ws.cell(1, 1, '追加した行')
        ws.cell(1 + shift, 1, '見出し'); ws.cell(2 + shift, 1, '=Sheet2!A5'); ws.cell(3 + shift, 1, '=Sheet2!A6*2')
        wb.save(os.path.join(D, name))
    # Excel：1904 年基準の日付（2026/12/19）
    import datetime
    wb = openpyxl.Workbook(); wb.epoch = openpyxl.utils.datetime.CALENDAR_MAC_1904
    ws = wb.active; ws.cell(1, 1, datetime.date(2026, 12, 19)); ws.cell(1, 1).number_format = 'yyyy/mm/dd'
    wb.save(os.path.join(D, 'd1904.xlsx'))
    # 大きなテキスト（読み込みに時間がかかる）と小さなテキスト
    open(os.path.join(D, 'big.txt'), 'w', encoding='utf-8').write(''.join(f'{i} 行目の文章です。読み込みに時間がかかるように、たくさん並べます。\n' for i in range(400000)))
    open(os.path.join(D, 'small.txt'), 'w', encoding='utf-8').write('小さなファイル\n')
    make_scan_pdfs()


def make_scan_pdfs():
    """1ページ目：白紙に近い表紙（左右同じ画像）、2ページ目：紙の取り込み（右を 4px ずらす）、3ページ目：図形で描いたページ（文字の情報なし）"""
    from PIL import Image, ImageDraw
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.utils import ImageReader
    W, H = 1240, 1754
    rnd = random.Random(7)
    cover = Image.new('L', (W, H), 255); ImageDraw.Draw(cover).rectangle([500, 300, 740, 330], fill=0)
    body = Image.new('L', (W, H), 255); dr = ImageDraw.Draw(body)
    for k in range(60):
        y = 200 + k * 22
        for x in range(150, 1050, 40):
            if rnd.random() < 0.8: dr.rectangle([x, y, x + 26, y + 12], fill=rnd.randint(0, 60))
    shifted = Image.new('L', (W, H), 255); shifted.paste(body, (4, 3))
    for name, pg2 in (('sc_a.pdf', body), ('sc_b.pdf', shifted)):
        c = canvas.Canvas(os.path.join(D, name), pagesize=A4)
        for im in (cover, pg2):
            buf = io.BytesIO(); im.save(buf, 'PNG'); buf.seek(0)
            c.drawImage(ImageReader(buf), 0, 0, A4[0], A4[1]); c.showPage()
        # 3ページ目：線と図形だけ（文字の情報も画像もない）
        c.setLineWidth(1)
        for k in range(40): c.line(60, 80 + k * 18, 530, 80 + k * 18); c.rect(70 + k * 10, 100 + k * 15, 8, 8, fill=1)
        if name == 'sc_b.pdf': c.rect(300, 700, 3, 3, fill=1)   # 右だけにある小さな点（ずれを許すと消える大きさ）
        c.showPage(); c.save()


async def main():
    make()
    async with Tool(O, 1440, 900) as t:
        ck = t.check
        # ---- Word：mc:Fallback を読まない ----
        await t.load(os.path.join(D, 'tb_a.docx'), os.path.join(D, 'tb_b.docx'))
        n = await t.js("S[0].lines.filter(l => l.includes('箱の中の文字')).length")
        ck('Word：テキストボックスの文字を1回だけ取り出す（Fallback を読まない）', n == 1, await t.js("S[0].lines"))
        # ---- ZIP の CRC ----
        await t.page.set_input_files('.slot[data-side="0"] input[type=file]', os.path.join(D, 'crc_bad.docx')); await t.page.wait_for_timeout(1500); await t.wait_idle()
        note = await t.js("document.body.innerText")
        ck('ZIP：中身が壊れている（CRC が合わない）ファイルは読み込まない', await t.js("S[0].name") != 'crc_bad.docx' and '壊れています' in note, await t.js("S[0] && S[0].name"))
        # ---- CSV の比較しない列 ----
        await t.load(os.path.join(D, 'q_a.csv'), os.path.join(D, 'q_b.csv')); await t.tab('text')
        await t.js("TV.st.skipCols.add(1); TV.compare()"); await t.page.wait_for_timeout(800)
        ck('CSV：比較しない列だけが違う行は、引用符付きの値があっても違いにしない', await t.js("TV.st.blocks.length") == 0, await t.js("TV.st.blocks.length"))
        await t.js("TV.st.skipCols.clear(); TV.compare()"); await t.page.wait_for_timeout(500)
        # ---- Excel の別シート参照 ----
        await t.load(os.path.join(D, 'xs_a.xlsx'), os.path.join(D, 'xs_b.xlsx')); await t.tab('text'); await t.page.wait_for_timeout(800)
        changed = await t.js("TV.st.blocks.map(b => b).length")
        rows = await t.js("TV.st.view.filter(r => r.t === 'c').length")
        ck('Excel：行を1行足しただけなら、別シート参照（=Sheet2!A5）の数式を変更にしない', rows == 0, (changed, rows, await t.js("S[1].lines")))
        # ---- 1904 年基準 ----
        await t.load_one(0, os.path.join(D, 'd1904.xlsx')); await t.page.wait_for_timeout(500)
        ck('Excel：1904 年基準の日付を 4 年ずらさずに読む', any('2026/12/19' in l for l in await t.js("S[0].lines")), await t.js("S[0].lines"))
        # ---- フォルダから開いたファイルの欄 ----
        await t.js("S[0].rel = 'sub/dir/a.xlsx'; App.updateSlot(0); 0")
        meta = await t.js("document.querySelector('.slot[data-side=\"0\"] .meta').textContent")
        ck('ファイル欄：フォルダの中の場所をタグのまま出さない', '<span' not in meta and 'sub/dir/' in meta, meta)
        # ---- 読み込みの競合 ----
        await t.js("window.__done = false; 0")
        await t.page.set_input_files('.slot[data-side="0"] input[type=file]', os.path.join(D, 'big.txt'))
        await t.page.wait_for_timeout(30)
        await t.js("""(() => { const f = new File(['小さなファイル\\n'], 'small.txt', { type: 'text/plain' }); App.loadFile(0, f).then(() => window.__done = true); return 0; })()""")
        await t.wait_for("window.__done === true", 60); await t.page.wait_for_timeout(3000); await t.wait_idle()
        ck('読み込みの競合：あとから読んだ小さなファイルを、先に始めた大きなファイルで上書きしない', await t.js("S[0].name") == 'small.txt', await t.js("S[0].name"))

        t.finish(allowed_errors=("ZIPの中身が壊れています",))

    async with Tool(O, 1440, 900) as t:
        ck = t.check
        # ---- スキャン PDF：ページごとの判定 ----
        await t.load(os.path.join(D, 'sc_a.pdf'), os.path.join(D, 'sc_b.pdf')); await t.tab('overlay')
        await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 90); await t.wait_idle()
        for k in (1, 2):
            await t.js(f"$('#ovLPage').value = '{k}'; $('#ovLPage').dispatchEvent(new Event('change')); 0")
            await t.wait_for(f"!!(OV.st.cur && OV.st.cur.l === {k} && OV.st.cur.regions)", 90); await t.wait_idle(); await t.page.wait_for_timeout(500)
        np = await t.js("JSON.stringify([...OV.st.notPaper])")
        al = await t.js("JSON.stringify(OV.st.align.get('1:1'))")
        ck('スキャン：白紙に近い表紙が「ずれ 0」でも、紙ではないと決めない', '"0:0"' not in np, np)
        ck('スキャン：表紙のあとのページも自動で位置合わせする', al not in ('null', '[0,0,0]'), al)
        ck('スキャン：図形で描いたページは、紙ではない（ずれを許さずに比べる）', '["2:2","vector"]' in np, np)
        ck('スキャン：図形で描いたページの小さな違い（右だけの点）を見つける', await t.js("OV.st.cur.regions.length") >= 1, await t.page.inner_text('#ovStats'))
        ck('スキャン：図形のページは、そう書いて知らせる', '図形で描いた' in await t.page.inner_text('#ovStats'), await t.page.inner_text('#ovStats'))

        # ---- ページ数が違うときの打ち切り ----
        await t.js("PageMatch._limit(0); PageMatch.invalidate(); 0")
        await t.js("S[1].getPages = (orig => async () => { const p = await orig(); return p.concat(p.slice(0, 1)); })(S[1].getPages); PageMatch.invalidate(); 0")
        await t.js("window.__pm = null; PageMatch.compute(null).then(() => window.__pm = PageMatch.skipped()); 0")
        await t.wait_for("window.__pm !== null", 60)
        ck('ページ数が違っても、時間がかかりそうなら見た目での対応付けを打ち切る', await t.js("window.__pm") is True)
        await t.js("PageMatch._limit(60000); 0")
        t.finish()

    # ---- 並べて表示の全ページ表示：見えないページの描画を手放す ----
    import test_page_pin as PP
    PP.make()
    async with Tool(O, 1440, 900, ov_scroll=True) as t:
        ck = t.check
        await t.load(PP.A, PP.B); await t.tab('overlay'); await t.wait_for('PageMatch.computed()', 60); await t.wait_idle()
        await t.click('#ovModes button[data-mode="side"]'); await t.page.wait_for_timeout(1500); await t.wait_idle()
        for _ in range(12):
            await t.page.mouse.move(700, 500); await t.page.mouse.wheel(0, 1500); await t.page.wait_for_timeout(700)
        await t.wait_idle()
        px = await t.js("OV._slotPx()")
        ck('並べて表示：描いたページの画素を数えられる（列の中の絵も数える）', px > 0, px)
        await t.js("OV._keep(1); OV._trim(); 0"); await t.page.wait_for_timeout(300)
        after = await t.js("OV._slotPx()")
        ph = await t.js("[...document.querySelectorAll('.ov-ph')].filter(x => !x.classList.contains('ov-blank')).every(x => x.style.height && !/NaN/.test(x.style.height))")
        ck('並べて表示：上限を超えたら、遠いページの描画を手放す', after < px, (px, after))
        ck('並べて表示：手放したページの仮の枠の大きさが壊れない', ph)
        await t.js("OV._keep(48e6); 0")
        t.finish()


if __name__ == "__main__": asyncio.run(main())
