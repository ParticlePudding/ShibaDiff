"""重ね合わせの偽陽性（変わっていない字に枠が付く）と、見落としがないこと（v1.5.19）
   5回目の利用者レビューで、航空の整備管理が「別表2 の『整備管理部長』に枠が付く」、
   食品の品質保証が「同じ版下でも PDF だと栄養成分の数値に枠が付かない」と報告した件。"""
import asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, OUT as O

D = os.path.join(O, 'ovfp')


def _font():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    try:
        pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
        return 'HeiseiKakuGo-W5'
    except Exception:
        return 'Helvetica'


def make_table(path, ver):
    """表の「年数」の列だけが変わり、その右の「部長」の列は**文字は同じまま 0.1pt だけ右へずれる**。
       実文書では、前の文字の送り幅がわずかに変わるとこうなる。0.1pt（約0.2画素）のずれで、
       明るさの差は最大 69・1,192 画素（実データの偽陽性は最大 64）。画素の数では捕まらないので、
       「差の大きさ」で落とせているかを見る"""
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    f, (W, H) = _font(), A4
    c = canvas.Canvas(path, pagesize=A4)
    c.setFont(f, 11)
    rows = [('ＯＰ 運航前点検', 3 if ver == 1 else 5, '整備管理部長'),
            ('Ａ 運航前点検及びＡ整備', 3 if ver == 1 else 5, '整備管理部長'),
            ('Ｃ Ｃ整備及びＤ整備', 5 if ver == 1 else 7, '整備本部長'),
            ('Ｓ 装備品整備', 3 if ver == 1 else 4, '整備管理部長')]
    c.drawString(60, H - 80, '別表2 確認主任者の資格の区分及び権限')
    for k, (name, yr, post) in enumerate(rows):
        y = H - 120 - k * 24
        c.drawString(60, y, name)
        c.drawString(330, y, f'{yr}年')      # ここだけが変わる
        c.drawString(400 + (0 if ver == 1 else 0.1), y, post)   # 文字は同じ。0.1pt だけずれる
    c.showPage(); c.save()


def make_label(path, ver):
    """小さな数字（栄養成分）だけが変わる版下。ベクターの PDF で拾えるかを見る"""
    from reportlab.pdfgen import canvas
    f = _font()
    c = canvas.Canvas(path, pagesize=(360, 360))
    c.setFont(f, 6)
    vals = [('エネルギー', 186 if ver == 1 else 174, 'kcal'), ('たんぱく質', 9.8 if ver == 1 else 9.2, 'g'),
            ('脂質', 12.4 if ver == 1 else 11.6, 'g'), ('炭水化物', 9.1 if ver == 1 else 8.5, 'g'),
            ('食塩相当量', 1.2 if ver == 1 else 1.1, 'g')]
    c.setFont(f, 8); c.drawString(20, 330, '栄養成分表示（1個あたり）')
    c.setFont(f, 6)
    for k, (nm, v, u) in enumerate(vals):
        y = 310 - k * 12
        c.drawString(24, y, nm)
        c.drawString(120, y, f'{v}{u}')
    c.setFont(f, 7); c.drawString(20, 220, f'内容量 {150 if ver == 1 else 140}g')
    c.showPage(); c.save()


