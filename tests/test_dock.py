"""重ね合わせ比較のパネルの配置（ユーザー要望 2026-12-01）
結果と表示の設定を別のパネルに分け、既定は結果が左・設定が右。各パネルを反対側へ移す・たたむ・開き直す。
配置はこのブラウザに保存し、保存データをすべて削除すると既定に戻る。狭い画面では表示領域の下に並べる"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O
from test_ui_feedback import make_docs

BOX = "(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)]; })"


async def main():
    os.makedirs(O, exist_ok=True)
    docs = make_docs()
    async with Tool(O, 1366, 768) as t:
        ck = t.check
        await t.load(docs['v1'], docs['v2'])
        if await t.js('App.tab') != 'overlay': await t.tab('overlay')
        await t.wait_for("/箇所|変更|差異|ありません/.test(document.querySelector('#ovStats').textContent)", 120)
        res, sett, view = await t.js(f"{BOX}('#ovResPanel')"), await t.js(f"{BOX}('#ovSetPanel')"), await t.js(f"{BOX}('#ovView')")
        ck('既定：結果のパネルは表示領域の左', res[1] <= view[0], (res, view))
        ck('既定：表示の設定のパネルは表示領域の右', sett[0] >= view[1], (sett, view))
        ck('結果のパネルに変更箇所の一覧と一括チェック', await t.js("!!document.querySelector('#ovResPanel #ovStats') && !!document.querySelector('#ovResPanel #ovNotes') && !!document.querySelector('#ovResPanel #ovScan')"))
        ck('設定のパネルに表示の調整・位置合わせ・ページの対応', await t.js("!!document.querySelector('#ovSetPanel #ovThr') && !!document.querySelector('#ovSetPanel #ovAuto') && !!document.querySelector('#ovSetPanel #ovMatch')"))
        ck('左のたたみボタンは « だけを出す', await t.js("[...document.querySelectorAll('#ovResPanel .dk-fold svg')].filter(s => getComputedStyle(s).display !== 'none').length") == 1)
        await t.shot('dock_default')

        # 結果を右へ移す → 右に上下に重なる（結果が上）、左の欄は消えて表示領域が広がる
        w0 = view[1] - view[0]
        await t.click('#ovResPanel .dk-move'); await t.page.wait_for_timeout(400)
        res, sett, view = await t.js(f"{BOX}('#ovResPanel')"), await t.js(f"{BOX}('#ovSetPanel')"), await t.js(f"{BOX}('#ovView')")
        ck('結果を右へ移せる', res[0] >= view[1], (res, view))
        ck('同じ側では上下に重ね、結果が上', res[3] <= sett[2] + 2 and abs(res[0] - sett[0]) < 2, (res, sett))
        ck('左の欄がなくなった分、表示領域が広がる', view[1] - view[0] > w0 + 200, (w0, view))
        ck('移したボタンにフォーカスが残る', await t.js("document.activeElement === document.querySelector('#ovResPanel .dk-move')"))
        await t.shot('dock_stacked')

        # 設定をたたむ → 右端に札。札で開き直す
        await t.click('#ovSetPanel .dk-fold'); await t.page.wait_for_timeout(300)
        ck('たたむと設定のパネルは隠れる', not await t.page.is_visible('#ovSetPanel'))
        ck('右端の帯に札が出る', await t.js("(r => !r.hidden && r.querySelector('.dk-tab[data-dock=set]') && r.textContent.includes('表示の設定'))(document.querySelector('.dk-rail[data-side=right]'))"))
        ck('札にフォーカスが移る', await t.js("document.activeElement && document.activeElement.matches('.dk-tab[data-dock=set]')"))
        saved = await t.js("JSON.parse(localStorage.getItem('doccmp:ovDock'))")
        ck('配置をこのブラウザに保存する', saved == {'res': {'side': 'right', 'open': True}, 'set': {'side': 'right', 'open': False}}, saved)
        # 読み込み直しても配置が残る
        await t.page.reload(); await t.page.wait_for_load_state('load')
        kept = "document.querySelector('#ovSetPanel').hidden && document.querySelector('#ovResPanel').parentNode.dataset.side === 'right'"
        try: await t.wait_for(f"window.App && !!document.querySelector('.dk-rail[data-side=right] .dk-tab[data-dock=set]') && {kept}", 15)
        except TimeoutError: pass
        ck('開き直しても配置が残る', await t.js(kept))
        await t.load(docs['v1'], docs['v2'])
        if await t.js('App.tab') != 'overlay': await t.tab('overlay')
        await t.page.wait_for_timeout(500)
        await t.click('.dk-tab[data-dock=set]'); await t.page.wait_for_timeout(300)
        ck('札を押すと開く', await t.page.is_visible('#ovSetPanel') and await t.js("document.querySelector('.dk-rail[data-side=right]').hidden"))
        ck('開いたらたたむボタンにフォーカス', await t.js("document.activeElement === document.querySelector('#ovSetPanel .dk-fold')"))

        # 結果をたたむと、左右どちらの欄も…：右には設定だけ。結果の札は右の帯
        await t.click('#ovResPanel .dk-fold'); await t.page.wait_for_timeout(300)
        ck('結果をたたむと右の帯に結果の札', await t.js("!!document.querySelector('.dk-rail[data-side=right] .dk-tab[data-dock=res]')"))
        # 表示方法ごとの項目の出し分けは、パネルを分けても効く
        await t.click('#ovModes button[data-mode=blink]'); await t.page.wait_for_timeout(300)
        ck('点滅では感度を隠し、間隔を出す', not await t.page.is_visible('#ovThr') and await t.page.is_visible('#ovBlinkMs'))
        await t.click('#ovModes button[data-mode=diff]'); await t.page.wait_for_timeout(300)

        # 保存データをすべて削除すると既定に戻る
        await t.click('#btnSettings')
        await t.page.wait_for_selector('#modal.on #setData'); await t.click('#setData')
        await t.page.wait_for_timeout(300)
        await t.page.click('#modal.on .foot button:nth-child(2)')   # すべて削除
        await t.page.wait_for_timeout(300)
        await t.page.click('#modal.on .foot button.primary')   # すべて削除する
        await t.page.wait_for_timeout(300)
        await t.page.keyboard.press('Escape'); await t.page.wait_for_timeout(300)
        ck('すべて削除すると既定の配置（結果は左で開く）に戻る', await t.js("document.querySelector('#ovResPanel').parentNode.dataset.side === 'left' && !document.querySelector('#ovResPanel').hidden && document.querySelector('.dk-rail[data-side=right]').hidden"))
        t.finish()

    # ---- スマートフォン：パネルは出さない（メニューと右下の「結果」から開く） ----
    async with Tool(O, 400, 800, mobile=True) as t:
        ck = t.check
        await t.load(docs['v1'], docs['v2'])
        if await t.js('App.tab') != 'overlay': await t.tab('overlay')
        await t.page.wait_for_timeout(1500)
        view = await t.js(f"{BOX}('#ovView')")
        # スマートフォンでは、パネルは出さず、メニュー（表示の設定）と右下の「結果」から開く（mobile.js）
        ck('スマートフォン：パネルは出さず、表示領域を広く使う', not await t.page.is_visible('#ovResPanel') and not await t.page.is_visible('#ovSetPanel') and view[3] - view[2] > 500, view)
        ck('スマートフォン：表示領域は画面の幅いっぱい', view[1] - view[0] >= 380, view)
        await t.shot('dock_mobile')
        t.finish()

asyncio.run(main())
