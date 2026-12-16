/* ページマップ：ページ・注釈タブと重ね合わせタブの左に、ページの縮小画像を縦に並べ、
   どのページのどこに変更があるかを一目で分かるようにする（Word の左のサムネイル表示にあたるもの）。

   - 1つのます（セル）は「ページの組」1つ。片側だけのページは「＋ 追加」「− 削除」と示す
   - 縮小画像の上に、変更箇所の枠を同じ位置・同じ大きさの割合で重ねる。件数も出す
   - コメント（確認済・要確認・未確認）が付いていればその色の点を出す
   - クリック（Enter・Space）でそのページへ移る。表示中のページは枠で示す
   - 縮小画像と変更箇所は、見えているますの分だけ、1つずつ順に用意する（500ページでも待たせない）
   テキスト比較の左の位置マップと役割は同じで、こちらはページ単位。 */
const PageMap = (() => {
  const TH_W = 84;                 // 縮小画像の幅（px）
  const NCOL = { ok: '#2f9e44', ask: '#d9480f', '': '#f08c00' };   // コメントの状態の色（確認済・要確認・未確認）

  /* host：マップを作る要素。hooks：
       pairs()        ページの組の配列 [{l, r}]（-1 は反対側にページがないことを表す）
       current()      いま表示しているますの番号（なければ -1）
       pick(pair, k)  ますが選ばれたときの処理
       regions()      true なら変更箇所も調べる（false なら縮小画像だけ）
       hide()         閉じるボタンが押されたときの処理 */
  function create(host, hooks) {
    host.innerHTML = '<div class="pm-head"><span>ページ</span>'
      + '<button class="pm-hide" title="ページの一覧を閉じる" aria-label="ページの一覧を閉じる"><i data-i="x"></i></button></div>'
      + '<div class="pm-list" role="listbox" aria-label="ページの一覧（変更箇所の位置）"></div>'
      + '<button class="pm-all" type="button">残りも調べる</button>';
    const list = $('.pm-list', host);
    $('.pm-hide', host).onclick = () => hooks.hide();
    const allBtn = $('.pm-all', host);
    allBtn.onclick = async () => {
      allBtn.disabled = true;
      await checkAll((i, n) => { allBtn.textContent = `調べています… ${i} / ${n}`; });
      allBtn.textContent = '残りも調べる'; allBtn.disabled = false; syncAll();
    };
    function syncAll() {
      const n = pending();
      allBtn.hidden = !n;
      allBtn.title = `まだ調べていないページが ${n} 件あります（「?」の付いたページです）`;
      allBtn.setAttribute('aria-label', allBtn.title);
    }

    let gen = 0, cells = [], io = null, queue = [], working = false, cur = -1;

    const pageLabel = p => (p.l >= 0 ? p.l + 1 : '−') + ' / ' + (p.r >= 0 ? p.r + 1 : '−');
    const pageTitle = p => (p.l < 0 ? `右の ${p.r + 1} ページ（右で追加）`
      : p.r < 0 ? `左の ${p.l + 1} ページ（右で削除）`
        : `左 ${p.l + 1} ページ ／ 右 ${p.r + 1} ページ`);

    function clear() {
      gen++; queue = []; cells = [];
      if (io) { io.disconnect(); io = null; }
      list.innerHTML = '';
    }

    function build() {
      clear();
      const pairs = hooks.pairs() || [];
      if (!pairs.length) { list.innerHTML = '<div class="pm-empty muted">ページがありません</div>'; return; }
      const frag = document.createDocumentFragment();
      pairs.forEach((p, k) => {
        const el = document.createElement('div');
        el.className = 'pm-cell' + (p.l < 0 ? ' pm-add' : p.r < 0 ? ' pm-del' : '');
        el.dataset.k = String(k);
        el.setAttribute('role', 'option');
        el.setAttribute('aria-selected', 'false');
        el.tabIndex = -1;
        el.innerHTML = '<div class="pm-th"><canvas></canvas><div class="pm-ov"></div><div class="pm-wait"></div></div>'
          + `<div class="pm-cap"><span class="pm-n">${pageLabel(p)}</span><span class="pm-badge"></span>`
          + '<span class="pm-q" title="このページの変更箇所は、まだ調べていません（画面に入ると調べます）">?</span></div>';
        el.title = pageTitle(p);
        el.setAttribute('aria-label', pageTitle(p) + '　変更箇所は、まだ調べていません');
        el.onclick = () => { setCurrent(k); hooks.pick(p, k); };
        el.onkeydown = e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCurrent(k); hooks.pick(p, k); return; }
          const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          const next = cells[k + d]; if (next) { next.el.focus(); next.el.scrollIntoView({ block: 'nearest' }); }
        };
        frag.appendChild(el);
        cells.push({ el, p, k, want: false, thumb: false, marks: false });
      });
      list.appendChild(frag);
      // 見えているますだけを用意する（上下 300px まで先に）
      io = new IntersectionObserver(es => {
        for (const e of es) {
          const c = cells[+e.target.dataset.k]; if (!c) continue;
          c.want = e.isIntersecting;
          if (e.isIntersecting) push(c);
        }
      }, { root: list, rootMargin: '300px 0px' });
      cells.forEach(c => io.observe(c.el));
      setCurrent(hooks.current());
      syncAll();
    }

    function push(c) {
      if (c.thumb && c.marks) return;
      if (queue.includes(c)) return;
      queue.push(c);
      run();
    }

    async function run() {
      if (working) return;
      working = true;
      const my = gen;
      try {
        while (queue.length && my === gen) {
          // 見えているますを先に。見えなくなったものは後回し（そのまま捨てずに残す）
          let i = queue.findIndex(c => c.want);
          if (i < 0) i = 0;
          const c = queue.splice(i, 1)[0];
          if (!c.want && (queue.length > 24 || !c.thumb && cells.length > 400)) continue;   // 画面外が溜まりすぎたら捨てる
          if (!c.thumb) { await thumb(c, my); if (my !== gen) return; }
          if (!c.marks && hooks.regions() && c.p.l >= 0 && c.p.r >= 0) { await marks(c, my); if (my !== gen) return; }
          else if (!c.marks) { c.marks = true; const q = $('.pm-q', c.el); if (q) q.remove(); }
          syncAll();
          await new Promise(r => setTimeout(r, 0));
        }
      } catch (e) { console.warn('PageMap', e); } finally { working = false; }
      if (queue.length && my === gen) run();
    }

    // 縮小画像（左のページを優先。片側だけのページはある方を描く）
    async function thumb(c, my) {
      c.thumb = true;
      const side = c.p.l >= 0 ? 0 : 1, idx = side ? c.p.r : c.p.l;
      const cv = $('canvas', c.el);
      try {
        const pgs = S[side] ? await S[side].getPages() : null;
        if (my !== gen || !pgs || !pgs[idx]) return;
        const pg = pgs[idx];
        await pg.draw(cv, TH_W / pg.w);
        if (my !== gen) return;
        c.el.classList.add('pm-ready');
        c.pg = pg; c.side = side;
      } catch (e) { console.warn('PageMap thumb', e); c.el.classList.add('pm-ready'); }
    }

    // 変更箇所の枠と件数。重ね合わせ（画素の比較）の結果を使う
    async function marks(c, my) {
      c.marks = true;
      let info = null;
      try { info = await OV.regionsFor(c.p.l, c.p.r); } catch (e) { console.warn('PageMap marks', e); }
      if (my !== gen || !info || !c.pg) return;
      const ov = $('.pm-ov', c.el), badge = $('.pm-badge', c.el);
      const k = TH_W / c.pg.w, hh = c.pg.h * k;
      ov.innerHTML = info.regions.map(g => {
        const q = info.toPt(c.side, g);
        const x = Math.max(0, q.x * k), y = Math.max(0, q.y * k);
        return `<span style="left:${(x / TH_W * 100).toFixed(2)}%;top:${(y / hh * 100).toFixed(2)}%;`
          + `width:${Math.max(2, q.w * k) / TH_W * 100}%;height:${Math.max(2, q.h * k) / hh * 100}%"></span>`;
      }).join('');
      const n = info.regions.length;
      $('.pm-q', c.el) && $('.pm-q', c.el).remove();
      if (n) {
        badge.textContent = String(n); badge.classList.add('on');
        badge.setAttribute('role', 'img'); badge.setAttribute('aria-label', `変更箇所 ${n} 件`);
      }
      c.el.classList.add('pm-done');
      c.el.title = pageTitle(c.p) + '　' + (n ? `変更箇所 ${n} 件` : '変更なし');
      c.el.setAttribute('aria-label', c.el.title);
      // コメントが付いているものがあれば、状態の色の点を出す
      const sts = (info.ids || []).map(id => Notes.get(id)).filter(Boolean);
      if (sts.length) {
        const dot = document.createElement('span');
        dot.className = 'pm-dot';
        const worst = sts.some(v => v.st === 'ask') ? 'ask' : sts.every(v => v.st === 'ok') ? 'ok' : '';
        dot.style.background = NCOL[worst];
        dot.title = `コメント ${sts.length} 件`;
        $('.pm-cap', c.el).appendChild(dot);
      }
    }

    function setCurrent(k) {
      cur = k;
      cells.forEach(c => {
        const on = c.k === k;
        c.el.classList.toggle('on', on);
        c.el.setAttribute('aria-selected', String(on));
        c.el.tabIndex = on ? 0 : -1;
      });
      const c = cells[k];
      if (c) c.el.scrollIntoView({ block: 'nearest' });
    }

    /* コメントが変わったときは、点だけを付け直す（縮小画像と変更箇所はそのまま使う） */
    function refreshNotes() {
      for (const c of cells) {
        if (!c.marks) continue;
        const dot = $('.pm-dot', c.el); if (dot) dot.remove();
        c.marks = false; c.want && push(c);
      }
    }

    /* 見えているますだけを調べる作りのため、20ページを超える文書では一覧の上だけが埋まり、
       下のますが「変更なし」に見えていた（5回目のレビューで R05・R11 が報告）。
       まだ調べていないますには「?」を出して区別し、このボタンで最後まで調べられるようにする */
    async function checkAll(onProgress) {
      const my = gen;
      for (const c of cells) {
        if (my !== gen) return;
        if (!c.thumb) await thumb(c, my);
        if (!c.marks) {
          if (hooks.regions() && c.p.l >= 0 && c.p.r >= 0) await marks(c, my);
          else { c.marks = true; const q = $('.pm-q', c.el); if (q) q.remove(); }
        }
        if (onProgress) onProgress(c.k + 1, cells.length);
        syncAll();
        await new Promise(r => setTimeout(r, 0));
      }
    }
    const pending = () => cells.filter(c => !c.marks).length;
    return { build, clear, setCurrent, refreshNotes, checkAll, pending, get current() { return cur; }, get count() { return cells.length; } };
  }
  return { create, TH_W };
})();
