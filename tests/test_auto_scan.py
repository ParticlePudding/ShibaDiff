"""重ね合わせ：全ページの差分を自動で調べる（利用者の要望 2026-12-19「ページ数が少ないときは自動で走り、多ければ確認を取る。1分待たされるとイライラするので、そこが基準」）
・開いたら裏で全ページを調べ始め、1分以内に終わる見込みならそのまま最後まで調べる（結果の欄と通知）
・始めの2組の時間から1分を超えそうなら、止めて「続けて調べる／あとで」を尋ねる。「あとで」なら、その組では再び尋ねない
・「開いたら自動で調べる」を外せば、自動では調べない"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O
import test_region_nav as RN


async def main():
    RN.make()
    A, B = RN.A, RN.B
    # 1. 短く済む：自動で最後まで
    async with Tool(O, 1440, 900, auto_scan=True) as t:
        ck = t.check
        ck('「開いたら自動で調べる」は最初からオン', await t.js("$('#ovAutoScan').checked"))
        await t.load(A, B); await t.tab('overlay')
        await t.wait_for("/変更ありのページ/.test($('#ovScanRes').textContent)", 120)
        txt = await t.page.inner_text('#ovScanRes')
        ck('開くと、全ページを自動で調べ終える', '変更ありのページ: 2 / 5' in txt, txt[:80])
        ck('尋ねない', not await t.page.is_visible('#modal'))
        ck('終わったら知らせる', '全ページを調べました' in (await t.toast() or ''), await t.toast())
        t.finish()
    # 2. 長くかかりそう：尋ねる（試験では、自動で調べてよい時間を短くする）
    async with Tool(O, 1440, 900, auto_scan=True) as t:
        ck = t.check
        await t.js("OV.st.autoSec = 0.05")
        await t.load(A, B); await t.tab('overlay')
        await t.wait_for("document.querySelector('#modal') && !document.querySelector('#modal').hidden && /全ページの差分を調べますか/.test(document.querySelector('#modal').textContent)", 120)
        body = await t.page.inner_text('#modal')
        ck('長くかかりそうなら、続けるかを尋ねる', 'かかる見込み' in body and '続けて調べる' in body, body[:120])
        await t.page.get_by_role('button', name='あとで').click(); await t.page.wait_for_timeout(800)
        txt = await t.page.inner_text('#ovScanRes')
        ck('「あとで」なら止めて、あとから始められると示す', '自動では調べませんでした' in txt and not await t.js("OV.st.scanning"), txt)
        # 見方を変えて描き直しても、同じ組では再び尋ねない
        await t.click('#ovModes button[data-mode="side"]'); await t.page.wait_for_timeout(2500)
        ck('同じ組では再び尋ねない', not await t.page.is_visible('#modal') and not await t.js("OV.st.scanning"))
        t.finish()
    async with Tool(O, 1440, 900, auto_scan=True) as t:
        ck = t.check
        await t.js("OV.st.autoSec = 0.05")
        await t.load(A, B); await t.tab('overlay')
        await t.wait_for("document.querySelector('#modal') && !document.querySelector('#modal').hidden && /全ページの差分を調べますか/.test(document.querySelector('#modal').textContent)", 120)
        await t.page.get_by_role('button', name='続けて調べる').click()
        await t.wait_for("/変更ありのページ/.test($('#ovScanRes').textContent)", 120)
        ck('「続けて調べる」なら最後まで調べる', '変更ありのページ: 2 / 5' in await t.page.inner_text('#ovScanRes'))
        t.finish()
    # 3. 自動を外すと調べない
    async with Tool(O, 1440, 900, auto_scan=True) as t:
        ck = t.check
        await t.tab('overlay') if False else None
        await t.js("$('#ovAutoScan').click()")
        ck('外すと設定に残る', await t.js("Settings.get('ovAutoScan')") is False)
        await t.load(A, B); await t.tab('overlay'); await t.page.wait_for_timeout(4000)
        ck('外すと自動では調べない', not (await t.page.inner_text('#ovScanRes')).strip() and not await t.js("OV.st.scanning"))
        t.finish()


if __name__ == "__main__":
    asyncio.run(main())
