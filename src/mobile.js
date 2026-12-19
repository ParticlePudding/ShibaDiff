/* スマートフォン用の画面。
   PC 用のツールバーは横に長く、狭い画面では横スクロールの奥に操作が隠れて分かりにくかった（ユーザー要望 2026-12-15：
   「UI を横スクロールするのは分かりづらい。メニューボタンでモーダルを出して選ぶ方式に。PC の設計は一度忘れてスマホ用に最適化」）。
   ・上：ロゴと左右のファイル名（押すとファイルの操作）
   ・下：タブ（テキスト／ページ／重ね合わせ）とメニュー
   ・右下：今のタブでよく使う操作だけ（前・次の変更、ページ送り、表示方法など）を浮かせて出す
   ・それ以外の操作はすべて「メニュー」の下から出る画面（シート）に、名前付きで縦に並べる
   PC 用の操作（ボタン・入力欄）はそのまま残し、シートのボタンはそれを押す。入力欄やパネルの中身は、シートを開いている間だけ
   シートへ移して使い、閉じたら元の場所に戻す（処理はすべて PC 用と同じものが動く） */
const Mobile = (() => {
  /* スマホ用の画面にする条件：指で操作する画面（主な入力が指で、マウスのように上に乗せられないもの。スマホとタブレット）は
     大きさによらずすべて、それと幅 600px 以下の画面。
     タブレットも、以前は PC 用の画面にしていたが、縦持ちの重ね合わせで左右のパネルに場所を取られて図が小さくなるなど、
     指では使いにくかった。利用者の判断（2026-12-17「スマホと同じ UI じゃダメ？」）で、タブレットもこの画面にした。
     タッチパネル付きのノート PC（主な入力はマウス・タッチパッド）と、PC のブラウザの窓を狭くしただけ（601px 以上）は、PC 用の画面のまま */
  const mq = matchMedia('(max-width: 600px), (pointer: coarse) and (hover: none)');
  const root = document.documentElement;
  const sheet = $('#mSheet'), body = $('.m-body', sheet), titleEl = $('#mSheetT'), fab = $('#mFab');
  let borrowed = [], syncers = [], lastFocus = null, kind = null;
  const on = () => mq.matches;
  const side = i => (i ? '右' : '左');

  /* ---- シート ---- */
  function open(title, build, k) {
    close(true);
    lastFocus = document.activeElement;
    titleEl.textContent = title; kind = k || title;
    syncers = []; body.replaceChildren();
    build(body);
    sheet.hidden = false; body.scrollTop = 0;
    requestAnimationFrame(() => { sheet.classList.add('on'); $('.m-close', sheet).focus({ preventScroll: true }); });
    document.addEventListener('keydown', onKey, true);
  }
  function close(quiet) {
    if (sheet.hidden) return;
    // 借りていた要素を元の場所へ戻してから、シートの中身を捨てる
    for (const [el, ph] of borrowed.reverse()) ph.replaceWith(el);
    borrowed = []; syncers = [];
    sheet.hidden = true; sheet.classList.remove('on'); kind = null; body.replaceChildren();
    document.removeEventListener('keydown', onKey, true);
    if (!quiet && lastFocus && document.contains(lastFocus) && lastFocus.offsetParent) lastFocus.focus({ preventScroll: true });
    refresh();
  }
  function onKey(e) {
    if (e.key === 'Escape' && !$('#modal.on')) { e.preventDefault(); e.stopPropagation(); close(); }
  }
  $('.m-close', sheet).onclick = () => close();
  $('.m-back', sheet).onclick = () => close();
  const isOpen = () => !sheet.hidden;
  /* つまみ・見出しを下へ引くと閉じる（80px 以上、または素早く引いたとき）。それより短ければ元に戻す */
  {
    const panel = $('.m-panel', sheet); let y0 = 0, t0 = 0, dy = 0, pid = null;
    const down = e => {
      if (e.target.closest('button')) return;
      pid = e.pointerId; y0 = e.clientY; t0 = performance.now(); dy = 0;
      panel.classList.add('drag'); try { e.currentTarget.setPointerCapture(pid); } catch (_) { /* 指が離れた後など */ }
    };
    const move = e => {
      if (e.pointerId !== pid) return;
      dy = Math.max(0, e.clientY - y0); panel.style.setProperty('--dy', dy + 'px');
    };
    const up = e => {
      if (e.pointerId !== pid) return;
      pid = null; panel.classList.remove('drag'); panel.style.removeProperty('--dy');
      if (dy > 80 || (dy > 30 && dy / (performance.now() - t0) > 0.5)) close();
    };
    for (const h of [$('.m-grab', sheet), $('.m-head', sheet)]) {
      h.addEventListener('pointerdown', down); h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    }
  }

  /* ---- シートの部品 ---- */
  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  const sec = (p, t) => p.appendChild(el('h4', 'm-sec', t));
  const row = (p, cls = 'm-row') => p.appendChild(el('div', cls));
  const grid = p => row(p, 'm-grid');
  const pick = s => (typeof s === 'string' ? $(s) : s);
  /* PC 用のボタンを押すボタン。opt.stay：押してもシートを閉じない（取り消し・オンオフなど、続けて操作するもの） */
  function act(p, src, label, opt = {}) {
    src = pick(src); if (!src) return null;
    const b = el('button', 'm-act'); b.type = 'button';
    const ic = opt.icon !== false && $('svg.ic', src); if (ic) b.appendChild(ic.cloneNode(true));
    const t = b.appendChild(el('span'));
    const sync = () => {
      t.textContent = typeof label === 'function' ? label(src) : label;
      b.disabled = src.disabled; b.hidden = src.hidden;
      const pr = opt.plain ? null : src.getAttribute('aria-pressed'), onv = !opt.plain && (src.classList.contains('on') || pr === 'true');
      b.classList.toggle('on', onv); if (pr !== null) b.setAttribute('aria-pressed', onv);
    };
    sync(); syncers.push(sync);
    b.onclick = () => {
      if (opt.stay) { src.click(); requestAnimationFrame(() => syncers.forEach(f => f())); }
      else { close(true); src.click(); }
    };
    p.appendChild(b); return b;
  }
  // 自前の動きのボタン
  function btn(p, icon, label, fn) {
    const b = el('button', 'm-act'); b.type = 'button'; b.innerHTML = icon; b.appendChild(el('span', '', label)); b.onclick = fn; p.appendChild(b); return b;
  }
  // PC 用の入力欄・パネルの中身を、シートを開いている間だけ借りる
  function borrow(p, src) {
    src = pick(src); if (!src) return null;
    const ph = document.createComment('m'); src.before(ph); p.appendChild(src); borrowed.push([src, ph]); return src;
  }
  const labelOf = sel => { const x = $(sel); return x && x.closest('label'); };

  /* ---- ファイル ---- */
  const slot = i => $(`.slot[data-side="${i}"]`);
  const pickFile = i => $('input[type=file]', slot(i)).click();
  function fileSheet() {
    open('ファイル', p => {
      const cards = p.appendChild(el('div', 'm-fcards'));
      for (const i of [0, 1]) {
        const s = S[i];
        const c = cards.appendChild(el('div', 'm-fcard' + (s ? '' : ' empty')));
        c.dataset.side = i;
        const h = c.appendChild(el('div', 'm-fhead'));
        h.appendChild(el('span', 'badge', side(i)));
        const nm = h.appendChild(el('div', 'm-fname'));
        // 拡張子の途中（「.pd」と「f」）で改行しないように、拡張子はひとかたまりにする
        const nb = nm.appendChild(el('b', '', s ? s.name.replace(/(\.[^.]{1,6})$/, '') : 'まだ選んでいません'));
        if (s && /\.[^.]{1,6}$/.test(s.name)) nb.appendChild(el('span', 'm-ext', s.name.match(/\.[^.]{1,6}$/)[0]));
        const meta = $('.slot-info .meta', slot(i)); if (s && meta && meta.textContent) nm.appendChild(el('div', 'muted', meta.textContent));
        if (s) {
          const r = c.appendChild(el('div', 'm-fbtns'));
          btn(r, '<i data-i="folder-open"></i>', '選び直す', () => { close(true); pickFile(i); });
          const x = act(r, $('button[data-act="close"]', slot(i)), '閉じる', { icon: false });
          if (x) x.insertAdjacentHTML('afterbegin', '<i data-i="x"></i>');
          const enc = $('select[data-act="enc"]', slot(i));
          if (enc && !enc.closest('[hidden]')) { const l = c.appendChild(el('label', 'm-field')); l.appendChild(el('span', '', '文字コード')); borrow(l, enc); }
        } else {
          const r = c.appendChild(el('div', 'm-fbtns one'));
          btn(r, '<i data-i="upload"></i>', 'ファイルを選ぶ', () => { close(true); pickFile(i); }).classList.add('pri');
        }
      }
      const r = p.appendChild(el('div', 'm-fall'));
      btn(r, '<i data-i="files"></i>', '2つまとめて選ぶ', () => { close(true); pickFile(0); });
      act(r, '#btnSwap', '左右を入れ替え');
      act(r, '#btnClear', 'すべて閉じる');
    }, 'file');
  }
  $$('#mTop .m-file').forEach(b => b.onclick = () => {
    const i = +b.dataset.side;
    if (!S[0] && !S[1]) pickFile(i); else fileSheet();
  });

  /* ---- メニュー（今のタブの操作をすべて） ----
     並びはよく使うものから。名前はスマホ用に短くし、言葉は「変更」にそろえる（外部の添削 2026-12-16 を取り入れた） */
  function menuText(p) {
    const st = $('#textStatus');
    // 状態表示は項目ごとの span に分かれているので、区切りを入れて1つの文にする
    const parts = st ? [...st.children].map(x => x.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
    if (parts.length) p.appendChild(el('div', 'm-status', parts.join(' ／ ')));
    sec(p, '検索');
    borrow(row(p, 'm-search'), $('#searchBox').parentElement);
    sec(p, '表示');
    const v = grid(p);
    // 一列表示と左右表示の切り替え。PC のボタンの文字は「押すとどうなるか」（左右表示／一列表示）なので、それを言い換える
    act(v, '#tLayout', s => (/左右/.test(($('.lbl', s) || s).textContent) ? '左右に並べる' : '1列にまとめる'), { plain: true });
    act(v, '#tNotes', '変更一覧');
    borrow(row(p, 'm-check'), labelOf('#oFold'));
    sec(p, '比較条件');
    borrow(p, '#oPop .pop-body');
    sec(p, '変更の移動');
    const r = grid(p);
    act(r, '#tFirst', '最初の変更'); act(r, '#tLast', '最後の変更');
    sec(p, '保存');
    const o = grid(p);
    act(o, '#tReport', 'レポートを保存'); act(o, '#tPatch', 'パッチを保存');
  }
  function menuPage(p) {
    // スマホでは見る・確かめるのが中心なので、表示を先に、書き込みの道具をその下に置く
    sec(p, '表示');
    const v = grid(p);
    act(v, '#pvChanges', '変更の枠を表示'); act(v, '#pvMapBtn', 'ページ一覧');
    const w = row(p, 'm-field'); w.appendChild(el('span', '', '左右の表示')); borrow(w, '#pvShow');
    borrow(row(p, 'm-check'), labelOf('#pvSync'));
    const z = row(p, 'm-field'); z.appendChild(el('span', '', '倍率')); borrow(z, '#zOut'); borrow(z, '#zSel'); borrow(z, '#zIn');
    sec(p, '書き込みの道具');
    const g = grid(p);
    $$('#toolGrp button[data-tool]').forEach(b => act(g, b, b.textContent.trim()));
    const c = row(p, 'm-field'); c.appendChild(el('span', '', '色・太さ')); borrow(c, '#swatches'); borrow(c, '#annWidth');
    const u = grid(p);
    act(u, '#annUndo', '元に戻す', { stay: true }); act(u, '#annRedo', 'やり直す', { stay: true });
    sec(p, '保存・印刷');
    const o = grid(p);
    act(o, '#annExport', '注釈を保存'); act(o, '#annImport', '注釈を読込');
    act(o, '#pvPrint', '印刷 / PDF'); act(o, '#pvReport', 'レポートを保存');
    sec(p, 'ページの回転・注釈の消去');
    const r = grid(p);
    // 2列の並びで、左の列に「左」、右の列に「右」がそろうように、回転・消去を1行ずつ並べる（利用者の指摘 2026-12-19）
    for (const i of [0, 1]) act(r, `.pv-col[data-side="${i}"] .pvRot`, `${side(i)}を90°回転`);
    for (const i of [0, 1]) act(r, `.pv-col[data-side="${i}"] .pvClearAnn`, `${side(i)}の注釈を消去`);
  }
  function modes(p) {
    const g = grid(p);
    $$('#ovModes button').forEach(b => act(g, b, b.textContent.trim()));
  }
  function menuOverlay(p) {
    // 見方は右下のボタンからも選べるので、メニューではページ・表示を先に置く
    sec(p, 'ページ');
    const v = grid(p);
    act(v, '#ovViewSw button[data-v="single"]', '1ページずつ'); act(v, '#ovViewSw button[data-v="scroll"]', '全ページ表示');
    for (const [k, nm] of [['L', '左'], ['R', '右']]) {
      const r = row(p, 'm-field'); r.appendChild(el('span', '', `${nm}のページ`));
      borrow(r, `#ov${k}Prev`); borrow(r, `#ov${k}Page`); borrow(r, `#ov${k}Next`);
    }
    borrow(row(p, 'm-check'), labelOf('#ovLink'));
    act(row(p), '#ovPairBtn', 'ページを手で合わせる');
    sec(p, '表示');
    const d = grid(p);
    btn(d, '<i data-i="list-checks"></i>', '変更一覧と結果', () => results());
    act(d, '#ovMapBtn', 'ページ一覧');
    const z = row(p, 'm-field'); z.appendChild(el('span', '', '倍率')); borrow(z, '#ovZOut'); borrow(z, '#ovZoom'); borrow(z, '#ovZIn');
    sec(p, '表示の設定');
    borrow(p, '#ovSetPanel .dk-body').classList.add('m-panel-body');
    sec(p, '表示方法');
    modes(p);
    sec(p, '保存');
    act(grid(p), '#ovReport', 'レポートを保存');
  }
  function results() {
    open('変更一覧と結果', p => { borrow(p, '#ovResPanel .dk-body').classList.add('m-panel-body'); }, 'results');
  }
  function menu() {
    const t = App.mode === 'folder' ? 'folder' : App.tab;
    open('メニュー', p => {
      if (t === 'text') menuText(p);
      else if (t === 'page') menuPage(p);
      else if (t === 'overlay') menuOverlay(p);
      sec(p, 'そのほか');
      const g = grid(p);
      btn(g, '<i data-i="files"></i>', 'ファイル', () => fileSheet());
      if (!TOUCH) act(g, App.mode === 'folder' ? '#modeSw button[data-mode="file"]' : '#modeSw button[data-mode="folder"]', App.mode === 'folder' ? 'ファイル比較' : 'フォルダ比較');
      act(g, '#btnSettings', '設定'); act(g, '#btnHelp', 'ヘルプ');
      if (document.fullscreenEnabled) act(g, '#btnFull', '全画面');
    }, 'menu');
  }

  /* ---- 下のタブとメニュー ---- */
  $$('#mNav button').forEach(b => b.onclick = () => {
    if (b.dataset.tab === 'menu') return isOpen() && kind === 'menu' ? close() : menu();
    close(true);
    if (App.mode === 'folder') App.setMode('file');
    App.setTab(b.dataset.tab);
  });

  /* ---- 右下の、よく使う操作 ---- */
  // 押すと PC 用のボタンを押す小さなボタン
  function fb(src, icon, label, cls = '') {
    src = pick(src);
    const b = el('button', 'm-fb ' + cls); b.type = 'button'; b.innerHTML = icon;
    if (label) b.appendChild(el('span', '', label));
    b.setAttribute('aria-label', label || (src && src.title) || '');
    if (src) { b.disabled = src.disabled; b.onclick = () => { src.click(); requestAnimationFrame(refresh); }; }
    fab.appendChild(b); return b;
  }
  // ページ表示で片側だけ出しているときは、その側のページを送る
  const pageSide = () => { const v = $('#pvShow').value; return v === '1' && S[1] ? 1 : v === '0' && S[0] ? 0 : (S[0] ? 0 : 1); };
  function pageLabel() {
    const c = $(`.pv-col[data-side="${pageSide()}"]`);
    return `ページ ${$('.pvPage', c).value} ${$('.pvTotal', c).textContent.trim()}`;
  }
  function ovLabel() {
    const l = $('#ovLPage'), r = $('#ovRPage');
    // 項目の文字は「2 / 19」の形なので、今のページの番号（最初の数）だけを取る（「—」は組になるページがない）
    const n = x => { const o = x && x.selectedOptions[0], m = o && o.textContent.match(/\d+/); return m ? m[0] : '—'; };
    return `ページ 左${n(l)}・右${n(r)}`;
  }
  /* 今いる変更の番号と数（例「変更 3 / 12」）。まだ選んでいなければ「変更 – / 12」、変更がなければ「変更なし」。
     「— / 1」だけでは、ページなのか変更なのか分からなかった（デザインレビュー 2026-12-19） */
  function cntLabel() {
    let cur = -1, n = 0, ready = true;
    if (App.tab === 'text') { const st = TV.st; n = st.blocks ? st.blocks.length : 0; cur = st.cur; }
    else { const v = OV.st.cur; ready = !!(v && v.regions); n = ready ? v.regions.length : 0; cur = v ? v.regIdx : -1; }
    if (!ready) return '変更 調べ中';
    if (!n) return '変更なし';
    return `変更 ${cur >= 0 ? cur + 1 : '–'} / ${n}`;
  }
  function buildFab() {
    fab.replaceChildren();
    const t = App.mode === 'folder' ? 'folder' : App.tab;
    if (t === 'text') {
      if (!S[0] || !S[1]) return;
      // 前・次と、今いる変更の番号（1 / 12）
      fb('#tPrev', '<i data-i="chevron-up"></i>', '').setAttribute('aria-label', '前の変更');
      fab.appendChild(el('span', 'm-fl m-cnt', cntLabel()));
      fb('#tNext', '<i data-i="chevron-down"></i>', '').setAttribute('aria-label', '次の変更');
    } else if (t === 'page') {
      if (!S[0] && !S[1]) return;
      const tool = $('#toolGrp button.on');
      if (tool && tool.dataset.tool !== 'select') {
        // 書き込みの道具を選んでいる間は、指でなぞると描くので、何を選んでいるかを出し、すぐ「選択」に戻せるようにする
        const b = fb($('#toolGrp button[data-tool="select"]'), '<i data-i="x"></i>', tool.textContent.trim(), 'm-tool');
        b.setAttribute('aria-label', `${tool.textContent.trim()}をやめて選択に戻す`);
      }
      const show = $('#pvShow').value;
      if (S[0] && S[1] && show !== 'both') {
        // 片側だけ出しているときは、左右をすぐ切り替えられるようにする
        const sb = el('button', 'm-fb m-side'); sb.type = 'button';
        sb.innerHTML = '<i data-i="arrow-left-right"></i>'; sb.appendChild(el('span', '', show === '1' ? '右' : '左'));
        sb.setAttribute('aria-label', `${show === '1' ? '右' : '左'}を表示中（押すと${show === '1' ? '左' : '右'}に切り替え）`);
        sb.onclick = () => { const x = $('#pvShow'); x.value = show === '1' ? '0' : '1'; x.dispatchEvent(new Event('change')); requestAnimationFrame(refresh); };
        fab.appendChild(sb);
      }
      const c = $(`.pv-col[data-side="${pageSide()}"]`);
      fb($('.pvPrev', c), '<i data-i="chevron-left"></i>', '').setAttribute('aria-label', '前のページ');
      fab.appendChild(el('span', 'm-fl m-pg', pageLabel()));
      fb($('.pvNext', c), '<i data-i="chevron-right"></i>', '').setAttribute('aria-label', '次のページ');
    } else if (t === 'overlay') {
      if (!S[0] || !S[1] || !OV.usable()) return;
      const m = $('#ovModes button.on'), mode = m ? m.dataset.mode : 'diff';
      const mb = el('button', 'm-fb m-mode'); mb.type = 'button';
      // 表示方法の名前は短くして出す（右下の操作が画面の幅に収まるように）
      const SHORT = { diff: '色分け', overlay: '透かし', swipe: 'スワイプ', blink: '点滅', side: '並べて' };
      if (m) { const ic = $('svg.ic', m); if (ic) mb.appendChild(ic.cloneNode(true)); mb.appendChild(el('span', '', SHORT[mode] || m.textContent.trim())); }
      // 押すと選べることが分かるように ▾ を付ける
      mb.insertAdjacentHTML('beforeend', '<i data-i="chevron-down"></i>');
      mb.setAttribute('aria-label', `表示方法：${m ? m.textContent.trim() : ''}（押して選ぶ）`);
      mb.onclick = () => open('表示方法', modes, 'modes');
      fab.appendChild(mb);
      if (mode === 'diff' || mode === 'side') {
        fb('#ovRegPrev', '<i data-i="chevron-left"></i>', '').setAttribute('aria-label', '前の変更');
        fab.appendChild(el('span', 'm-fl m-cnt', cntLabel()));
        fb('#ovRegNext', '<i data-i="chevron-right"></i>', '').setAttribute('aria-label', '次の変更');
      } else {
        fb('#ovLPrev', '<i data-i="chevron-left"></i>', '').setAttribute('aria-label', '前のページ');
        fab.appendChild(el('span', 'm-fl m-pg', ovLabel()));
        fb('#ovLNext', '<i data-i="chevron-right"></i>', '').setAttribute('aria-label', '次のページ');
      }
      const rb = el('button', 'm-fb'); rb.type = 'button'; rb.innerHTML = '<i data-i="list-checks"></i>'; rb.appendChild(el('span', '', '一覧'));
      rb.setAttribute('aria-label', '変更一覧と結果');
      rb.onclick = results; fab.appendChild(rb);
    }
  }
  // ページ番号だけは、スクロールで変わるたびに書き換える（ボタンは作り直さない）
  let pgRaf = 0;
  function updateLabels() {
    pgRaf = 0;
    const pg = $('.m-pg', fab); if (pg) pg.textContent = App.tab === 'page' ? pageLabel() : ovLabel();
    const cn = $('.m-cnt', fab); if (cn) cn.textContent = cntLabel();
  }
  document.addEventListener('scroll', () => { if (on() && !pgRaf) pgRaf = requestAnimationFrame(updateLabels); }, true);
  // 変更を画面で直接タップして選んだとき・比べ終わったときも番号を合わせる
  document.addEventListener('click', () => { if (on() && !pgRaf) pgRaf = requestAnimationFrame(updateLabels); }, true);
  document.addEventListener('change', e => { if (on() && e.target.matches && e.target.matches('#ovLPage,#ovRPage,.pvPage')) updateLabels(); }, true);

  /* ---- 全体の更新 ---- */
  let rq = 0;
  function refresh() {
    rq = 0;
    root.classList.toggle('m-both', !!(S[0] && S[1]));
    if (!on()) return;
    $$('#mTop .m-file').forEach(b => {
      const i = +b.dataset.side, s = S[i];
      const nmEl = $('.nm', b); nmEl.textContent = s ? s.name : 'タップして選ぶ';
      // 入らないときは、末尾を切るのではなく、左右で違う部分（改訂前・改訂後など）が残るように縮める（PC のヘッダーと同じ）
      if (s && nmEl.scrollWidth > nmEl.clientWidth + 1) nmEl.textContent = App.fitName(s.name, S[1 - i] && S[1 - i].name, nmEl, nmEl.clientWidth - 2);
      b.classList.toggle('empty', !s);
      b.setAttribute('aria-label', `${side(i)}のファイル：${s ? s.name : '未選択'}`);
    });
    const t = App.mode === 'folder' ? 'folder' : App.tab;
    $$('#mNav button[data-tab]').forEach(b => {
      if (b.dataset.tab === 'menu') return;
      const src = $(`#tabs button[data-tab="${b.dataset.tab}"]`);
      const cur = b.dataset.tab === t;
      b.classList.toggle('on', cur); b.setAttribute('aria-current', cur ? 'page' : 'false');
      b.disabled = !!(src && src.disabled);
    });
    if (!isOpen()) buildFab();
  }
  const later = () => { if (!rq) rq = requestAnimationFrame(refresh); };
  // タブ・表示方法・道具・ファイルが変わったら作り直す（PC 用の画面の変化を見て追う）
  const mo = new MutationObserver(later);
  $$('.tab').forEach(s => mo.observe(s, { attributes: true, attributeFilter: ['class'] }));
  mo.observe($('#ovModes'), { attributes: true, subtree: true, attributeFilter: ['class'] });
  mo.observe($('#toolGrp'), { attributes: true, subtree: true, attributeFilter: ['class'] });
  mo.observe($('#slots'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  mo.observe($('#tabs'), { attributes: true, subtree: true, attributeFilter: ['disabled', 'class'] });
  mo.observe(document.body, { attributes: true, attributeFilter: ['data-mode'] });
  for (const id of ['#tPrev', '#tNext', '#ovRegPrev', '#ovRegNext']) mo.observe($(id), { attributes: true, attributeFilter: ['disabled'] });
  // 比較の結果（状態表示・結果パネル）が変わったら番号だけ書き換える
  const mo2 = new MutationObserver(() => { if (on() && !pgRaf) pgRaf = requestAnimationFrame(updateLabels); });
  for (const id of ['#textStatus', '#ovResPanel']) { const x = $(id); if (x) mo2.observe(x, { childList: true, subtree: true, characterData: true }); }

  const sb = $('#searchBox');
  /* ダブルタップでの画面全体の拡大を止める（利用者の報告 2026-12-19：iPad で、操作の帯ごとページが拡大された）。
     CSS の touch-action だけでは、iPad の Safari は表示領域などでの拡大を止めないことがあるので、
     ボタン・入力欄以外で 350ms 以内に続いた2回目のタップは、既定の動き（拡大）を打ち消す。
     ボタンは CSS（manipulation）で拡大しないので、続けて押しても2回目が消えることはない。
     ページ表示・重ね合わせの拡大・縮小は、2本指でつまむ操作（ブラウザの拡大ではなく、このツールが描き直す）で行う */
  {
    let lastTap = 0;
    document.addEventListener('touchend', e => {
      if (!TOUCH || e.touches.length || e.changedTouches.length !== 1) { lastTap = 0; return; }
      const now = e.timeStamp, dbl = now - lastTap < 350; lastTap = dbl ? 0 : now;
      if (dbl && !e.target.closest('button, a, input, select, textarea, label, summary, [contenteditable]')) e.preventDefault();
    }, { passive: false });
  }
  function apply() {
    root.classList.toggle('m', on());
    // スマホにはキーボードの近道がないので、検索欄の案内も言い換える
    sb.placeholder = on() ? '文字を検索' : '検索 (Ctrl+F)';
    if (!on()) close(true);
    refresh();
  }
  mq.addEventListener('change', apply);
  apply();
  return { open, close, menu, fileSheet, results, refresh, isOpen, on };
})();