async def main():
    os.makedirs(D, exist_ok=True)
    make_table(os.path.join(D, '別表_第1版.pdf'), 1)
    make_table(os.path.join(D, '別表_第2版.pdf'), 2)
    make_label(os.path.join(D, '版下_旧.pdf'), 1)
    make_label(os.path.join(D, '版下_新.pdf'), 2)
    # 文字の情報のない画像の組（手がかりを出さないことの確認用）
    from PIL import Image, ImageDraw
    for nm, v in (('図_前.png', 0), ('図_後.png', 1)):
        im = Image.new('RGB', (400, 300), 'white'); dr = ImageDraw.Draw(im)
        dr.rectangle([40, 40, 200, 140], outline=(0, 0, 0), width=3)
        dr.rectangle([220, 40 + v * 30, 360, 140 + v * 30], fill=(0, 0, 0))
        im.save(os.path.join(D, nm))

    Z = """(() => { const c = OV.st.cur, r = c && c.res; if (!r) return null;
      return { 箇所: (c.regions||[]).length, scan: r.scan, 枠: (c.regions||[]).map(z =>
        [+(z.x/r.W*100).toFixed(1), +(z.y/r.H*100).toFixed(1), +(z.w/r.W*100).toFixed(1), +(z.h/r.H*100).toFixed(1)]) }; })()"""

    async with Tool(os.path.join(D, 'out')) as t:
        ck = t.check
        # ---- 偽陽性：変わっていない「部長」の列に枠を付けない ----
        await t.load(os.path.join(D, '別表_第1版.pdf'), os.path.join(D, '別表_第2版.pdf'))
        if await t.js('App.tab') != 'overlay':
            await t.tab('overlay')
        await t.wait_for("/箇所|差異|変更/.test(document.querySelector('#ovStats').textContent)", 120)
        await t.wait_idle(1500)
        r = await t.js(Z)
        # 枠は近い変更をまとめるので、数ではなく「その位置が枠に覆われているか」で見る
        def covered(zs, x, y, m=1.5):
            return any(zx - m <= x <= zx + zw + m and zy - m <= y <= zy + zh + m for zx, zy, zw, zh in zs)
        # 「年数」の列は横 55.5%（330pt / 595pt）、「部長」の列は横 67%（400pt / 595pt）。行は縦 13〜22%
        ck('変わった「年数」の列には枠が付く',
           all(covered(r['枠'], 55.5, y) for y in (13.5, 16.4, 19.2, 22.1)), r['枠'])
        ck('変わっていない「部長」の列には枠が付かない（アンチエイリアスだけの差を枠にしない）',
           not any(covered(r['枠'], 67.2, y, 0.5) for y in (13.5, 16.4, 19.2, 22.1)), r['枠'])

        # ---- 感度を上げれば、利用者の指定どおり薄い差も拾う（採用の下限も下がる）----
        await t.js("(() => { const e = $('#ovThr'); e.value = 160; e.dispatchEvent(new Event('input', {bubbles:true})); })()")
        await t.page.wait_for_timeout(3200)
        hi = await t.js(Z)
        ck('感度を最大にすると「部長」の列も拾う（採用の下限が感度に従う）',
           any(covered(hi['枠'], 67.2, y) for y in (13.5, 16.4, 19.2, 22.1)), hi['枠'])
        await t.js("(() => { const e = $('#ovThr'); e.value = 105; e.dispatchEvent(new Event('input', {bubbles:true})); })()")
        await t.page.wait_for_timeout(2500)

        # ---- 見落とし：ベクターPDF の小さな数字（6pt）を拾う ----
        await t.load(os.path.join(D, '版下_旧.pdf'), os.path.join(D, '版下_新.pdf'))
        if await t.js('App.tab') != 'overlay':
            await t.tab('overlay')
        await t.wait_for("/箇所|差異|変更/.test(document.querySelector('#ovStats').textContent)", 120)
        await t.wait_idle(1500)
        lb = await t.js(Z)
        ck('文字情報のない版下PDFは、紙の取り込みとして扱わない（ずれを許さずに比べる）', lb['scan'] is False, lb['scan'])
        # 栄養成分の5つの値は横 33.3%（120pt / 360pt）・縦 13.9〜27.2%、内容量は横 13%・縦 38.9%
        pts = [(33.3, 13.9), (33.3, 17.2), (33.3, 20.6), (33.3, 23.9), (33.3, 27.2), (13.0, 38.9)]
        miss = [q for q in pts if not covered(lb['枠'], q[0], q[1])]
        ck('6pt の数字5つと内容量の変更（計6か所）を、1つも落とさずに拾う',
           not miss, [lb['箇所'], miss, lb['枠']])

        # ---- 変更箇所に手がかりを添える（文字のある PDF どうし。FR-R4-10・FR-R5-04・FR-R5-05）----
        await t.load(os.path.join(D, '別表_第1版.pdf'), os.path.join(D, '別表_第2版.pdf'))
        if await t.js('App.tab') != 'overlay':
            await t.tab('overlay')
        await t.wait_for("/箇所|差異|変更/.test(document.querySelector('#ovStats').textContent)", 120)
        await t.wait_idle(1200)
        cl = await t.js("[...document.querySelectorAll('#ovNotes .ov-clue')].map(e => e.textContent)")
        ck('変更箇所の一覧に、その行の文字を「変更前 → 変更後」で添える',
           cl and any('運航前点検' in x and '→' in x for x in cl), cl[:3])
        await t.page.click('#ovReport'); await t.page.wait_for_timeout(800)
        h = open(await t.download('#modal .foot button:has-text("変更のあるページだけ")'), encoding='utf-8').read()
        ck('レポートにも「その行の文字」の列が入る',
           'その行の文字（変更前 → 変更後）' in h and h.count('<td class="clue">') >= 1,
           ['その行の文字（変更前 → 変更後）' in h, h.count('<td class="clue">')])

        # 画像どうしには文字の情報がないので、手がかりは出さない
        await t.load(os.path.join(D, '図_前.png'), os.path.join(D, '図_後.png'))
        if await t.js('App.tab') != 'overlay':
            await t.tab('overlay')
        await t.wait_for("/箇所|差異|変更/.test(document.querySelector('#ovStats').textContent)", 120)
        await t.wait_idle(1200)
        ck('文字のない PDF では、手がかりを出さない（当てずっぽうを書かない）',
           not await t.js("document.querySelectorAll('#ovNotes .ov-clue').length"))
        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
