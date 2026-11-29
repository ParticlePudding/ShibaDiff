"""ヘッダー・フッターを比較から外す機能（v1.5.18。利用者の指示 2026-11-29）"""
import asyncio, os, sys, zipfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, OUT as O

D = os.path.join(O, 'hf')
NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
RNS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'


def make_pdf(path, pages, ver):
    """各ページに「表題 第N版」（上端）と「○○課 n / m」（下端）があり、本文は共通の PDF"""
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    try:
        pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
        f = 'HeiseiKakuGo-W5'
    except Exception:
        f = 'Helvetica'
    W, H = A4
    c = canvas.Canvas(path, pagesize=A4)
    for p in range(1, pages + 1):
        c.setFont(f, 9)
        c.drawString(40, H - 28, f'湊南大学 学内審査要領 第{ver}版')          # ヘッダー（上端）
        c.drawString(40, 24, f'湊南大学 研究推進課 {p} / {pages}')             # フッター（下端）
        c.setFont(f, 11)
        for k in range(16):
            y = H - 80 - k * 20
            body = f'第{(p - 1) * 16 + k + 1}条 審査は委員会の議を経て行うものとする。'
            if ver == 2 and p == 2 and k == 3:
                body = f'第{(p - 1) * 16 + k + 1}条 審査は委員会の議を経て、学長が決定する。'   # 本文の変更1か所
            c.drawString(40, y, body)
        c.showPage()
    c.save()


def make_docx(path, ver):
    doc = (f'<?xml version="1.0" encoding="UTF-8"?><w:document {NS}><w:body>'
           f'<w:p><w:r><w:t>第1条 目的</w:t></w:r></w:p>'
           f'<w:p><w:r><w:t>契約金額は{120 if ver == 1 else 130}万円とする。</w:t></w:r></w:p>'
           f'<w:sectPr><w:headerReference {RNS} w:type="default" r:id="rId10"/>'
           f'<w:footerReference {RNS} w:type="default" r:id="rId11"/></w:sectPr>'
           f'</w:body></w:document>')
    hdr = f'<?xml version="1.0" encoding="UTF-8"?><w:hdr {NS}><w:p><w:r><w:t>文書番号 QA-001　第{ver}版　社外秘</w:t></w:r></w:p></w:hdr>'
    ftr = f'<?xml version="1.0" encoding="UTF-8"?><w:ftr {NS}><w:p><w:r><w:t>- {ver} -　作業指示書</w:t></w:r></w:p></w:ftr>'
    rels = (f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>'
            f'<Relationship Id="rId11" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
            f'</Relationships>')
    ct = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="xml" ContentType="application/xml"/></Types>')
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr('[Content_Types].xml', ct)
        z.writestr('word/document.xml', doc)
        z.writestr('word/header1.xml', hdr)
        z.writestr('word/footer1.xml', ftr)
        z.writestr('word/_rels/document.xml.rels', rels)


def make():
    os.makedirs(D, exist_ok=True)
    make_pdf(os.path.join(D, '要領_第1版.pdf'), 6, 1)
    make_pdf(os.path.join(D, '要領_第2版.pdf'), 6, 2)
    make_docx(os.path.join(D, '指示書_第1版.docx'), 1)
    make_docx(os.path.join(D, '指示書_第2版.docx'), 2)
    open(os.path.join(D, '台帳_a.csv'), 'w', encoding='utf-8').write('No,品名,数量\n1,ねじ,10\n2,ナット,20\n')
    open(os.path.join(D, '台帳_b.csv'), 'w', encoding='utf-8').write('No,品名,数量\n1,ねじ,15\n2,ナット,20\n')


ST = """(() => ({
  箇所: TV.st.blocks.length,
  行: (() => { const c = {}; for (const r of TV.st.rows) c[r.t] = (c[r.t]||0)+1; return c; })(),
  外した行: [0,1].map(i => { const v = App.hfLines(i); return v ? [...v].reduce((a,b)=>a+b,0) : 0; }),
  状態: (document.querySelector('#textStatus').textContent || '').replace(/\\s+/g,' '),
  印: document.querySelectorAll('#diffwrap .hfmk').length,
}))()"""


