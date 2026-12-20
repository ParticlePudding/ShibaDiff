"""レビュー用ヘルパー：headless Chrome でShibaDiff を操作する。

使い方（例）:
    import asyncio, sys, os
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from harness import Tool

    async def main():
        async with Tool(out_dir=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out'), width=1440, height=900) as t:
            await t.load('/path/left.docx', '/path/right.docx')      # 左右に読み込む
            print(await t.status())                                 # テキスト比較のステータス行
            print(await t.visible_rows(40))                         # 表示中の差分行（テキスト）
            await t.shot('text')                                    # スクリーンショット → out_dir/text.png
            await t.tab('page'); await t.shot('page')               # タブ切替: text / page / overlay / folder
            await t.tab('overlay'); print(await t.ov_stats())
            await t.click('#tNext')                                 # 任意のセレクタをクリック
            await t.key('Alt+ArrowDown')                            # キー操作
            print(await t.js('TV.st.blocks.length'))               # 任意のJS評価
            print(t.errors)                                         # コンソールエラー・例外
    asyncio.run(main())

主なセレクタ:
  タブ: #tabs button[data-tab=text|page|overlay|folder]
  テキスト比較: #tFirst #tPrev #tNext #tLast（v1.5.15 で、差分のコピー・元に戻す・やり直しはなくした）
                比較条件は details#oPop の中（先に '#oPop summary' を押して開く）：#oWs(select) #oCase #oBlank #oZen
                #oFold(checkbox) #searchBox #tFind #tLayout #tPatch #tReport
                ステータス #textStatus、行 .pane .row（.t-c 変更 .t-d 左のみ .t-i 右のみ .cd 文字差分）
  ファイル欄: .slot[data-side="0|1"]  中のボタン button[data-act=edit|save|close] select[data-act=enc|eol]
  ページ表示: ツール [data-tool=select|pen|marker|rect|note|eraser]  #zSel #zIn #zOut #pvShow #pvSync
              #annExport #annImport #pvPrint  列 .pv-col[data-side] 内 svg（注釈レイヤー）
  重ね合わせ: #ovModes button[data-mode=diff|overlay|swipe|blink|side] #ovLPage #ovRPage #ovLNext ...
              #ovThr #ovTolPx(ずれの許容) #ovColor #ovBoxes #ovFaint #ovDx #ovDy #ovAuto #ovScan #ovScanRes #ovStats #ovRegNext
  フォルダ: .fd-slot[data-side] input（webkitdirectory）→ t.load_folders(left_dir, right_dir)  #fdTable #fdStatus
  モーダル: #modal.on  .dlg .foot button.primary（OK/適用） #askPw #edTa
  ヘルプ: #btnHelp
"""
import asyncio, os, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOL = 'file://' + os.path.join(ROOT, 'ShibaDiff.html')
SAMPLES = os.path.join(ROOT, 'samples') + '/'
FIXTURES = os.path.join(ROOT, 'tests', 'fixtures') + '/'
OUT = os.path.join(ROOT, 'tests', 'out')
# Chrome の場所：環境変数 CHROME_PATH → /usr/bin/google-chrome → Playwright 同梱の Chromium
CHROME = os.environ.get('CHROME_PATH') or ('/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None)


class Tool:
    def __init__(self, out_dir, width=1440, height=900, mobile=False, auto_scan=False, ov_scroll=None, dpr=1):
        # dpr：画面の拡大率（devicePixelRatio）。Retina・Windows の 200% 表示を試すときは 2
        # 重ね合わせの表示方法。None なら画面の既定（全ページ表示）。PC の古い試験は1ページ表示を前提にしているので False を既定にする
        self.ov_scroll = ov_scroll if ov_scroll is not None else (None if mobile else False)
        self.auto_scan = auto_scan  # 重ね合わせの全ページ自動チェック（既定は切る：ほかの試験の操作とぶつからないように）
        self.out_dir = out_dir; os.makedirs(out_dir, exist_ok=True)
        self.w, self.h, self.mobile, self.dpr = width, height, mobile, dpr
        self.errors = []
        self.results = []

    async def __aenter__(self):
        self._p = await async_playwright().start()
        self.browser = await self._p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        self.ctx = await self.browser.new_context(viewport={'width': self.w, 'height': self.h}, accept_downloads=True,
                                                  device_scale_factor=self.dpr, has_touch=self.mobile, is_mobile=self.mobile)
        self.page = await self.ctx.new_page()
        # 画面（DOM）が最後に変わった時刻。settle() が「落ち着いたか」を見るのに使う
        # 短いタイマー（1.5 秒以下の setTimeout）が残っている間も「まだ」とみなす（入力の間引き・遅れて描く処理を待つため）
        await self.ctx.add_init_script("""(() => { const T = window.__timers = new Set(), st = window.setTimeout, ct = window.clearTimeout;
          window.setTimeout = function (f, d, ...a) { const short = !(d > 1500); let id; id = st.call(window, function () { T.delete(id); return typeof f === 'function' ? f.apply(this, arguments) : undefined; }, d, ...a); if (short) T.add(id); return id; };
          window.clearTimeout = function (id) { T.delete(id); return ct.call(window, id); }; })()""")
        await self.ctx.add_init_script("window.__lastMut = 0; new MutationObserver(() => { window.__lastMut = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); ['scroll', 'transitionrun', 'transitionend', 'animationstart', 'animationend'].forEach(e => addEventListener(e, () => { window.__lastMut = performance.now(); }, true));")
        if self.ov_scroll is False:
            await self.ctx.add_init_script("try { if (!localStorage.getItem('doccmp:settings')) localStorage.setItem('doccmp:settings', JSON.stringify({ovScroll: false, ver: 2})); } catch (e) {}")
        self.page.on('console', lambda m: self.errors.append(f'console.{m.type}: {m.text}') if m.type in ('error',) else None)
        self.page.on('pageerror', lambda e: self.errors.append(f'pageerror: {e}'))
        self.page.on('dialog', lambda d: (self.errors.append(f'DIALOG({d.type}): {d.message}'), asyncio.ensure_future(d.dismiss())))
        await self.page.goto(TOOL)
        if not self.auto_scan: await self.page.evaluate("Settings.set('ovAutoScan', false); document.querySelector('#ovAutoScan').checked = false")
        await self.page.evaluate("window.showSaveFilePicker = undefined; window.print = () => { window.__printed = document.querySelectorAll('#printArea img').length; }")
        return self

    async def __aexit__(self, *a):
        await self.browser.close(); await self._p.stop()

    # ---- 合否の判定 ----
    def check(self, name, cond, info=''):
        """条件を確かめて記録する。最後に finish() で、1つでも NG があれば終了コード 1 にする"""
        self.results.append((name, bool(cond)))
        print(('OK  ' if cond else 'NG  ') + name + (f'  [{info}]' if info != '' else ''), flush=True)
        return bool(cond)

    def finish(self, allowed_errors=()):
        """想定外のエラー（console.error・ページの例外・ネイティブのダイアログ）がないことも確かめる"""
        bad = [e for e in self.errors if not any(a in e for a in allowed_errors)]
        self.check('想定外のエラーがない', not bad, bad if bad else '')
        fails = [n for n, ok in self.results if not ok]
        print(f'== {len(self.results) - len(fails)} / {len(self.results)} OK' + (f'  NG: {", ".join(fails)}' if fails else ''), flush=True)
        if fails: raise SystemExit(1)

    async def wait_for(self, expr, timeout=120):
        """CSPで eval が禁止されているため、Python側でポーリングする"""
        # 配列を返す式は、空の配列 [] が Python では偽になり、「準備できたが 0 件」を「まだ」と取り違えて待ち続ける。
        # 取り違えを防ぐため、配列が返ったらすぐ止める（!!(...) や .length で書く）
        t0 = time.time()
        while time.time() - t0 < timeout:
            v = await self.page.evaluate(expr)
            if isinstance(v, list): raise TypeError(f'wait_for の式が配列を返しました（空の配列は偽になります）。!!(...) で包んでください: {expr}')
            if v: return
            await asyncio.sleep(0.1)
        raise TimeoutError(expr)

    # 落ち着くまで待つ：①「処理中」の表示が消え、アプリの時間のかかる処理（描画・比較・読み込み。window.__pending）が 0 になる
    # ②そのあと quiet ミリ秒、処理も画面の変化もない。②は最大 cap ミリ秒まで（点滅表示など、画面が変わり続けるときのため）
    # 決め打ちの待ち時間（wait_for_timeout）の代わりに使う。速く終われば早く進み、遅い環境では終わるまで待つ
    SETTLED = "(q => (document.querySelector('#modal').classList.contains('on') || !document.querySelector('#busy').classList.contains('on') && (!window.__pending || (__pending.n === 0 && performance.now() - __pending.last >= q))) && performance.now() - Math.max(window.__lastMut || 0, window.__settle0 || 0) >= q && !(window.__timers && window.__timers.size))"

    async def settle(self, cap=1000, quiet=150, timeout=120):
        if os.environ.get('SETTLE_LOG'):
            t0 = time.time(); r = await self._settle(cap, quiet, timeout); dt = time.time() - t0
            if dt > 1.0: import traceback; print(f'[settle {dt:.1f}s cap={cap}] ' + ' <- '.join(f'{f.name}:{f.lineno}' for f in traceback.extract_stack()[-4:-1]), flush=True)
            return r
        return await self._settle(cap, quiet, timeout)

    async def _settle(self, cap, quiet, timeout):
        # 確認・入力のダイアログが開いているときは、利用者の答えを待っている処理があっても待たない
        try: await self.wait_for("document.querySelector('#modal').classList.contains('on') || !document.querySelector('#busy').classList.contains('on') && (!window.__pending || __pending.n === 0)", timeout)
        except TimeoutError:
            raise TimeoutError('処理が終わらない：' + str(await self.page.evaluate("window.__pending && JSON.stringify(__pending.active)")))
        t0 = time.time()
        # 静かな時間は、待ちはじめた時刻からも数える（操作の効き目＝スクロールなどが始まる前に「静か」と判定しないように）
        await self.page.evaluate("window.__settle0 = performance.now()")
        while (time.time() - t0) * 1000 < cap:
            if await self.page.evaluate(f"{self.SETTLED}({quiet})"): return True
            await asyncio.sleep(0.05)
        return False

    async def wait_idle(self, extra=300):
        await self.settle(cap=max(extra, 150))

    async def load_one(self, side, path, settle=True):
        t0 = time.time()
        await self.page.set_input_files(f'.slot[data-side="{side}"] input[type=file]', path)
        await self.wait_for(f"!!(S[{side}] && S[{side}].name === {os.path.basename(path)!r})")
        # settle=False：続けてもう片側を読み込むとき。片側だけの描画（すぐ捨てられる）の終わりは待たない
        if settle: await self.wait_idle()
        else: await self.wait_for("!document.querySelector('#busy').classList.contains('on')")
        return round(time.time() - t0, 2)

    async def load(self, left, right):
        """左右に読み込み、読み込み秒数を返す"""
        a = await self.load_one(0, left, settle=False); b = await self.load_one(1, right)
        return a, b

    async def tab(self, name):
        # スマートフォン用の画面（幅 760px 以下）では、下のタブで切り替える
        if await self.page.evaluate("document.documentElement.classList.contains('m')"):
            if name == 'folder':
                await self.page.evaluate("App.setMode('folder')"); await self.settle(cap=300); return
            await self.page.click(f'#mNav button[data-tab={name}]')
            await self.wait_for(f"App.tab === {name!r}", 10); await self.settle(cap=1500 if name != 'text' else 500); return
        if name == 'folder':  # フォルダ比較は「モード」の切り替え
            await self.page.click('#modeSw button[data-mode=folder]'); await self.settle(cap=300); return
        if await self.page.evaluate("App.mode") != 'file':
            await self.page.click('#modeSw button[data-mode=file]'); await self.settle(cap=300)
        await self.page.click(f'#tabs button[data-tab={name}]')
        await self.wait_for(f"App.tab === {name!r}", 10); await self.settle(cap=1500 if name != 'text' else 500)

    async def status(self):
        return (await self.page.inner_text('#textStatus')).replace('\n', ' ')

    async def visible_rows(self, n=60, side=None):
        """表示中の行をテキストで返す。各行: [種別] 左行番号|左テキスト || 右行番号|右テキスト"""
        return await self.page.evaluate("""(n) => {
          const L = [...document.querySelectorAll('#paneL .row')].slice(0, n);
          const R = [...document.querySelectorAll('#paneR .row')].slice(0, n);
          const uni = document.querySelector('#diffwrap').classList.contains('unified');
          return L.map((r, i) => {
            const t = (r.className.match(/t-(\\w)/) || [, 'fold'])[1];
            const l = r.querySelector('.ln')?.textContent + '|' + (r.querySelector('.tx')?.textContent || '');
            if (uni) return `[${t}] ${l}`;
            const rr = R[i]; const rt = rr ? rr.querySelector('.ln')?.textContent + '|' + (rr.querySelector('.tx')?.textContent || '') : '';
            const cds = [...r.querySelectorAll('.cd'), ...(rr ? rr.querySelectorAll('.cd') : [])].map(x => x.textContent);
            return `[${t}] ${l} || ${rt}` + (cds.length ? `   (文字差分: ${cds.join(' / ')})` : '');
          }).join('\\n');
        }""", n)

    async def shot(self, name, full=False):
        p = os.path.join(self.out_dir, f'{name}.png'); await self.page.screenshot(path=p, full_page=full); return p

    async def open_slots(self, sel):
        """ファイル欄（両方読み込むと自動でたたまれる）の中のボタンを押す前に、ファイル欄を開く"""
        if '.slot' in sel: await self.page.evaluate("App.showSlots(true)")

    async def click(self, sel, **kw):
        await self.open_slots(sel)
        await self.page.click(sel, **kw); await self.settle(cap=250, quiet=80)

    async def key(self, k):
        await self.page.keyboard.press(k); await self.settle(cap=200, quiet=80)

    async def js(self, expr):
        return await self.page.evaluate(expr)

    # 重ね合わせで今のページに付いた枠を、ページの幅・高さに対する % で返す（[x, y, w, h] の並び）
    OV_FRAMES = """(() => { const c = OV.st.cur, r = c && c.res; if (!r) return null;
      return (c.regions || []).map(z => [+(z.x/r.W*100).toFixed(1), +(z.y/r.H*100).toFixed(1), +(z.w/r.W*100).toFixed(1), +(z.h/r.H*100).toFixed(1)]); })()"""

    async def ov_frames(self):
        return await self.page.evaluate(self.OV_FRAMES)

    @staticmethod
    def covered(frames, x, y, m=1.5):
        """(x, y)（%）がどれかの枠の中にあるか。枠は近い変更をまとめるので、数ではなく位置で確かめる"""
        return any(zx - m <= x <= zx + zw + m and zy - m <= y <= zy + zh + m for zx, zy, zw, zh in (frames or []))

    async def ov_stats(self):
        return (await self.page.inner_text('#ovStats')).replace('\n', ' ')

    def samples(self, rel):
        return SAMPLES + rel

    async def toast(self):
        return await self.page.inner_text('#toast')

    async def load_folders(self, left_dir, right_dir):
        await self.tab('folder')
        await self.page.set_input_files('.fd-slot[data-side="0"] input', left_dir)
        await self.page.set_input_files('.fd-slot[data-side="1"] input', right_dir)
        await self.page.wait_for_timeout(1500)
        return (await self.page.inner_text('#fdStatus')).replace('\n', ' ')

    async def download(self, sel):
        """クリックでダウンロードされるファイルを out_dir に保存してパスを返す"""
        await self.open_slots(sel)
        async with self.page.expect_download() as d:
            await self.page.click(sel)
            # レポートの出力設定のダイアログが開いたら、そのまま出力する
            await self.page.wait_for_timeout(150)
            if await self.page.is_visible('#modal.on .rep-opts'):
                await self.page.click('#modal.on .foot button.primary')
        dl = await d.value; p = os.path.join(self.out_dir, dl.suggested_filename); await dl.save_as(p); return p
