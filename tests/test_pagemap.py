"""ページの一覧（ページマップ）と、テキスト比較の位置マップの縮尺（v1.5.16）"""
import asyncio, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harness import Tool, SAMPLES as SM, OUT as O

D = os.path.join(O, 'pmap')
C = SM + '00_共通サンプル（形式別）/'

# マップの帯（橙色の変更箇所）を画素から読む
BAND = """(() => {
  const m = document.querySelector('#locmap'), c = m.getContext('2d');
  const d = c.getImageData(0, 0, m.width, m.height).data, H = m.height, W = m.width;
  const ys = [];
  for (let y = 0; y < H; y++) { let hit = 0;
    for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] > 180 && d[i + 1] < 170 && d[i + 2] < 170) hit++; }
    if (hit > 2) ys.push(y); }
  return { H, band: ys.length ? [ys[0], ys[ys.length - 1]] : null }; })()"""


def w(name, s):
    p = os.path.join(D, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8').write(s)
    return p


async def main():
    os.makedirs(D, exist_ok=True)
    async with Tool(D) as t:
        ck, p = t.check, t.page

        # ================ テキスト比較の位置マップ：本文の行と同じ高さに印を出す ================
        short_a = w('short_a.txt', '1行目\n2行目\n3行目\n4行目\n5行目\n')
        short_b = w('short_b.txt', '1行目\n2行目を変えた\n3行目\n4行目\n5行目\n')
        long_a = w('long_a.txt', '\n'.join('%03d 行' % i for i in range(300)) + '\n')
        long_b = w('long_b.txt', '\n'.join(('%03d 行' % i) + ('（変更）' if i == 150 else '') for i in range(300)) + '\n')
        for name, a, b in [('スクロールの要らない5行', short_a, short_b), ('スクロールの要る300行', long_a, long_b)]:
            await t.load(a, b)
            await t.wait_idle()
            for wrap in (False, True):
                await t.js(f"Settings.set('wrap', {str(wrap).lower()})")
                await t.wait_idle(600)
                r = await p.evaluate(BAND)
                # 本文で、変更行が文書の中のどこにあるか
                y = await t.js("""(() => { const on = Settings.get('wrap');
                  const sc = on ? document.querySelector('#wrapView') : document.querySelector('#paneL');
                  const el = [...sc.querySelectorAll('.row')].find(e => e.className.includes('t-c'));
                  if (!el) return null;
                  const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
                  return { top, h: el.getBoundingClientRect().height, used: Math.max(sc.scrollHeight, sc.clientHeight) }; })()""")
                ok = bool(r['band']) and y is not None
                if ok:
                    # マップの帯の中心と、本文の変更行の中心が、マップの高さの 5% 以内で一致する
                    cen = (r['band'][0] + r['band'][1]) / 2 / r['H']
                    want_cen = (y['top'] + y['h'] / 2) / y['used']
                    ok = abs(cen - want_cen) < 0.05
                ck(f'位置マップ：{name}（折り返し{"あり" if wrap else "なし"}）の印が、本文の行と同じ高さに出る',
                   ok, (r, y))
            await t.js("Settings.set('wrap', false)")

        # 帯をクリックすると、その位置へ動く
        await t.load(long_a, long_b)
        await t.wait_idle()
        await p.mouse.click(*(await t.js("""(() => { const r = document.querySelector('#locmap').getBoundingClientRect();
          return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height * 0.75)]; })()""")))
        await p.wait_for_timeout(400)
        f = await t.js("(() => { const p = document.querySelector('#paneL'); return p.scrollTop / (p.scrollHeight - p.clientHeight); })()")
        ck('位置マップ：帯の 75% の高さを押すと、その辺りへ動く', 0.6 < f < 0.9, f)

        # ================ ページの一覧（ページマップ） ================
        imgs = [C + '13_画像_PNG/図面_RevA.png', C + '13_画像_PNG/図面_RevB.png']
        await t.load(imgs[0], imgs[1])
        for tab, btn, el in [('page', '#pvMapBtn', '#pvMap'), ('overlay', '#ovMapBtn', '#ovMap')]:
            await t.tab(tab)
            await t.wait_idle(1200)
            ck(f'[{tab}] ページ一覧は最初は閉じている', await t.js(f"document.querySelector('{el}').hidden") is True)
            await p.click(btn)
            await p.wait_for_timeout(500)
            ck(f'[{tab}] ボタンで開き、押した状態になる',
               await t.js(f"document.querySelector('{el}').hidden") is False
               and await t.js(f"document.querySelector('{btn}').getAttribute('aria-pressed')") == 'true')
            await t.wait_for(f"document.querySelectorAll('{el} .pm-cell.pm-ready').length >= 1", 60)
            await p.wait_for_timeout(2500)
            r = await t.js(f"""(() => {{ const c = document.querySelector('{el} .pm-cell');
              const cv = c.querySelector('canvas');
              return {{ cells: document.querySelectorAll('{el} .pm-cell').length,
                       w: cv.width, h: cv.height,
                       marks: c.querySelectorAll('.pm-ov span').length,
                       badge: (c.querySelector('.pm-badge') || {{}}).textContent,
                       on: c.classList.contains('on') }}; }})()""")
            ck(f'[{tab}] 縮小画像が描かれ、変更箇所の枠と件数が出る',
               r['cells'] == 1 and r['w'] == 84 and r['h'] > 10 and r['marks'] >= 1 and r['badge'] == str(r['marks']) and r['on'], r)
            # 画面に出ている件数と一致する（重ね合わせの結果と同じ数）
            if tab == 'overlay':
                ck('[overlay] ページ一覧の件数が、結果の件数と同じ',
                   (await t.ov_stats()).startswith(r['badge'] + ' 箇所'), (r['badge'], (await t.ov_stats())[:20]))
            await p.click(btn)
            await p.wait_for_timeout(200)
            ck(f'[{tab}] もう一度押すと閉じる', await t.js(f"document.querySelector('{el}').hidden") is True)

        # 複数ページ：クリックでそのページへ移り、片側だけのページには印が付く
        await t.load(C + '10_PDF_テキスト/見積書_初回.pdf', C + '10_PDF_テキスト/見積書_再提出.pdf')
        await t.tab('overlay')
        await t.wait_idle(1500)
        await p.click('#ovMapBtn')
        await t.wait_for("document.querySelectorAll('#ovMap .pm-cell').length >= 2", 30)
        n = await t.js("document.querySelectorAll('#ovMap .pm-cell').length")
        await p.click('#ovMap .pm-cell >> nth=1')
        await p.wait_for_timeout(1500)
        cur = await t.js("[...document.querySelectorAll('#ovMap .pm-cell')].findIndex(c => c.classList.contains('on'))")
        ck('ページ一覧：ますを押すとそのページへ移り、選択中の印が付く', n >= 2 and cur == 1, (n, cur))
        lab = await t.js("""[...document.querySelectorAll('#ovMap .pm-cell')].map(c => [c.className.includes('pm-add') ? '追加' : c.className.includes('pm-del') ? '削除' : '', (c.querySelector('.pm-n') || {}).textContent])""")
        ck('ページ一覧：左右のページ番号を出す（片側だけのページは追加・削除と示す）',
           all('/' in x[1] for x in lab), lab[:4])
        # キーボードで選べる
        await p.focus('#ovMap .pm-cell.on')
        await p.keyboard.press('ArrowDown')
        await p.wait_for_timeout(200)
        ck('ページ一覧：↑↓でますを選べる',
           await t.js("document.activeElement.classList.contains('pm-cell') && +document.activeElement.dataset.k === 2")
           if n > 2 else True)

        # 最後まで送っても落ちない
        t0 = time.time()
        await t.js("document.querySelector('#ovMap .pm-list').scrollTop = 1e9")
        await p.wait_for_timeout(1500)
        ck('ページ一覧：最後まで送っても落ちない', await t.js("!!document.querySelector('#ovMap .pm-cell')") and time.time() - t0 < 10)

        t.finish()


if __name__ == '__main__':
    asyncio.run(main())