async def main():
    make()
    async with Tool(os.path.join(D, 'out')) as t:
        ck, p = t.check, t.page

        # ---- PDF：自動で見つけて外す ----
        await t.js("Settings.set('hfSkip','off')")
        await t.load(os.path.join(D, '要領_第1版.pdf'), os.path.join(D, '要領_第2版.pdf'))
        await t.wait_idle(1500)
        off = await t.js(ST)
        ck('PDF：外さないときは、ヘッダー・フッターの違いも差分に出る（6ページ分の版名＋ページ番号）',
           off['行'].get('c', 0) >= 7, off['行'])
        ck('外していないときは、差分の多くがヘッダー・フッターであることを知らせる',
           '※ 差分' in off['状態'] and 'ヘッダー・フッター' in off['状態'], off['状態'][:120])

        await t.js("Settings.set('hfSkip','auto')")
        await p.wait_for_timeout(1500)
        au = await t.js(ST)
        ck('PDF：自動で見つけて外すと、版名とページ番号の差分が消える（本文の1か所だけが残る）',
           au['箇所'] == 1 and au['行'].get('c', 0) == 1, [au['箇所'], au['行']])
        ck('PDF：外した行は左右6行ずつ（ヘッダー6＋フッター6 の 12 行）', au['外した行'] == [12, 12], au['外した行'])
        ck('外した行の件数を状態表示に出す', '比較から外しています' in au['状態'], au['状態'][:120])
        ck('外した行に H/F の印を付ける', au['印'] > 0, au['印'])

        # ---- PDF：上下の幅で外す ----
        await t.js("Settings.set('hfSkip','mm'); Settings.set('hfTop',15); Settings.set('hfBottom',15)")
        await p.wait_for_timeout(1500)
        mm = await t.js(ST)
        ck('PDF：上下15mm で外しても、本文の1か所だけが残る', mm['箇所'] == 1, [mm['箇所'], mm['行']])
        ck('PDF：上下15mm で外す行は、自動のときと同じ12行', mm['外した行'] == [12, 12], mm['外した行'])
        await t.js("Settings.set('hfTop',0); Settings.set('hfBottom',0)")
        await p.wait_for_timeout(1200)
        z = await t.js(ST)
        ck('PDF：上下0mm なら1行も外さない', z['外した行'] == [0, 0] and z['箇所'] == off['箇所'], [z['外した行'], z['箇所']])

        # ---- つまみの同期と比較条件の印 ----
        await t.js("Settings.set('hfSkip','auto')")
        await p.wait_for_timeout(800)
        ck('比較条件と重ね合わせのつまみが同期する',
           await t.js("$('#oHf').value === 'auto' && (!$('#ovHf') || $('#ovHf').value === 'auto')"))
        ck('比較条件の印に数える', (await t.js("$('#oBadge').textContent")) == '1', await t.js("$('#oBadge').textContent"))
        await t.js("$('#ovHf').value='off'; $('#ovHf').dispatchEvent(new Event('change',{bubbles:true}))")
        await p.wait_for_timeout(900)
        ck('重ね合わせ側で変えると、比較条件側にも反映する',
           await t.js("Settings.get('hfSkip') === 'off' && $('#oHf').value === 'off'"))

        # ---- Word：ヘッダー・フッターの節 ----
        await t.js("Settings.set('hfSkip','off')")
        await t.load(os.path.join(D, '指示書_第1版.docx'), os.path.join(D, '指示書_第2版.docx'))
        await t.wait_idle(1200)
        wo = await t.js(ST)
        await t.js("Settings.set('hfSkip','auto')")
        await p.wait_for_timeout(1200)
        wa = await t.js(ST)
        ck('Word：ヘッダー・フッターの節の行を外す', wa['外した行'][0] >= 2 and wa['外した行'][1] >= 2, wa['外した行'])
        ck('Word：外すと、本文の変更（120→130万円）だけが残る',
           wa['箇所'] == 1 and wo['箇所'] > wa['箇所'], [wo['箇所'], wa['箇所']])

        # ---- 対象外の形式 ----
        await t.load(os.path.join(D, '台帳_a.csv'), os.path.join(D, '台帳_b.csv'))
        await t.wait_idle(1000)
        cs = await t.js(ST)
        ck('CSV：ヘッダー・フッターの概念がないので、1行も外さない（結果は変わらない）',
           cs['外した行'] == [0, 0] and cs['箇所'] == 1, [cs['外した行'], cs['箇所']])

        # ---- パッチは本当の差分から作る ----
        await t.load(os.path.join(D, '台帳_a.csv'), os.path.join(D, '台帳_b.csv'))
        await t.wait_idle(800)
        await t.js("Settings.set('hfSkip','off')")
        t.finish()

    # ---- 重ね合わせ：帯を比べない ----
    async with Tool(os.path.join(D, 'out2')) as t:
        await t.js("Settings.set('hfSkip','off')")
        await t.load(os.path.join(D, '要領_第1版.pdf'), os.path.join(D, '要領_第2版.pdf'))
        if await t.js('App.tab') != 'overlay':
            await t.tab('overlay')
        await t.wait_for("/箇所|差異|変更/.test(document.querySelector('#ovStats').textContent)", 120)
        await t.wait_idle(1500)
        n0 = await t.js("(OV.st.cur && OV.st.cur.regions || []).length")
        await t.js("Settings.set('hfSkip','auto')")
        await t.page.wait_for_timeout(4500)
        n1 = await t.js("(OV.st.cur && OV.st.cur.regions || []).length")
        st = await t.ov_stats()
        t.check('重ね合わせ：検査範囲を狭めると、1ページ目の版名とページ番号の枠が消える', n1 < n0, [n0, n1])
        t.check('重ね合わせ：帯を狭めていることを結果に出す', '検査範囲を狭めています' in st, st[-90:])
        await t.js("Settings.set('hfSkip','off')")
        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
