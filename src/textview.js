/* テキスト比較ビュー（WinMerge風） */
const TV = (() => {
  let ROWH = 20;
  function applyMetrics() { ROWH = { s: 18, m: 20, l: 24 }[Settings.get('fontSize')] || 20; document.documentElement.style.setProperty('--rowh', ROWH + 'px'); }
  applyMetrics();
  const wrapEl = $('#wrapView');
  const wrapOn = () => !!Settings.get('wrap');
  const panes = [$('#paneL'), $('#paneR')];
  const st = {
    rows: [], blocks: [], view: [], rowToView: new Int32Array(0), cur: -1, hit: -1,
    expanded: new Set(), maxCols: 0, charW: 7.8, dirty: true, identicalBytes: false,
    ntOpen: new Set(),   // 変更点の一覧で「ほか N 行」を開いているまとまり
    skipCols: new Set(), // 比較しない列（0 から数えた列の番号）
    unified: false, uv: [], vToU: new Int32Array(0)
  };
  /* view index -> display row index (differs in unified/一列 mode) */
  const D = v => (st.unified ? st.vToU[v] : v);
  const DN = () => (st.unified ? st.uv.length : st.view.length);

  function opts() {
    return { ws: $('#oWs').value, ignoreCase: $('#oCase').checked, blank: $('#oBlank').checked, zen: $('#oZen').checked, pos: $('#oPos').checked, fold: $('#oFold').checked, hf: Settings.get('hfSkip') };
  }
  function saveOpts() { store.set('textopts', opts()); }
  function loadOpts() {
    const o = store.get('textopts', null); if (!o) return;
    $('#oWs').value = o.ws || 'none'; $('#oCase').checked = !!o.ignoreCase; $('#oBlank').checked = !!o.blank; $('#oZen').checked = !!o.zen; $('#oPos').checked = !!o.pos; $('#oFold').checked = !!o.fold;
  }
  const L = side => (S[side] ? S[side].lines : []);

  function measureChar() {
    const s = document.createElement('span');
    s.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${getComputedStyle(panes[0]).font}`;
    s.textContent = '0'.repeat(100); document.body.appendChild(s);
    st.charW = s.getBoundingClientRect().width / 100 || 7.8; s.remove();
  }
  function dispWidth(s) {
    let w = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 9) w += 4 - (w % 4); else if (c >= 0x1100 && !(c >= 0xFF61 && c <= 0xFF9F) && !(c >= 0xDC00 && c <= 0xDFFF)) w += 2; else w += 1;
    }
    return w;
  }

  function normalizer(o) {
    return s => {
      if (o.zen) s = foldWidth(s);
      if (o.ignoreCase) s = s.toLowerCase();
      if (o.ws === 'all') s = s.replace(/\s+/g, '');
      else if (o.ws === 'change') s = s.replace(/\s+/g, ' ').trim();
      return s;
    };
  }

  // 比較用の行（表示の行と1対1）
  /* 区切りの行の番号は、1ページ（1枚）増えただけで以降が全部ずれるので、比較のときは番号を落とす。
     PowerPoint のスライドの区切りも同じにする（4回目のレビューで R11 が、1枚足しただけで
     33箇所中18箇所が番号だけの差になったと報告） */
  const PAGE_SEP = /^===== (ページ|スライド) [0-9]+ =====$/;
  function keysOf(side, lines) {
    const s = S[side]; if (!s) return null;
    if (s.cmpKeys && s.cmpKeys.length === lines.length) return s.cmpKeys;
    if (s.kind === 'pdf' || s.kind === 'pptx') return s._sepKeys && s._sepKeys.src === lines ? s._sepKeys.keys : (s._sepKeys = { src: lines, keys: lines.map(l => PAGE_SEP.test(l) ? l.replace(/ [0-9]+ / , ' ') : l) }).keys;
    return null;
  }
  /* その行がヘッダー・フッターとして外されているか（表示の印と件数に使う）。
     「行のずれを合わせない」のときは compare() が行を外さないので、ここでも外していないものとして扱う
     （外したと画面やレポートに書いてしまうと、受け取った人が読み違える） */
  const hfVec = side => (opts().pos ? null : App.hfLines(side));
  const hfAt = (side, i) => { const v = hfVec(side); return !!(v && i >= 0 && v[i]); };
  function hfCount() {
    let n = 0;
    for (const side of [0, 1]) { const v = hfVec(side); if (v) for (let i = 0; i < v.length; i++) if (v[i]) n++; }
    return n;
  }
  /* 差分の行のうち、ヘッダー・フッターに当たる行の数（外していないときの案内に使う） */
  function hfDiffRows() {
    if (st.hfHint !== undefined) return st.hfHint;
    const va = App.hfWould(0), vb = App.hfWould(1);
    let n = 0, tot = 0;
    if (va || vb) for (const r of st.rows) {
      if (r.t !== 'c' && r.t !== 'd' && r.t !== 'i') continue;
      tot++;
      const a = r.a >= 0 && va && va[r.a], b = r.b >= 0 && vb && vb[r.b];
      if ((r.a < 0 || a) && (r.b < 0 || b) && (a || b)) n++;
    }
    return (st.hfHint = { n, tot });
  }
  /* 「行のずれを合わせない」：自動の行合わせをせず、左の n 行目と右の n 行目をそのまま横に並べる。
     行番号が1行もずれないので、行番号で突き合わせる台帳・固定長の記録を見るときに読みやすい。
     違う行・違う文字にはいつもどおり印が付くので、見落とし防止は損なわない（ユーザー提案 2026-11-28） */
  function byLineNumber(A, B, ia, ib) {
    const rows = [], n = Math.min(A.length, B.length), m = Math.max(A.length, B.length);
    for (let i = 0; i < n; i++) rows.push({ a: i, b: i, t: ia[i] === ib[i] ? 'e' : 'c', blk: -1 });
    for (let i = n; i < m; i++) rows.push(i < A.length ? { a: i, b: -1, t: 'd', blk: -1 } : { a: -1, b: i, t: 'i', blk: -1 });
    const blocks = [];
    for (let i = 0; i < rows.length;) {
      if (rows[i].t === 'e') { i++; continue; }
      const r0 = i; while (i < rows.length && rows[i].t !== 'e') { rows[i].blk = blocks.length; i++; }
      const a0 = rows[r0].a >= 0 ? rows[r0].a : A.length, b0 = rows[r0].b >= 0 ? rows[r0].b : B.length;
      let a1 = a0, b1 = b0;
      for (let k = r0; k < i; k++) { if (rows[k].a >= 0) a1 = rows[k].a + 1; if (rows[k].b >= 0) b1 = rows[k].b + 1; }
      blocks.push({ r0, r1: i, a0, a1, b0, b1 });
    }
    return { rows, blocks: Diff.splitBig(rows, blocks) };
  }
  function compare(keepPos = false) {
    st.dirty = false;
    const A = L(0), B = L(1), o = opts();
    const norm = normalizer(o), ids = new Map();
    const idOf = s => { s = norm(s); let v = ids.get(s); if (v === undefined) { v = ids.size; ids.set(s, v); } return v; };
    const ia = new Int32Array(A.length), ib = new Int32Array(B.length);
    // Excel は、数式を相対位置の形にした行（cmpKeys）で比べる：行を足した・消したために参照の番号がずれただけの数式は、違いにしない。
    // PDF の「===== ページ 3 =====」は、このツールが入れた区切りなので、ページが増減して番号がずれても違いにしない
    let KA = keysOf(0, A), KB = keysOf(1, B);
    // 比較しない列を選んでいるときは、比較用の行からその列を抜く（表示はそのまま）
    if (st.skipCols.size) { KA = dropCols(KA || A, 0); KB = dropCols(KB || B, 1); }
    for (let i = 0; i < A.length; i++) ia[i] = idOf(KA ? KA[i] : A[i]);
    for (let i = 0; i < B.length; i++) ib[i] = idOf(KB ? KB[i] : B[i]);
    st.keyed = [KA, KB];
    let rows, blocks;
    /* ヘッダー・フッターを比較から外す設定のときは、その行を対応付けの計算から外す（空行を無視と同じ仕組み）。
       「行のずれを合わせない」のときは、左右の n 行目をそのまま並べるのが目的なので、行を抜かない */
    const hfA = o.pos ? null : App.hfLines(0), hfB = o.pos ? null : App.hfLines(1);
    const isBlank = x => /^\s*$/.test(x);
    const skip = (hfA || hfB || o.blank)
      ? (side, i, x) => !!((o.blank && isBlank(x)) || (side ? hfB && hfB[i] : hfA && hfA[i]))
      : null;
    /* 外した行どうしの見比べ：空行は中身がないので常に「同じ」。
       ヘッダー・フッターは「数字を伏せた形」で比べ、版名の改称のように文字が変わったものだけ差分に出す */
    const hfSkel = x => x.replace(/[0-9０-９]+/g, '#').replace(/\s+/g, ' ').trim();
    const eqSkipped = (hfA || hfB) ? ((a, b) => {
      const ha = hfA && hfA[a], hb = hfB && hfB[b];
      // 片方だけがヘッダー（もう片方は「空行を無視」で外した空行）のときは、比べる中身がないので「同じ」扱い
      if (!ha || !hb) return true;
      return hfSkel(norm(A[a])) === hfSkel(norm(B[b]));   // 大小文字・全角半角の条件も効かせる
    }) : null;
    if (o.pos) ({ rows, blocks } = byLineNumber(A, B, ia, ib));
    else if (!skip) ({ rows, blocks } = Diff.buildRows(Diff.seq(ia, ib), A, B, { same: (i, j) => ia[i] === ib[j] }));
    else ({ rows, blocks } = diffSkipping(A, B, ia, ib, skip, eqSkipped));
    st.moves = findMoves(rows, blocks, ia, ib);
    st.rows = rows; st.blocks = blocks; st.hit = -1; st.shifted = undefined; st.hfHint = undefined; st.ntOpen.clear(); st.hdrCache = new Map();
    st.noteIds = S[0] && S[1] ? Notes.textIds(blocks, A, B) : []; noteClasses();
    if (!keepPos) st.expanded.clear();
    let mx = 0;
    for (const arr of [A, B]) for (const s of arr) if (s.length * 2 > mx) { const w = dispWidth(s); if (w > mx) mx = w; }
    st.maxCols = mx;
    buildView();
    const gutDigits = String(Math.max(A.length, B.length, 1)).length;
    $('#diffwrap').style.setProperty('--gut', Math.max(40, gutDigits * st.charW * 0.92 + 18) + 'px');
    sizeSpacers();
    if (keepPos) { st.cur = Math.min(st.cur, blocks.length - 1); if (st.cur < 0 && blocks.length) st.cur = 0; }
    else st.cur = blocks.length ? 0 : -1;
    if (wrapOn()) {
      const keepTop = wrapEl.scrollTop;
      render(); if (!keepPos) { wrapEl.scrollTop = 0; if (st.cur >= 0) scrollToBlock(st.cur); } else wrapEl.scrollTop = keepTop;
    } else {
      // 読み込んだ直後は、横には動かさない（最初の変更が長い行の右の方にあると、ほかの行が画面の外になり、空白ばかりに見える）
      if (!keepPos) { panes[0].scrollTop = 0; panes[0].scrollLeft = 0; if (st.cur >= 0) scrollToBlock(st.cur, false); }
      render();
    }
    status();
    $('#textHint').style.display = (S[0] || S[1]) ? 'none' : '';
    $('#diffwrap').classList.toggle('single', !!S[0] !== !!S[1]); // 片側だけ：差分の色を付けない（全部が削除・追加に見えないように）
    renderNotes();
  }

  /* 空行を取り除いてから比較し、空行は「無視した差」として戻す */
  /* 指定した行を「行の対応付けから外して」比べる。
     空行を無視するときと、ヘッダー・フッターを比較から外すときに使う（同じ仕組み）。
     外した行は、前後の対応が決まったあとに元の位置へ戻し、左右そろえば 'e'、片側だけなら 'w'（詰め物）にする。
     どちらも差分の箇所には数えない。
     ――外した行を「同じ鍵」にして比べる方法も試したが、同じ鍵の行が大量にできて行の対応付けが崩れ、
        19/18ページの要領で 37箇所 → 45箇所、左のみ 42行 → 49行 と悪化した（実測）。
        対応付けの計算から外してしまえば、本文だけで対応が決まるので崩れない */
  function diffSkipping(A, B, ia, ib, skip, eqSkipped) {
    const ma = [], mb = [];
    A.forEach((s, i) => { if (!skip(0, i, s)) ma.push(i); }); B.forEach((s, i) => { if (!skip(1, i, s)) mb.push(i); });
    const A2 = ma.map(i => A[i]), B2 = mb.map(i => B[i]);
    const r2 = Diff.buildRows(Diff.seq(Int32Array.from(ma, i => ia[i]), Int32Array.from(mb, i => ib[i])), A2, B2, { same: (i, j) => ia[ma[i]] === ib[mb[j]] }).rows;
    const rows = []; let na = 0, nb = 0;
    const flushBlanks = (ua, ub) => { // ua/ub: 次に出す元の行番号（ここより前の、外した行を出す）
      const ba = [], bb = [];
      while (na < ua) ba.push(na++);
      while (nb < ub) bb.push(nb++);
      for (let k = 0; k < Math.max(ba.length, bb.length); k++) {
        const a = k < ba.length ? ba[k] : -1, b = k < bb.length ? bb[k] : -1;
        /* 外した行どうしは、そろっていれば「同じ」扱いにする。
           ただし eqSkipped が「同じではない」と言う組（ヘッダーの文字そのものが変わった場合）は、
           差分として出す。ページ番号・版数のような数字だけの違いは「同じ」とみなす。
           片側だけの行（ページ数が違うときに余るヘッダー）は 'w'＝詰め物で、差分には数えない */
        const t = a >= 0 && b >= 0 ? (!eqSkipped || eqSkipped(a, b) ? 'e' : 'c') : 'w';
        rows.push({ a, b, t, blk: -1 });
      }
    };
    for (const r of r2) {
      const a = r.a >= 0 ? ma[r.a] : -1, b = r.b >= 0 ? mb[r.b] : -1;
      flushBlanks(a >= 0 ? a : na, b >= 0 ? b : nb);
      rows.push({ a, b, t: r.t, blk: -1 });
      if (a >= 0) na = a + 1; if (b >= 0) nb = b + 1;
    }
    flushBlanks(A.length, B.length);
    // ブロック（差分のまとまり）を作り直す
    const blocks = []; let pa = 0, pb = 0;
    for (let i = 0; i < rows.length;) {
      const r = rows[i];
      if (r.t !== 'c' && r.t !== 'd' && r.t !== 'i') { if (r.a >= 0) pa = r.a + 1; if (r.b >= 0) pb = r.b + 1; i++; continue; }
      const r0 = i, a0 = pa, b0 = pb;
      while (i < rows.length && 'cdi'.includes(rows[i].t)) { const x = rows[i]; x.blk = blocks.length; if (x.a >= 0) pa = x.a + 1; if (x.b >= 0) pb = x.b + 1; i++; }
      blocks.push({ r0, r1: i, a0, a1: pa, b0, b1: pb });
    }
    // 空行を無視する経路でも、大きすぎるまとまりは分ける（R04 B6）
    return { rows, blocks: Diff.splitBig(rows, blocks) };
  }

  function buildView() {
    const R = st.rows, v = [], fold = opts().fold;
    if (!fold) { for (let i = 0; i < R.length; i++) v.push(i); }
    else {
      const ctx = 3, keep = new Uint8Array(R.length);
      for (let i = 0; i < R.length; i++) if (R[i].t !== 'e') for (let j = Math.max(0, i - ctx); j <= Math.min(R.length - 1, i + ctx); j++) keep[j] = 1;
      let i = 0;
      while (i < R.length) {
        if (keep[i]) { v.push(i++); continue; }
        let j = i; while (j < R.length && !keep[j]) j++;
        if (st.expanded.has(i) || j - i <= 1) for (let k = i; k < j; k++) v.push(k);
        else v.push({ fold: true, from: i, to: j });
        i = j;
      }
    }
    st.view = v;
    st.rowToView = new Int32Array(R.length).fill(-1);
    v.forEach((e, idx) => { if (typeof e === 'number') st.rowToView[e] = idx; });
    buildUnified();
    st.wrapDirty = true;
  }
  function buildUnified() {
    const uv = [], vToU = new Int32Array(st.view.length), A = L(0), B = L(1);
    st.view.forEach((e, v) => {
      vToU[v] = uv.length;
      if (typeof e === 'object') { uv.push({ v, k: 'f' }); return; }
      const r = st.rows[e];
      if (r.t === 'e' || (r.t === 'w' && r.a >= 0 && r.b >= 0 && A[r.a] === B[r.b])) uv.push({ v, k: 'e' });
      else { if (r.a >= 0) uv.push({ v, k: 'a' }); if (r.b >= 0) uv.push({ v, k: 'b' }); }
    });
    st.uv = uv; st.vToU = vToU;
  }
  // ブラウザが扱える要素の幅の上限（Chrome は 2^25 px）。これを超えた先は、横スクロールでは出せない
  const MAX_PX = 33554428;
  function sizeSpacers() {
    const h = DN() * ROWH;
    const gut = parseFloat(getComputedStyle($('#diffwrap')).getPropertyValue('--gut')) || 56;
    const w = gut * (st.unified ? 2 : 1) + 24 + (st.maxCols + (st.unified ? 2 : 0)) * st.charW;
    st.wideOver = w > MAX_PX;
    for (const p of panes) { const sp = $('.spacer', p); sp.style.height = h + 'px'; sp.style.width = Math.min(w, MAX_PX) + 'px'; }
  }

  // CSV・TSV では、カンマを3桁区切りとみなさない
  const isCsv = () => [0, 1].some(i => S[i] && /\.(csv|tsv)$/i.test(S[i].name || ''));
  const getCd = r => r.cd || (r.cd = keyedCd(r, Diff.chars(L(0)[r.a], L(1)[r.b], Settings.get('unit'), isCsv(), inlineFold())));
  /* 変更行の中の印も、比較条件に合わせる（「全角・半角を区別しない」のときに、全角・半角だけが違う文字を塗らない。大文字・小文字、空白も同じ）。
     1文字ごとの「比べるときの形」と、元の文字の位置（idx：始まり、end：終わり）を返す。無視する空白は、どの文字にも入れない */
  function inlineFold() {
    const o = opts();
    if (!o.zen && !o.ignoreCase && o.ws === 'none') return null;
    return arr => {
      const k = [], idx = [], end = [];
      let sp = false; // 直前が空白（「空白の量を無視」では、空白の連なりを1つの空白として比べる）
      for (let i = 0; i < arr.length; i++) {
        let c = arr[i];
        if (o.ws !== 'none' && /^\s$/.test(c)) {
          if (o.ws === 'change' && !sp && k.length) { sp = true; k.push(' '); idx.push(i); end.push(i + 1); }
          continue;
        }
        sp = false;
        if (o.zen) {
          // 半角カナの濁点・半濁点は、前の文字と合わせて1文字（ｶﾞ ＝ ガ）
          if ((c === '\uFF9E' || c === '\uFF9F') && k.length && end[end.length - 1] === i && /[\uFF66-\uFF9D]/.test(arr[i - 1])) {
            k[k.length - 1] = foldWidth(arr[i - 1] + c); end[end.length - 1] = i + 1; continue;
          }
          c = foldWidth(c);
        }
        if (o.ignoreCase) c = c.toLowerCase();
        k.push(c); idx.push(i); end.push(i + 1);
      }
      if (sp) { k.pop(); idx.pop(); end.pop(); } // 行末の空白
      return { k, idx, end };
    };
  }
  /* 表の変更行で、違いがあっても印を付けないセル：
     ・Excel：比較用の行で同じとみなしたセル（番号がずれただけの数式、ROW() の通し番号）
     ・Excel・CSV・TSV：「比較しない列」（CSV・TSV では外した列の値にも印が付いていた。テストケースのレビュー 2026-12-19）
     cd の位置は、行の文字（コードポイント）の位置 */
  function keyedCd(r, cd) {
    const [KA, KB] = st.keyed || [], tb = tableSide(0) || tableSide(1);
    const keyed = !!(KA && KB && S[0].cmpKeys && S[1].cmpKeys);
    if (!keyed && !(st.skipCols.size && tb)) return cd;
    const sep = keyed ? '\t' : tb.sep, la = L(0)[r.a], lb = L(1)[r.b];
    const va = splitRow(la, sep), vb = splitRow(lb, sep);
    const ka = keyed ? KA[r.a].split('\t') : null, kb = keyed ? KB[r.b].split('\t') : null;
    const keyOk = keyed && ka.length === va.length && kb.length === vb.length;
    if (va.length !== vb.length) return cd;
    const mask = va.map((c, i) => c !== vb[i] && (st.skipCols.has(i) || (keyOk && ka[i] === kb[i])));
    if (!mask.some(Boolean)) return cd;
    // セルの文字の範囲（引用符の中の区切りは、セルの区切りにしない）
    const spans = line => { const ch = Array.from(line), out = []; let st0 = 0, q = false;
      for (let k = 0; k < ch.length; k++) { if (sep !== '\t' && ch[k] === '"') q = !q; else if (ch[k] === sep && !q) { out.push([st0, k]); st0 = k + 1; } }
      out.push([st0, ch.length]); return out; };
    const pa = spans(la), pb = spans(lb);
    if (pa.length !== mask.length || pb.length !== mask.length) return cd;
    const sa = pa.filter((_, i) => mask[i]), sb = pb.filter((_, i) => mask[i]);
    const cut = (ranges, sp) => { const out = []; for (let [s, e] of ranges) { for (const [a, b] of sp) { if (b <= s || a >= e) continue; if (a > s) out.push([s, Math.min(a, e)]); s = Math.max(s, b); if (s >= e) break; } if (s < e) out.push([s, e]); } return out; };
    const inside = (q, sp) => sp.some(([a, b]) => q >= a && q <= b);
    return { ...cd, a: cut(cd.a, sa), b: cut(cd.b, sb), pa: cd.pa.filter(q => !inside(q, sa)), pb: cd.pb.filter(q => !inside(q, sb)) };
  }
  // 比較用の行では同じだが、文字は違う行の数（＝数式の番号ずれだけの行）
  function shifted() {
    if (st.shifted !== undefined) return st.shifted;
    let n = 0; const [KA, KB] = st.keyed || [];
    // 比較しない列・比較条件（空白・大小文字など）で同じになった行は、番号ずれではないので数えない
    // （利用者の確かめで、比較しない列だけが違う行が「数式の番号ずれ」と出ていた 2026-12-16）
    if (KA && KB && S[0] && S[1] && S[0].cmpKeys && S[1].cmpKeys) {
      const A = dropCols(L(0), 0), B = dropCols(L(1), 1), norm = normalizer(opts());
      for (const r of st.rows) if (r.t === 'e' && A[r.a] !== B[r.b] && norm(A[r.a]) !== norm(B[r.b])) n++;
    }
    return (st.shifted = n);
  }
  /* 文字列を HTML に（設定により空白・タブを記号で表示） */
  /* zw：幅のない見えない文字（ゼロ幅スペース・ゼロ幅接合子・向きの印など）も印で示す。空白の記号表示がオンのときと、
     変わった文字の中（印がないと、何が違うのか画面から分からない）で使う */
  const WS = { '\t': '<span class="wsc wtab">\t</span>', ' ': '<span class="wsc wsp"> </span>', '\u3000': '<span class="wsc wzsp">\u3000</span>' };
  const zwHtml = c => `<span class="wzw" data-cp="${cpOf(c)}" title="見えない文字（${cpOf(c)}）">${esc(c)}</span>`;
  const lkHtml = c => `<span class="cpc" data-cp="${cpOf(c)}" title="見分けのつかない文字（${cpOf(c)}）">${esc(c)}</span>`;
  /* zw が true（変わった文字の中）のときは、見えない文字（幅のない文字）に印と文字コードを添える。
     lk が true のときは、見分けのつかない文字（ハイフンの仲間・長音符・µ と μ など）にも文字コードを添える。

     lk を「左右が見た目で同じになるとき」だけに限るのが大事。v1.5.16 までは変わった文字の中なら常に添えていたため、
     ふつうの半角ハイフン（U+002D）やカタカナの長音符（U+30FC）にまで札が付き、
     「OLT-[U+002D]017」「00:06:11,060 [U+002D][U+002D]> …」「-[U+002D]4,200,000」のように本文が読めなくなっていた
     （5回目のレビューで4人が報告）。見れば違いが分かる変更に、文字コードは要らない */
  function txt(str, zw = false, lk = false) {
    const ws = Settings.get('showWs');
    if (!ws && !zw) return esc(str);
    /* 1文字ずつ見るのは、長い行では重い（1行100万文字の折り返しで約31秒固まった。4回目のレビューで R20 が報告）。
       見せたい文字が1つもない行は、まとめて組み立てる */
    if (!ZW_RE.test(str) && (!lk || !LOOKALIKE_RE.test(str)) && !(ws ? /[\t \u3000]/ : (lk ? /\s/ : /(?!)/)).test(str)) return esc(str);
    let out = '';
    for (const c of String(str)) {
      if (ws && WS[c]) out += WS[c];
      else if (ZW_RE.test(c)) out += zwHtml(c);
      else if (lk && (LOOKALIKE_RE.test(c) || /\s/.test(c))) out += WS[c] || lkHtml(c);
      else out += esc(c);
    }
    return out;
  }
  // 末尾の改行の有無が左右で違うか（テキストどうしで、どちらかに行があるとき）。違えば改行のない側（0／1）を返す
  function noNLSide() {
    if (!S[0] || !S[1] || S[0].kind !== 'text' || S[1].kind !== 'text') return -1;
    const a = S[0].finalNL !== false, b = S[1].finalNL !== false;
    if (a === b || !(L(0).length || L(1).length)) return -1;
    return a ? 1 : 0;
  }
  const NONL = '<span class="nonl" title="ファイルの末尾に改行がありません（反対側は改行で終わります）">改行なし</span>';
  function eolMark(side, li) {
    const sd = S[side]; if (!sd) return '';
    // 末尾の改行の有無が違うときは、改行のない側の最終行に札を付ける（空白の記号表示がオフでも）
    if (li === sd.lines.length - 1 && noNLSide() === side) return NONL;
    if (!Settings.get('showWs')) return '';
    if (li === sd.lines.length - 1 && sd.finalNL === false) return '';
    return sd.eol === '\r\n' ? '<span class="wsc weol" title="CRLF">↵</span>' : sd.eol === '\r' ? '<span class="wsc weol" title="CR">←</span>' : '<span class="wsc weol" title="LF">↓</span>';
  }
  /* 変更行の中身：変わった文字の色付け、挿入位置の印、数字の差 */
  function inlineHtml(r, side) {
    const cd = getCd(r), arr = side ? cd.B : cd.A, ranges = side ? cd.b : cd.a, pts = side ? cd.pb : cd.pa;
    const n = arr.length, mark = new Uint8Array(n);
    for (const [a, b] of ranges) for (let k = a; k < b; k++) mark[k] = 1;
    const ins = new Map();
    const add = (at, h) => ins.set(at, (ins.get(at) || '') + h);
    for (const q of pts) add(q, `<span class="ipt" title="${side ? 'ここにあった文字が削除されました' : 'ここに文字が追加されました'}"></span>`);
    // 札は本文と混ざらないように、頭に「Δ」を付ける（図面の公差「±0.02 −0.03」や、数式の一部に見えないように）。
    // 読み上げには、記号ではなく意味を伝える（R17 が「計10プラス1スラッシュプラス11.1パーセント名」と読まれると報告）
    // タブ区切りの表（Excel・TSV）では、札を数字の横に入れると後ろの列がタブ位置ごとずれて、見出しと列がそろわなくなる
    // （外部の確かめ 2026-12-16）。そのため行の終わりにまとめ、どの列の差かを列の記号（E列）で示す
    const tsv = side === 1 && (tableSide(1) || {}).sep === '\t';
    if (side === 1 && Settings.get('numDelta') && S[0].kind !== 'binary' && S[1].kind !== 'binary') for (const d of Diff.numberDeltas(cd)) {
      const col = tsv ? colLetter(arr.slice(0, d.at).join('').split('\t').length - 1) : '';
      add(tsv ? n : d.at, `<span class="dnum" role="img" aria-label="${col ? col + '列の' : ''}変更前との差 ${esc(d.text.replace('−', 'マイナス').replace('+', 'プラス').replace(' / ', '、'))}">${col ? col + '列 ' : ''}Δ${esc(d.text)}</span>`);
    }
    let out = '', buf = '', m = 0;
    // 左右が見た目で同じになる行（空白・見えない文字・見分けのつかない文字だけの違い）でだけ、文字コードを添える
    const lk = looksSame(L(0)[r.a] || '', L(1)[r.b] || '');
    // 変わった文字は、del（左：変更前）・ins（右：変更後）の要素にする（色と線だけでなく、読み上げにも「削除」「挿入」と伝わる）
    const tag = side ? 'ins' : 'del';
    const flush = () => { if (buf) out += m ? `<${tag} class="cd">${txt(buf, true, lk)}</${tag}>` : txt(buf); buf = ''; };
    for (let k = 0; k <= n; k++) {
      if (ins.has(k)) { flush(); out += ins.get(k); }
      if (k === n) break;
      if (mark[k] !== m) { flush(); m = mark[k]; }
      buf += arr[k];
    }
    flush();
    return out;
  }
  // 行頭の印（− +）。読み上げには、記号ではなく意味（変更前・変更後・左のみ・右のみ）を伝える
  const mkHtml = (mk, name) => name ? `<span class="mk" role="img" aria-label="${name}">${mk}</span>` : `<span class="mk" aria-hidden="true">${mk}</span>`;
  /* 見た目で分からない違いを、記号と文字コードで見せる（変更点の一覧・レポートで使う。設定によらず必ず出す） */
  function oddHtml(str) {
    if (!ZW_RE.test(str) && !LOOKALIKE_RE.test(str) && !/\s/.test(str)) return esc(str);
    let out = '';
    for (const c of String(str)) out += WS[c] || (ZW_RE.test(c) ? zwHtml(c) : LOOKALIKE_RE.test(c) ? lkHtml(c) : esc(c));
    return out;
  }
  const foldHtml = (v, e) => `<div class="row fold" data-v="${v}"><span class="ln">⋯</span><span class="tx">${fmtNum(e.to - e.from)} 行の一致部分を省略（クリックで展開）</span></div>`;
  const MK = { c: ['−', '+'], d: ['−', '+'], i: ['−', '+'] };
  /* 左右表示の1行（v: 表示上の行番号） */
  function rowHtml(v, side) {
    const e = st.view[v];
    if (typeof e === 'object') return foldHtml(v, e);
    const r = st.rows[e], li = side ? r.b : r.a;
    let cls = 'row t-' + r.t + ' side' + side;
    if (li < 0) cls += ' pad';
    if (r.blk >= 0 && r.blk === st.cur) {
      const b = st.blocks[r.blk]; cls += ' cur';
      if (e === b.r0) cls += ' first';
      if (e === b.r1 - 1) cls += ' last';
    }
    if (e === st.hit) cls += ' hit';
    if (r.blk >= 0 && st.noteCls[r.blk]) cls += st.noteCls[r.blk];
    // ヘッダー・フッターとして比較から外した行：薄く表示し、印を付ける（黙って隠さない）
    const hf = hfAt(side, li);
    if (hf) cls += ' hfskip';
    let tx = '';
    if (li >= 0) tx = (r.t === 'c' ? inlineHtml(r, side) : txt(L(side)[li])) + eolMark(side, li);
    const mk = li >= 0 && MK[r.t] ? MK[r.t][side] : '';
    const hfMk = hf ? '<span class="hfmk" role="img" aria-label="ヘッダー・フッターのため比較から外しています" title="ヘッダー・フッターのため比較から外しています（［比較条件］で戻せます）">H/F</span>' : '';
    /* 移動したかたまりの行には「⇄」の印を付ける（消えた・増えたのではなく動いたことが分かるように）。
       1つのまとまりの中に「動いた並び」と「本当に増えた並び」が同居することがあるので、
       動いた並びの行だけに付ける（増えた行に「移動」と付けると、新しい文を見落とす） */
    const mv = r.blk >= 0 ? moveOf(r.blk) : null;
    const mvMk = (mv && e >= mv.a0 && e < mv.a1 && (r.t === 'd' || r.t === 'i'))
      ? `<span class="mvmk" role="img" aria-label="${esc(moveLabel(r.blk))}" title="${esc(moveLabel(r.blk))}">⇄</span>` : '';
    return `<div class="${cls}" data-v="${v}" data-s="${side}"><span class="ln">${li >= 0 ? li + 1 : ''}</span><span class="tx">${mkHtml(mk, mk ? (r.t === 'c' ? (side ? '変更後' : '変更前') : side ? '右のみ' : '左のみ') : '')}${mvMk}${hfMk}${tx}</span></div>`;
  }
  /* 一列表示の1行（d: 一列表示での行番号） */
  function unifiedRowHtml(d, fd = -1, ld = -1) {
    const u = st.uv[d], e = st.view[u.v];
    if (u.k === 'f') return foldHtml(u.v, e);
    const A = L(0), B = L(1), r = st.rows[e];
    let cls = 'row ' + (u.k === 'a' ? 't-d' : u.k === 'b' ? 't-i' : 't-' + r.t);
    if (d >= fd && d <= ld) { cls += ' cur'; if (d === fd) cls += ' first'; if (d === ld) cls += ' last'; }
    if (e === st.hit) cls += ' hit';
    if (r && r.blk >= 0 && st.noteCls[r.blk]) cls += st.noteCls[r.blk];
    const side = u.k === 'b' ? 1 : 0;
    const tx = u.k === 'e' ? txt(A[r.a]) + (noNLSide() === 1 && r.b === L(1).length - 1 ? NONL.replace('改行なし', '右は改行なし') : eolMark(0, r.a)) : (r.t === 'c' ? inlineHtml(r, side) : txt((side ? B : A)[side ? r.b : r.a])) + eolMark(side, side ? r.b : r.a);
    const na = u.k !== 'b' && r.a >= 0 ? r.a + 1 : '', nb = u.k !== 'a' && r.b >= 0 ? r.b + 1 : '';
    return `<div class="${cls}" data-v="${u.v}" data-s="${side}"><span class="ln"><i>${na}</i><i>${nb}</i></span><span class="tx">${mkHtml(u.k === 'a' ? '−' : u.k === 'b' ? '+' : ' ', u.k === 'a' ? '左（変更前）' : u.k === 'b' ? '右（変更後）' : '')}${tx}</span></div>`;
  }
  function curRange() {
    if (!(st.cur >= 0 && st.blocks[st.cur])) return [-1, -1];
    const b = st.blocks[st.cur], v0 = st.rowToView[b.r0], v1 = st.rowToView[b.r1 - 1];
    return [st.vToU[v0], (v1 + 1 < st.view.length ? st.vToU[v1 + 1] : st.uv.length) - 1];
  }
  function renderUnified() {
    const pane = panes[0], rowsEl = $('.rows', pane);
    const top = pane.scrollTop, h = pane.clientHeight, N = st.uv.length;
    const first = Math.max(0, Math.floor(top / ROWH) - 4), last = Math.min(N, Math.ceil((top + h) / ROWH) + 4);
    const [fd, ld] = curRange();
    let html = '';
    for (let d = first; d < last; d++) html += unifiedRowHtml(d, fd, ld);
    rowsEl.style.transform = `translateY(${first * ROWH}px)`;
    rowsEl.innerHTML = html;
  }
  function renderPane(side) {
    if (st.unified) { if (side === 0) renderUnified(); return; }
    const pane = panes[side], rowsEl = $('.rows', pane);
    const top = pane.scrollTop, h = pane.clientHeight;
    const first = Math.max(0, Math.floor(top / ROWH) - 4), last = Math.min(st.view.length, Math.ceil((top + h) / ROWH) + 4);
    let html = '';
    for (let v = first; v < last; v++) html += rowHtml(v, side);
    rowsEl.style.transform = `translateY(${first * ROWH}px)`;
    rowsEl.innerHTML = html;
  }
  /* 折り返し表示：行の高さがそろわないので、左右を1行ずつ並べた表として全体を描く */
  function renderWrap() {
    st.wrapDirty = false;
    const N = st.unified ? st.uv.length : st.view.length, CH = 300;
    const [fd, ld] = curRange();
    const parts = [];
    for (let c = 0; c < N; c += CH) {
      let h = '<div class="wchunk">';
      for (let i = c; i < Math.min(N, c + CH); i++) h += st.unified ? unifiedRowHtml(i, fd, ld) : `<div class="wrow">${rowHtml(i, 0)}${rowHtml(i, 1)}</div>`;
      parts.push(h + '</div>');
    }
    wrapEl.innerHTML = parts.join('');
  }
  function markWrap() { // 選択中の差分・検索ヒットの印だけを付け直す
    $$('.row.cur,.row.hit', wrapEl).forEach(el => el.classList.remove('cur', 'first', 'last', 'hit'));
    if (st.cur >= 0 && st.blocks[st.cur]) {
      const b = st.blocks[st.cur], want = new Set();
      for (let r = b.r0; r < b.r1; r++) want.add(String(st.rowToView[r]));
      const v0 = st.rowToView[b.r0], from = $(`.row[data-v="${v0}"]`, wrapEl), els = [];
      // 差分の先頭行から順にたどる（全行を検索し直さない）
      for (let ch = from && from.closest('.wchunk'); ch; ch = ch.nextElementSibling) {
        let any = false;
        for (const x of ch.querySelectorAll('.row[data-v]')) if (want.has(x.dataset.v)) { els.push(x); any = true; }
        if (!any && els.length) break;
      }
      const bySide = st.unified ? [els] : [els.filter(x => x.dataset.s === '0'), els.filter(x => x.dataset.s === '1')];
      for (const g of bySide) { g.forEach(x => x.classList.add('cur')); if (g.length) { g[0].classList.add('first'); g[g.length - 1].classList.add('last'); } }
    }
    if (st.hit >= 0) $$(`.row[data-v="${st.rowToView[st.hit]}"]`, wrapEl).forEach(x => x.classList.add('hit'));
  }
  let raf = 0;
  function render() {
    cancelAnimationFrame(raf); raf = 0;
    $('#diffwrap').classList.toggle('wrapmode', wrapOn());
    if (wrapOn()) { if (st.wrapDirty) renderWrap(); markWrap(); }
    else { renderPane(0); renderPane(1); }
    drawMap();
    if (notesOn() && st.noteCur !== st.cur) notesCur();
  }
  function renderSoon() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (wrapOn()) drawMap(); else { renderPane(0); renderPane(1); drawMap(); } }); }
  wrapEl.addEventListener('scroll', renderSoon, { passive: true });

  /* ---- location map ---- */
  const map = $('#locmap');
  // 削除＝赤、追加＝青（変更行は左を赤、右を青で描く）
  const COLL = { c: '#ef8f8a', d: '#d73a36', i: '#d73a36', w: '#d8d8d0' }, COLR = { c: '#80b8f5', d: '#1f6feb', i: '#1f6feb', w: '#d8d8d0' }, PADC = '#c9ced6';
  function drawMap() {
    const dpr = window.devicePixelRatio || 1, W = map.clientWidth, H = map.clientHeight;
    if (!W || !H) return;
    if (map.width !== Math.round(W * dpr) || map.height !== Math.round(H * dpr)) { map.width = Math.round(W * dpr); map.height = Math.round(H * dpr); }
    const c = map.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const n = DN(); if (!n) return;
    const pad = 3, hh = H - pad * 2;
    const g = mapGeom(); if (!g) return;
    // 行の帯が、マップの中で占める高さ。スクロールが要らない短い文書では、マップの上の方だけを使う
    const sc = g.used / g.total, rh = Math.max(1.5, hh * sc / n);
    const colW = (W - 9) / 2;
    for (let v = 0; v < st.view.length; v++) { // n は一列表示では st.uv の数。回すのは表示上の行（st.view）
      const e = st.view[v]; if (typeof e !== 'number') continue;
      const r = st.rows[e]; if (r.t === 'e') continue;
      const y = pad + D(v) / n * sc * hh;
      c.fillStyle = r.a >= 0 ? COLL[r.t] : PADC; c.fillRect(3, y, colW, rh);
      c.fillStyle = r.b >= 0 ? COLR[r.t] : PADC; c.fillRect(6 + colW, y, colW, rh);
    }
    if (st.cur >= 0) {
      const b = st.blocks[st.cur], v0 = st.rowToView[b.r0], v1 = st.rowToView[b.r1 - 1];
      const y0 = pad + D(v0) / n * sc * hh, y1 = pad + (D(v1) + (st.unified ? 2 : 1)) / n * sc * hh;
      c.fillStyle = '#6e40c9'; c.fillRect(0, y0 - 1, 2.5, Math.max(3, y1 - y0 + 2));
    }
    const vy0 = pad + g.top / g.total * hh, vh = Math.min(hh, g.view / g.total * hh);
    c.strokeStyle = 'rgba(30,50,80,.55)'; c.lineWidth = 1; c.fillStyle = 'rgba(30,60,110,.08)';
    c.fillRect(1, vy0, W - 2, Math.max(4, vh)); c.strokeRect(1.5, vy0 + 0.5, W - 3, Math.max(4, vh) - 1);
  }
  /* マップの縮尺。used＝行が占める高さ、view＝見えている高さ、total＝マップが表す高さ（＝その大きい方）。
     行数の割合だけで描いていたため、スクロールの要らない短い文書では、印が本文より下にずれていた
     （5行の文書の2行目の変更が、マップでは全体の 1/5〜2/5 の位置に出ていた） */
  function mapGeom() {
    const p = panes[0];
    if (wrapOn()) {
      const view = wrapEl.clientHeight;
      /* 折り返し表示では、行の高さがそろわないので、ブラウザが数えた高さ（scrollHeight）に合わせる
         （画面の外のかたまりは描画を後回しにしているため、1つずつ足すと仮の高さになってしまう）。
         全体が画面に収まっているときは scrollHeight が画面の高さと同じになるので、最後の行の下端で測る */
      let used = wrapEl.scrollHeight;
      if (used <= view + 1) {
        const rows = wrapEl.querySelectorAll('.row');
        const last = rows[rows.length - 1];
        if (last) used = last.getBoundingClientRect().bottom - wrapEl.getBoundingClientRect().top + wrapEl.scrollTop;
      }
      return { used, view, total: Math.max(used, view, 1), top: wrapEl.scrollTop };
    }
    const view = p.clientHeight, used = DN() * ROWH;
    return { used, view, total: Math.max(used, view, 1), top: p.scrollTop };
  }
  function mapJump(e) {
    const rc = map.getBoundingClientRect(), g = mapGeom(); if (!g) return;
    const f = (e.clientY - rc.top - 3) / (rc.height - 6);
    const to = Math.max(0, f * g.total - g.view / 2);
    if (wrapOn()) { wrapEl.scrollTop = to; return; }
    panes[0].scrollTop = to;
  }
  map.addEventListener('pointerdown', e => { map.setPointerCapture(e.pointerId); mapJump(e); });
  map.addEventListener('pointermove', e => { if (e.buttons & 1) mapJump(e); });

  /* ---- scroll sync ---- */
  // 動かしている側（driver）に、もう片方を合わせる。合わせられた側にも scroll イベントが届くが、そこから動かしている側へ
  // 書き戻さない：キー操作（Ctrl+End・PageDown など）のなめらかなスクロールの途中で、少し前の位置を書き戻すと、
  // スクロールが打ち切られて途中で止まる（30万行で Ctrl+End を押すと、半分のところで止まっていた）
  let driver = -1, driverT = 0;
  panes.forEach((p, i) => {
    p.addEventListener('scroll', () => {
      renderSoon();
      if (driver >= 0 && driver !== i) return;
      driver = i; clearTimeout(driverT);
      const o = panes[1 - i], sync = () => { if (o.scrollTop !== p.scrollTop) o.scrollTop = p.scrollTop; if (o.scrollLeft !== p.scrollLeft) o.scrollLeft = p.scrollLeft; };
      sync();
      driverT = setTimeout(() => { sync(); driver = -1; }, 150);
    }, { passive: true });
  });
  for (const el of [...panes, wrapEl]) {
    el.addEventListener('click', e => {
      const row = e.target.closest('.row'); if (!row) return;
      const v = +row.dataset.v, ent = st.view[v];
      if (typeof ent === 'object') { st.expanded.add(ent.from); buildView(); sizeSpacers(); render(); return; }
      const r = st.rows[ent];
      if (r && r.blk >= 0 && r.blk !== st.cur) { st.cur = r.blk; render(); status(); }
    });
  }
  window.addEventListener('resize', () => { if (applyLayout()) return; if (App.tab === 'text') render(); });

  /* ---- 左右表示 / 一列表示 ---- */
  function applyLayout(force) {
    const pref = store.get('tvLayout', 'auto');
    const u = pref === 'uni' || (pref === 'auto' && window.innerWidth < 760);
    if (u === st.unified && !force) return false;
    const tv = topV();
    st.unified = u; st.wrapDirty = true;
    $('#tLayout').setAttribute('aria-pressed', String(u));
    $('#diffwrap').classList.toggle('unified', u);
    $('#tLayout .lbl').textContent = u ? '左右表示' : '一列表示';
    $('#tLayout').querySelector('svg').outerHTML = u ? '<i data-i="columns-2"></i>' : '<i data-i="rows-2"></i>';
    $('#tLayout').title = u ? '左右に並べて表示' : '1列にまとめて表示';
    sizeSpacers(); render();
    setTopV(Math.min(tv, Math.max(0, st.view.length - 1)));
    return true;
  }
  $('#tLayout').onclick = () => { store.set('tvLayout', st.unified ? 'side' : 'uni'); applyLayout(); };

  /* ---- navigation ---- */
  /* 画面の一番上に見えている行（表示上の番号） */
  function topV() {
    if (wrapOn()) {
      const r = wrapEl.getBoundingClientRect(), el = document.elementFromPoint(r.left + 80, r.top + 6);
      const row = el && el.closest && el.closest('.row[data-v]'); return row ? +row.dataset.v : 0;
    }
    const d = Math.floor(panes[0].scrollTop / ROWH);
    return st.unified ? (st.uv[d] ? st.uv[d].v : 0) : d;
  }
  function setTopV(v) {
    if (wrapOn()) { const el = $(`.row[data-v="${v}"]`, wrapEl); if (el) wrapEl.scrollTop += el.getBoundingClientRect().top - wrapEl.getBoundingClientRect().top; return; }
    panes[0].scrollTop = D(v) * ROWH || 0;
  }
  /* 表示上の行 v が見えるようにスクロール（見えていれば動かさない） */
  function scrollToV(v) {
    if (wrapOn()) {
      const el = $(`.row[data-v="${v}"]`, wrapEl); if (!el) return;
      const er = el.getBoundingClientRect(), wr = wrapEl.getBoundingClientRect();
      if (er.top < wr.top + 10 || er.bottom > wr.bottom - 10) wrapEl.scrollTop += er.top - wr.top - wrapEl.clientHeight / 3;
      return;
    }
    const p = panes[0], y = D(v) * ROWH;
    if (y < p.scrollTop + 20 || y > p.scrollTop + p.clientHeight - ROWH * 3) p.scrollTop = Math.max(0, y - p.clientHeight / 3);
  }
  function scrollToBlock(i, horiz = true) {
    const b = st.blocks[i]; if (!b) return;
    if (wrapOn()) { scrollToV(st.rowToView[b.r0]); return; }
    const v = D(st.rowToView[b.r0]), p = panes[0];
    const y = v * ROWH, len = (b.r1 - b.r0) * ROWH * (st.unified ? 2 : 1);
    if (y < p.scrollTop + 20 || y + Math.min(len, p.clientHeight * 0.6) > p.scrollTop + p.clientHeight - 20)
      p.scrollTop = Math.max(0, y - p.clientHeight / 3);
    // 変更行なら、最初に変わった文字の位置まで横スクロール
    const r0 = st.rows[b.r0];
    if (!horiz) return;
    if (r0 && r0.t === 'c') {
      // 左右それぞれの最初の変更（範囲・挿入位置）のうち、行の先頭に近いほうへ（右にだけ文字が足された所が、左の次の変更より手前にあることがある）
      const cd = getCd(r0), cand = [];
      const push = (side, q) => { if (q !== undefined) cand.push([dispWidth(Array.from(side ? L(1)[r0.b] : L(0)[r0.a]).slice(0, q).join('')), side, q]); };
      push(0, cd.a[0] && cd.a[0][0]); push(0, cd.pa[0]); push(1, cd.b[0] && cd.b[0][0]); push(1, cd.pb[0]);
      cand.sort((x, y) => x[0] - y[0]);
      if (cand.length) hscrollTo(cand[0][1] ? L(1)[r0.b] : L(0)[r0.a], cand[0][2]);
    } else p.scrollLeft = 0;
  }
  function go(i) {
    if (!st.blocks.length) { toast('違いはありません'); return; }
    i = Math.max(0, Math.min(st.blocks.length - 1, i));
    st.cur = i;
    if (wrapOn()) { render(); scrollToBlock(i); } else { scrollToBlock(i); render(); }
    status();
  }
  function next() {
    if (st.cur < 0) {
      const tv = topV();
      const k = st.blocks.findIndex(b => st.rowToView[b.r0] >= tv); return go(k < 0 ? 0 : k);
    }
    if (st.cur >= st.blocks.length - 1) { toast('最後の変更です'); return go(st.cur); }
    go(st.cur + 1);
  }
  function prev() {
    if (st.cur <= 0) { if (st.cur === 0) toast('最初の変更です'); return go(0); }
    go(st.cur - 1);
  }

  /* ---- search ---- */
  /* 行内の指定位置（文字数）が見えるように横スクロール */
  function hscrollTo(text, cpIndex) {
    const p = panes[0];
    const x = dispWidth(Array.from(text).slice(0, cpIndex).join('')) * st.charW;
    const gut = (parseFloat(getComputedStyle($('#diffwrap')).getPropertyValue('--gut')) || 56) * (st.unified ? 2 : 1);
    const w = p.clientWidth - gut - 30;
    if (x < p.scrollLeft || x > p.scrollLeft + w) p.scrollLeft = Math.max(0, x - w / 3);
  }
  // 検索のときの文字のそろえ方：全角半角・大文字小文字（NFKC）に加えて、NFKC では通常の漢字にならない CJK部首補助（⻭ → 歯 など）もそろえる
  const fold = t => normCJK(t).normalize('NFKC').toLowerCase();
  function find() {
    const q = $('#searchBox').value; if (!q) { $('#searchBox').focus(); return; }
    const ql = fold(q), A = L(0), B = L(1), R = st.rows, n = R.length;
    if (!n) return;
    // 全角半角・大文字小文字・康熙部首などを区別せずに検索する
    const hits = [];
    for (let ri = 0; ri < n; ri++) {
      const r = R[ri];
      if ((r.a >= 0 && fold(A[r.a]).includes(ql)) || (r.b >= 0 && fold(B[r.b]).includes(ql))) hits.push(ri);
    }
    if (!hits.length) { st.hit = -1; render(); toast(`「${q}」は見つかりませんでした`); return; }
    const start = st.hit >= 0 ? st.hit + 1 : (() => { const v = st.view[topV()]; return typeof v === 'number' ? v : (v ? v.from : 0); })();
    let k = hits.findIndex(ri => ri >= start), wrapped = false;
    if (k < 0) { k = 0; wrapped = st.hit >= 0; }
    const ri = hits[k], r = R[ri];
    if (st.rowToView[ri] < 0) {
      const f = st.view.find(e => typeof e === 'object' && ri >= e.from && ri < e.to);
      if (f) { st.expanded.add(f.from); buildView(); sizeSpacers(); }
    }
    st.hit = ri;
    render(); scrollToV(st.rowToView[ri]);
    const line = r.a >= 0 && fold(A[r.a]).includes(ql) ? A[r.a] : B[r.b];
    if (!wrapOn()) hscrollTo(line, Math.max(0, fold(line).indexOf(ql)));
    render();
    toast(`「${q}」 ${k + 1} / ${hits.length} 件${wrapped ? '（先頭に戻りました）' : ''}`, false, 1800);
  }

  /* ---- 変更点一覧：差分のまとまりごとに「確認の状態」と「ひとこと」を付ける（Notes） ---- */
  st.noteIds = []; st.noteCls = []; st.noteCur = -2;
  const ntPanel = $('#tvNotes');
  const notesOn = () => $('#diffwrap').classList.contains('notes-on');
  function noteClasses() {
    st.noteCls = st.noteIds.map(id => { const v = Notes.get(id); return !v ? '' : v.st === 'ok' ? ' nt-ok' : v.st === 'ask' ? ' nt-ask' : ' nt-c'; });
  }
  /* まとまりの種類。bi はそのまとまりの番号（呼び出し側はいつも持っているので受け取る。
     以前は st.blocks.indexOf(b) で探していたが、まとまりが数千あると一覧とレポートが二乗で遅くなる） */
  function blockKind(b, bi) {
    let d = 0, i = 0, c = 0; for (let k = b.r0; k < b.r1; k++) { const t = st.rows[k].t; if (t === 'd') d++; else if (t === 'i') i++; else if (t === 'c') c++; }
    const base = c || (d && i) ? '変更' : d ? '左のみ' : i ? '右のみ' : '空白・空行';
    const mv = bi == null ? null : moveOf(bi);
    if (!mv) return base;
    // まとまり全体が動いたのか、一部だけなのかを区別する（一部なら残りは本当の増減なので隠さない）
    return (mv.a0 <= b.r0 && mv.a1 >= b.r1) ? '移動' : `${base}（一部が移動）`;
  }
  const lineRange = (a0, a1) => a1 <= a0 ? '—' : a1 - a0 === 1 ? `${a0 + 1}行目` : `${a0 + 1}–${a1}行目`;
  /* ---------- 移動したかたまりを見つける（FR-R3-03・FR-R4-01） ----------
     3回目に2人、4回目に9人（今回もっとも多い要望）から「移動した段落・条・章・行・関数・
     JSON のかたまりを『移動』として示してほしい」と要望された。
     いまは、段落を動かすと「左のみ（削除）」と「右のみ（追加）」の2つの差分になり、
     何十行が消えて何十行が増えたように見える。

     見つけ方：
     1. 連続した「左のみ」の並び（削除のかたまり）と「右のみ」の並び（追加のかたまり）を集める
     2. 中身の鍵（比較に使う行の番号の並び）が同じものを組にする＝そのまま動いたかたまり
     3. 残りは、行の集まりの似ている度合い（Dice 係数）が 0.8 以上のものを組にする
        ＝動かしたうえで少し書き換えたかたまり
     小さすぎるかたまり（1行で、中身が20文字未満）は対象にしない（空行や記号だけの行が
     たまたま一致して「移動」と出るのを防ぐ）。
     見つけても差分の数は変えない（移動も変更なので数える）。表示と一覧に「移動」と添えるだけ。 */
  const MOVE_MIN_CH = 20;
  function findMoves(rows, blocks, ia, ib) {
    const A = L(0), B = L(1), moves = new Map();
    if (blocks.length < 2) return moves;
    // かたまりごとに、片側だけの並びを取り出す
    const runs = [];
    blocks.forEach((b, bi) => {
      let kind = null, r0 = -1;
      const flush = r1 => {
        if (kind === null) return;
        const idx = [];
        for (let q = r0; q < r1; q++) { const r = rows[q]; idx.push(kind === 'd' ? ia[r.a] : ib[r.b]); }
        const lines = [];
        for (let q = r0; q < r1; q++) { const r = rows[q]; lines.push(kind === 'd' ? A[r.a] : B[r.b]); }
        const ch = lines.join('').replace(/\s/g, '').length;
        if (idx.length > 1 || ch >= MOVE_MIN_CH) runs.push({ kind, bi, r0, r1, idx, lines, ch });
        kind = null; r0 = -1;
      };
      for (let q = b.r0; q < b.r1; q++) {
        const t = rows[q].t;
        if (t !== 'd' && t !== 'i') { flush(q); continue; }
        if (t !== kind) { flush(q); kind = t; r0 = q; }
      }
      flush(b.r1);
    });
    const del = runs.filter(r => r.kind === 'd'), ins = runs.filter(r => r.kind === 'i');
    if (!del.length || !ins.length) return moves;
    const used = new Set();
    const key = r => r.idx.join(',');
    // 1) 中身がそのまま同じもの
    const byKey = new Map();
    for (const r of ins) { const k = key(r); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(r); }
    /* 「中身も変更」と言うのは、本当に中身が違うときだけにする。
       行の番号の並びが違っても、行の集まりが同じなら、かたまりの切れ目の違いにすぎない
       （空行の揃え方で、同じ段落が別の範囲に分かれることがある） */
    const bag = ls => { const m = new Map(); for (const l of ls) { const k = l.replace(/\s+/g, ''); if (!k) continue; m.set(k, (m.get(k) || 0) + 1); } return m; };
    const sameBag = (x, y) => { const a2 = bag(x), b2 = bag(y); if (a2.size !== b2.size) return false; for (const [k, v] of a2) if (b2.get(k) !== v) return false; return true; };
    const pair = (d, i) => {
      used.add(i);
      const exact = sameBag(d.lines, i.lines);
      moves.set(d.bi, { to: i.bi, dir: 'out', exact, a0: d.r0, a1: d.r1 });
      moves.set(i.bi, { to: d.bi, dir: 'in', exact, a0: i.r0, a1: i.r1 });
    };
    for (const d of del) {
      if (moves.has(d.bi)) continue;
      const cand = (byKey.get(key(d)) || []).filter(x => !used.has(x) && !moves.has(x.bi));
      if (cand.length) pair(d, cand[0]);
    }
    /* 2) 動かしたうえで少し書き換えたもの（行の集まりの似ている度合い＝Dice 係数で）。
       削除の並び × 追加の並びを総当たりにすると、3万行の改訂で並びが千×千になり、
       百万回の照合が1つの処理の中で走って画面が固まる（5f90466 で直した固まりと同じ型）。
       そこで「行の中身 → その行を含む追加の並び」の索引を作り、共通の行がある相手だけを見る。
       共通する行の数がそのまま Dice 係数の分子になるので、似ている度合いもこの索引から出せる */
    const total = m => { let n = 0; for (const v of m.values()) n += v; return n; };
    const insLeft = ins.filter(x => !used.has(x) && !moves.has(x.bi) && x.lines.length > 1);
    if (insLeft.length) {
      const dsets = new Map();
      for (const d of del) { if (moves.has(d.bi) || d.lines.length < 2) continue; dsets.set(d, bag(d.lines)); }
      const isets = new Map(), itot = new Map();
      for (const i of insLeft) { const m = bag(i.lines); isets.set(i, m); itot.set(i, total(m)); }
      const FAN_MAX = 60;                     // ありふれた行（「以上」「（別紙）」など）は候補の手がかりにしない
      const byLine = new Map();
      for (const [i, m] of isets) for (const k of m.keys()) { let v = byLine.get(k); if (!v) byLine.set(k, v = []); v.push(i); }
      for (const [d, ds] of dsets) {
        if (moves.has(d.bi)) continue;
        const dt = total(ds); if (!dt) continue;
        const shared = new Map();
        for (const [k, v] of ds) {
          const list = byLine.get(k); if (!list || list.length > FAN_MAX) continue;
          for (const i of list) shared.set(i, (shared.get(i) || 0) + Math.min(v, isets.get(i).get(k) || 0));
        }
        let best = null, bestS = 0.8;
        for (const [i, c] of shared) {
          if (used.has(i) || moves.has(i.bi)) continue;
          const sim = 2 * c / (dt + itot.get(i));
          if (sim > bestS) { bestS = sim; best = i; }
        }
        if (best) pair(d, best);
      }
    }
    return moves;
  }
  // そのかたまりが移動かどうか（表示・一覧・レポートで使う）
  const moveOf = bi => (st.moves ? st.moves.get(bi) : null);
  function moveLabel(bi) {
    const m = moveOf(bi); if (!m) return '';
    const o = st.blocks[m.to]; if (!o) return '';
    const where = m.dir === 'out' ? `右 ${lineRange(o.b0, o.b1)}へ` : `左 ${lineRange(o.a0, o.a1)}から`;
    return `移動（${where}${m.exact ? '' : '・中身も変更'}）`;
  }
  function blockLabel(i) { const b = st.blocks[i]; return `#${i + 1} ${blockKind(b, i)} 左 ${lineRange(b.a0, b.a1)}・右 ${lineRange(b.b0, b.b1)}`; }

  /* ---------- 表（Excel・CSV・TSV）の列の手がかり ----------
     「28列・横5453px に対し表示幅704px、見出し行は横スクロールに追従しない →
      ○印がどのアレルゲン列か読み違える」（5回目のレビューで食品の品質保証が［高］で報告）。
     のべ3人以上から「セル番地で示してほしい」とも要望された（FR-R3-05・FR-R4-03・FR-R5-08）。
     表示そのものを表に作り替えるのは大きいので、まず**変わった列の名前とセル番地を添える**。 */
  const COL_SEP = s => (s.kind === 'xlsx' || /\.tsv$/i.test(s.name || '') ? '\t' : ',');
  const tableSide = side => {
    const s = S[side];
    if (!s) return null;
    if (s.kind === 'xlsx') return { sep: '\t', sheets: true };
    if (/\.(csv|tsv)$/i.test(s.name || '')) return { sep: COL_SEP(s), sheets: false };
    return null;
  };
  // CSV の1行を項目に分ける（引用符の中の区切りは無視する）
  function splitRow(line, sep) {
    if (sep === '\t') return line.split('\t');
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; continue; }
      if (c === sep && !q) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  }
  const colLetter = i => { let n = i + 1, t = ''; while (n > 0) { const m = (n - 1) % 26; t = String.fromCharCode(65 + m) + t; n = ((n - 1 - m) / 26) | 0; } return t; };
  /* その行が属する表の見出し（列の名前）。Excel はシートの区切りの次の行、CSV は1行目 */
  function headerFor(side, li) {
    const s = S[side], tb = tableSide(side); if (!s || !tb) return null;
    const key = `${side}:${li}`;
    st.hdrCache = st.hdrCache || new Map();
    if (st.hdrCache.has(key)) return st.hdrCache.get(key);
    /* 見出しの行は「最初の行」とは限らない（題名の行が上にあることが多い）。
       表の先頭から5行のうち、空でない項目がいちばん多い行を見出しとする
       （題名の行は1項目、見出しの行は列の数だけある。28列のアレルゲン一覧で題名の行を拾っていた） */
    const pick = from => {
      let best = null, bestN = 1, seen = 0;
      for (let k = from; k < s.lines.length && seen < 5; k++) {
        const t = s.lines[k];
        if (!t.trim()) continue;
        if (/^===== /.test(t)) break;
        seen++;
        const cs = splitRow(t, tb.sep), n = cs.filter(x => x.trim()).length;
        if (n > bestN) { bestN = n; best = cs; }   // 同じ数なら先に出てきた行（見出しは本文より前にある）
      }
      return best;
    };
    let h = null;
    if (tb.sheets) {
      for (let i = li; i >= 0; i--) {
        if (/^===== シート: /.test(s.lines[i])) { h = pick(i + 1); break; }
      }
    } else h = pick(0);
    st.hdrCache.set(key, h);
    return h;
  }
  /* ---------- 比較しない列（FR-R5-08・税理士 Q1） ----------
     元帳の「累計残高」のように、1か所の変更で以降の全行が変わってしまう列がある。
     その列を外すと、1行の削除が「削除」として素直に出る（5回目のレビューで税理士事務所が報告）。
     表示は変えず、**比較のときだけ**その列を空にする。
     選んだ列は今の組の間だけ覚える（文書が変わると列の意味も変わるため、保存はしない） */
  const firstDataLine = side => {
    const s = S[side]; if (!s) return 0;
    for (let i = 0; i < s.lines.length; i++) if (s.lines[i].trim() && !/^===== /.test(s.lines[i])) return i;
    return 0;
  };
  function colsOf(side) {
    const s = S[side], tb = tableSide(side); if (!s || !tb) return null;
    const hdr = headerFor(side, firstDataLine(side));
    let n = 0;
    for (const l of s.lines) { if (!l.trim() || /^===== /.test(l)) continue; const c = splitRow(l, tb.sep).length; if (c > n) n = c; }
    return { n, hdr: hdr || [], sep: tb.sep };
  }
  function colsDialog() {
    const info = colsOf(0) || colsOf(1);
    if (!info || !info.n) return toast('表（Excel・CSV・TSV）を読み込むと、比較しない列を選べます');
    const rows = Array.from({ length: info.n }, (_, i) =>
      `<label class="setrow"><input type="checkbox" data-c="${i}"${st.skipCols.has(i) ? ' checked' : ''}>`
      + `${i + 1}列目（${colLetter(i)}）${info.hdr[i] && info.hdr[i].trim() ? '　' + esc(info.hdr[i].trim()) : ''}</label>`).join('');
    modal({
      title: '比較しない列', wide: true,
      html: '<div class="rep-intro">チェックした列は、比較の対象から外します（表示はそのままです）。'
        + '累計残高のように、1か所の変更で以降の全行が変わってしまう列を外すと、本当の変更が見えます。</div>'
        + `<div style="max-height:52vh;overflow:auto">${rows}</div>`,
      buttons: [{ label: 'キャンセル', value: null },
        { label: 'この列を外して比較', primary: true, value: m => [...$$('input[data-c]', m)].filter(e => e.checked).map(e => +e.dataset.c) }]
    }).then(r => {
      if (!r) return;
      st.skipCols = new Set(r); syncCols(); compare();
    });
  }
  function syncCols() {
    const el = $('#oColsInfo'); if (!el) return;
    const n = st.skipCols.size;
    el.textContent = n ? `${n} 列を外しています` : '（なし）';
    const b = $('#oColsBtn'); if (b) b.disabled = !(tableSide(0) || tableSide(1));
    markOpts();
  }
  // 比較用の行から、選んだ列を取り除く（表示には影響しない）
  // 区切り文字は側ごとに見る（Excel とそれを書き出した CSV を比べる組では、左右で区切りが違う）
  function dropCols(arr, side) {
    const tb = tableSide(side); if (!tb || !st.skipCols.size) return arr;
    /* CSV は、値を消した行だけ引用符が外れると（"1,200" → 1,200）、消していない行と書き方が変わって、ない違いが出る。
       また引用符を外したまま , でつなぐと、列の区切りがずれて違う行が同じになる（Gemini のコードレビュー No.2）。
       CSV は全部の行を同じ書き方で書き直す（区切り・引用符・改行を含む値だけを引用符で囲む） */
    const csv = tb.sep === ',', quote = v => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    return arr.map(l => {
      if (!l || /^===== /.test(l)) return l;
      const c = splitRow(l, tb.sep);
      if (c.length < 2) return l;
      let hit = false;
      for (const i of st.skipCols) if (i < c.length && c[i] !== '') { c[i] = ''; hit = true; }
      return csv ? c.map(quote).join(',') : hit ? c.join(tb.sep) : l;
    });
  }
  /* 変わった列の手がかり。返り値：'3列目「小麦」 B12: ○ → ●' のような文の配列 */
  function colClue(r) {
    const ta = tableSide(0), tbs = tableSide(1); if ((!ta && !tbs) || r.a < 0 || r.b < 0) return [];
    const A = L(0), B = L(1);
    const la = A[r.a], lb = B[r.b]; if (la === undefined || lb === undefined) return [];
    // 区切りは側ごとに見る（片側が Excel、もう片側が CSV の組でも列をそろえられる）
    const ca = splitRow(la, (ta || tbs).sep), cb = splitRow(lb, (tbs || ta).sep);
    if (ca.length !== cb.length || ca.length < 2) return [];   // 列の数が違う行は、どの列とも言えない
    const hdr = headerFor(0, r.a) || headerFor(1, r.b);
    const pa = S[0] && S[0].cellPos ? S[0].cellPos[r.a] : null;
    const out = [], norm = normalizer(opts());
    for (let i = 0; i < ca.length && out.length < 6; i++) {
      // 比較しない列と、比較条件（空白・大小文字・全角半角）で同じになるセルは、変わった列として挙げない
      // （「大文字・小文字を区別しない」でも xyz → XYZ の列が出ていた。テストケースのレビュー 2026-12-19）
      if (ca[i] === cb[i] || st.skipCols.has(i) || norm(ca[i]) === norm(cb[i])) continue;
      const nm = hdr && hdr[i] ? hdr[i].trim() : '';
      const addr = pa && pa.row ? `${colLetter(i)}${pa.row}` : '';
      const cut = x => { const v = (x || '').replace(/ ‹[^›]*›/g, '').trim(); return v.length > 22 ? v.slice(0, 22) + '…' : (v || '（空）'); };
      out.push(`${i + 1}列目${nm ? `「${nm}」` : ''}${addr ? ` ${addr}` : ''}: ${cut(ca[i])} → ${cut(cb[i])}`);
    }
    return out;
  }
  const short = (s, n = 70) => s.length > n ? s.slice(0, n) + '…' : s;
  function noteItemHtml(i) {
    const b = st.blocks[i], A = L(0), B = L(1), id = st.noteIds[i];
    // 見本に出すのは、まとまりの中で最初の（空行でない）行。「変更」の行なら左右を組のまま出し、長い行は変わった所の前後を出す。
    // 左の1行目と右の1行目を並べるだけだと、組になっていない行どうしが「変更前 → 変更後」に見える（行の追加＋別の行の変更、など）
    let k = b.r0; while (k < b.r1 - 1 && !((st.rows[k].a >= 0 && A[st.rows[k].a].trim()) || (st.rows[k].b >= 0 && B[st.rows[k].b].trim()))) k++;
    const r = st.rows[k], a = r.a >= 0 ? A[r.a] : null, bb = r.b >= 0 ? B[r.b] : null;
    let from = 0;
    if (a !== null && bb !== null) { while (from < a.length && from < bb.length && a[from] === bb[from]) from++; from = Math.max(0, from - 24); if (Math.max(a.length, bb.length) <= 70) from = 0; }
    const ex = s => (from ? '…' : '') + short(s.slice(from));
    let c = 0, d = 0, n = 0; for (let q = b.r0; q < b.r1; q++) { const t = st.rows[q].t; if (t === 'c') c++; else if (t === 'd') d++; else if (t === 'i') n++; }
    const rest = b.r1 - b.r0 - 1;
    /* 「ほか N 行」を押すと、そのまとまりの全行を出す。
       4回目・5回目の利用者レビューで、ゼネコンの積算・食品の品質保証・市役所の例規担当・
       旅行会社から「かたまりの先頭1〜2行しか出ないので、中の全行を見たい」と要望された。
       まとまりは 50 行ずつに区切っているので（Diff.splitBig）、全部出しても最大 50 行 */
    const open = st.ntOpen.has(i);
    const sum = [c ? `変更 ${fmtNum(c)}` : '', d ? `左のみ ${fmtNum(d)}` : '', n ? `右のみ ${fmtNum(n)}` : ''].filter(Boolean).join('・');
    const more = rest > 0
      ? `<button type="button" class="more" data-more="${i}" aria-expanded="${open}" title="${open ? '畳む' : 'このまとまりの全行を出す'}">`
        + `${open ? '▲ 畳む' : `▼ ほか ${fmtNum(rest)} 行を出す`}<span class="muted">（このまとまり：${sum}）</span></button>`
      : '';
    // 全行を出すとき：まとまりの中の行を、画面と同じ印（−／＋）で並べる
    const allRows = () => {
      let h = '';
      for (let q = b.r0; q < b.r1; q++) {
        const rr = st.rows[q], la = rr.a >= 0 ? A[rr.a] : null, lb = rr.b >= 0 ? B[rr.b] : null;
        if (la === null && lb === null) continue;
        const hid = la !== null && lb !== null && looksSame(la, lb), f = x => hid ? oddHtml(short(x, 120)) : esc(short(x, 120));
        const ln = `<span class="nt-ln">${rr.a >= 0 ? rr.a + 1 : ''}${rr.a >= 0 && rr.b >= 0 ? '/' : ''}${rr.b >= 0 ? rr.b + 1 : ''}</span>`;
        if (la !== null) h += `<div class="del">${ln}− ${f(la)}</div>`;
        if (lb !== null) h += `<div class="add">${ln}＋ ${f(lb)}</div>`;
      }
      return h;
    };
    return `<div class="nt-item${i === st.cur ? ' cur' : ''}${st.noteCls[i] || ''}" data-b="${i}" tabindex="-1">` +
      `<div class="nt-h"><b>#${i + 1}</b> <span class="nt-k">${blockKind(b, i)}</span> <span class="muted">左 ${lineRange(b.a0, b.a1)}・右 ${lineRange(b.b0, b.b1)}</span></div>` +
      // 左右が見た目で同じになるとき（空白だけ・見えない文字だけの違い）は、記号と文字コードを出す
      // （そうしないと「変更」と書いてあるのに変更前・変更後が同じに見え、ツールの誤りを疑われる）
      `<div class="nt-pv">${open ? allRows() : (() => { const hid = a !== null && bb !== null && looksSame(ex(a), ex(bb)), f = s => hid ? oddHtml(s) : esc(s);
        return `${a !== null ? `<div class="del">− ${f(ex(a))}</div>` : ''}${bb !== null ? `<div class="add">＋ ${f(ex(bb))}</div>` : ''}`; })()}`
        // 表（Excel・CSV・TSV）では、変わった列の名前とセル番地を添える
        + (() => { const cc = r.t === 'c' ? colClue(r) : []; return cc.length ? `<div class="tb-clue">${cc.map(x => esc(x)).join('<br>')}</div>` : ''; })()
        // 移動したかたまりは、行き先（または出どころ）を出し、押すとその相手へ移る
        + (() => { const ml = moveLabel(i); const m = moveOf(i);
          return ml ? `<button type="button" class="mv-clue" data-mv="${m.to}" title="移動の相手の差分へ移る">⇄ ${esc(ml)}</button>` : ''; })()
        + `${more}</div>` +
      `<div class="nt-sum">${Notes.chip(id)}</div></div>`;
  }
  function noteCounts() {
    const o = Notes.all(), ids = st.noteIds; let ok = 0, ask = 0, c = 0;
    for (const id of ids) { const v = o[id]; if (!v) continue; if (v.st === 'ok') ok++; else if (v.st === 'ask') ask++; if (v.text) c++; }
    return `<b>変更点 ${ids.length} 箇所</b><span class="nt-chip st-ok">確認済 ${ok}</span><span class="nt-chip st-ask">要確認 ${ask}</span><span class="muted">コメント ${c}</span>`;
  }
  function notesHead() {
    return `<div class="nt-top"><span class="nt-counts">${noteCounts()}</span>` +
      `<span class="grow"></span><button type="button" id="ntCsv" title="変更点の一覧（確認・コメント付き）をCSVに出力"><i data-i="sheet"></i>CSV</button>` +
      // 一覧そのものにも閉じるボタンを置く（ツールバーの「変更点」に戻らなくても閉じられるように。外部の確かめ 2026-12-16）
      `<button type="button" id="ntClose" class="nt-close" title="変更点の一覧を閉じる" aria-label="変更点の一覧を閉じる"><i data-i="x"></i></button></div>` +
      `<div class="nt-hint muted">変更箇所を選ぶと、ここで「確認済・要確認」とひとことを付けられます。レポートにも載ります。</div>`;
  }
  const EOL_ID = 't:eol:0';
  function eolItem() {
    const nn = noNLSide(); if (nn < 0) return '';
    return `<div class="nt-item nt-eol${Notes.get(EOL_ID) ? (Notes.get(EOL_ID).st === 'ok' ? ' nt-ok' : Notes.get(EOL_ID).st === 'ask' ? ' nt-ask' : ' nt-c') : ''}" data-b="eol"><div class="nt-h"><b>末尾</b> 末尾の改行 <span class="muted">${nn ? '右' : '左'}は改行なしで終わる</span></div><div class="nt-hint2 muted">行の差分ではないため、差分の件数には数えません</div></div>`;
  }
  function renderNotes() {
    if (!notesOn()) return;
    if (!S[0] || !S[1]) { ntPanel.innerHTML = '<div class="nt-empty muted">左右にファイルを読み込むと、差分ごとにコメントを付けられます</div>'; return; }
    const n = st.blocks.length, eol = eolItem();
    ntPanel.innerHTML = notesHead() + `<div class="nt-list">${n ? Array.from({ length: n }, (_, i) => noteItemHtml(i)).join('') : (eol ? '' : '<div class="nt-empty muted">違いはありません</div>')}${eol}</div>`;
    $('#ntCsv', ntPanel).onclick = exportNotesCsv;
    $('#ntClose', ntPanel).onclick = () => { setNotes(false); const b = $('#tNotes'); if (b.offsetParent) b.focus(); };
    const ei = $('.nt-eol', ntPanel);
    if (ei) ei.appendChild(Notes.editor(EOL_ID, `末尾の改行（${noNLSide() ? '右' : '左'}は改行なし）`)); // 1つだけなので、入力欄は常に出しておく
    st.noteCur = -2; notesCur();
  }
  // 選んでいる差分の行に入力欄を出す
  function notesCur() {
    st.noteCur = st.cur;
    const list = $('.nt-list', ntPanel); if (!list) return;
    $$('.nt-item.cur', list).forEach(el => { el.classList.remove('cur'); const ed = $('.nt-ed', el); if (ed) ed.remove(); });
    const it = $(`.nt-item[data-b="${st.cur}"]`, list); if (!it) return;
    it.classList.add('cur');
    {
      const b2 = st.blocks[st.cur];
      let cc = [];
      for (let q = b2.r0; q < b2.r1 && !cc.length; q++) if (st.rows[q].t === 'c') cc = colClue(st.rows[q]);
      it.appendChild(Notes.editor(st.noteIds[st.cur], blockLabel(st.cur) + (cc.length ? `　${cc[0]}` : '')));
    }
    const lr = list.getBoundingClientRect(), ir = it.getBoundingClientRect();
    if (ir.top < lr.top || ir.bottom > lr.bottom) it.scrollIntoView({ block: 'nearest' });
  }
  ntPanel.addEventListener('click', e => {
    // 移動の相手へ移る
    const mv = e.target.closest('[data-mv]');
    if (mv) { e.stopPropagation(); go(+mv.dataset.mv); return; }
    // 「ほか N 行を出す」の開閉（差分の選択より先に処理する）
    const mb = e.target.closest('[data-more]');
    if (mb) {
      e.stopPropagation();
      const k = +mb.dataset.more;
      if (st.ntOpen.has(k)) st.ntOpen.delete(k); else st.ntOpen.add(k);
      renderNotes(); notesCur();
      const el = $(`.nt-item[data-b="${k}"] [data-more]`, ntPanel); if (el) el.focus();
      return;
    }
    const it = e.target.closest('.nt-item'); if (!it || e.target.closest('.nt-ed') || it.dataset.b === 'eol') return;
    go(+it.dataset.b);
  });
  Notes.on(id => {
    noteClasses();
    if (notesOn()) {
      const cnt = $('.nt-counts', ntPanel); if (cnt) cnt.innerHTML = noteCounts(); // ボタンは作り直さない（入力欄から移るクリックを失わないように）
      const i = id ? st.noteIds.indexOf(id) : -1;
      if (i >= 0) { const it = $(`.nt-item[data-b="${i}"]`, ntPanel); if (it) { it.className = `nt-item${i === st.cur ? ' cur' : ''}${st.noteCls[i] || ''}`; $('.nt-sum', it).innerHTML = Notes.chip(id); } }
      else if (!id) renderNotes();
    }
    if (App.tab === 'text') { st.wrapDirty = true; render(); }
  });
  function setNotes(on) {
    $('#diffwrap').classList.toggle('notes-on', on); store.set('tvNotes', on);
    $('#tNotes').classList.toggle('on', on); $('#tNotes').setAttribute('aria-pressed', on);
    if (on) renderNotes();
    measureChar(); sizeSpacers(); render();
  }
  $('#tNotes').onclick = () => setNotes(!notesOn());
  function noteRows() {
    const A = L(0), B = L(1), o = Notes.all();
    const rows = st.blocks.map((b, i) => {
      const v = o[st.noteIds[i]] || {};
      return { no: i + 1, blkIdx: i, kind: blockKind(b, i) + (moveLabel(i) ? `（${moveLabel(i).replace(/^移動/, '').replace(/^（|）$/g, '')}）`.replace('（）', '') : ''), left: lineRange(b.a0, b.a1), right: lineRange(b.b0, b.b1), before: A.slice(b.a0, b.a1).join('\n'), after: B.slice(b.b0, b.b1).join('\n'), st: v.st || '', text: v.text || '', by: v.by || '', at: v.at || 0 };
    });
    // 末尾の改行の有無の違いも、変更点の1つとして一覧の最後に載せる（差分の件数には数えない）
    const nn = noNLSide();
    if (nn >= 0) {
      const v = o[EOL_ID] || {};
      rows.push({ no: '末尾', blkIdx: -1, kind: '末尾の改行', left: nn === 0 ? '改行なし' : '改行あり', right: nn === 1 ? '改行なし' : '改行あり', before: '', after: '', st: v.st || '', text: v.text || '', by: v.by || '', at: v.at || 0 });
    }
    return rows;
  }
  function exportNotesCsv() {
    if (!S[0] || !S[1]) return toast('左右にファイルを読み込んでください');
    const cut = t => t.length > 2000 ? t.slice(0, 2000) + '…' : t;
    Notes.downloadCsv(`変更点一覧_${baseName(S[0].name)}.csv`, ['番号', '種類', '左の行', '右の行', '変更前（左）', '変更後（右）', '確認', 'コメント', '記入者', '記入日時'],
      noteRows().map(r => [r.no, r.kind, r.left, r.right, cut(r.before), cut(r.after), Notes.stateName(r.st), r.text, r.by, r.at ? fmtDate(r.at) : '']));
  }

  /* ---- status ---- */
  // 最初に違うバイトの位置（同一なら -1。長さが違えば短い方の長さ以下のどこか）
  function firstByteDiff(a, b) {
    if (!a || !b) return 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
    return a.length === b.length ? -1 : n;
  }
  function sideInfo(s) {
    if (!s) return '—';
    if (s.kind === 'pdf') return s.noTextLayer ? `PDF ${s.pageCount}ページ・文字情報なし（スキャン）` : `PDF ${s.pageCount}ページ・抽出 ${fmtNum(s.lines.length)}行`;
    if (s.noText) return '画像';
    if (/^(docx|xlsx|pptx)$/.test(s.kind)) return `${s.kind.toUpperCase()}・抽出 ${fmtNum(s.lines.length)}行${s.tracked ? '・変更履歴あり（承諾した状態で比較）' : ''}`;
    // 改行が1つもないファイル（1行だけ・空）に「CRLF」と出さない
    const noEol = s.lines.length <= 1 && !s.finalNL;
    return `${fmtNum(s.lines.length)}行・${Enc.NAMES[s.enc] || s.enc}・${noEol ? '改行なし' : (Enc.EOLNAME[s.eol] || '') + (s.mixed ? '(混在)' : '')}`;
  }
  function status() {
    const n = st.blocks.length;
    let msg;
    const vis = [0, 1].filter(i => App.visualOnly(S[i]));
    /* 1行が数百万文字あると、ブラウザが扱える幅（Chrome は 33,554,432px）を超え、
       その先は横スクロールしても出せない（検索は「1/1件」と言うのに画面は真っ白になる）。
       折り返して表示すれば読めるので、そのことを知らせる（4回目のレビューで R19・R20 が報告） */
    const wideMsg = st.wideOver && !Settings.get('wrap')
      ? '<span style="color:#b45309">　※ 1行が長すぎて、画面の右端より先は横スクロールでは出せません。「設定」の「長い行を折り返して表示する」を入れてください</span>' : '';
    if (!S[0] || !S[1]) msg = `<span>${S[0] || S[1] ? `${S[0] ? '右' : '左'}にもファイルを読み込むと比較します（いまは${S[0] ? '左' : '右'}だけを表示しています）` : '左右にファイルを読み込むと比較します'}</span>`;
    else if (vis.length) msg = `<b style="color:#b45309">⚠ ${vis.map(i => (i ? '右' : '左')).join('と')}は文字情報のない画像（スキャン）のため、テキストでは比較できません</b><button id="goOverlay" style="padding:1px 8px">重ね合わせ比較で確認</button>`;
    else if (!n) {
      const o = opts();
      /* 比較から外した行（ヘッダー・フッター）や列があるなら、「テキスト内容は同一」とは言えない。
         外したところに違いがあっても、このツールは見ていない。版名だけが違う2つの文書で
         「✓ テキスト内容は同一です」と出てしまっていた */
      const hfn = hfCount(), ncol = st.skipCols.size;
      const ignored = o.ws !== 'none' || o.ignoreCase || o.blank || o.zen || !!hfn || !!ncol;
      const diffAt = firstByteDiff(S[0].bytes, S[1].bytes), same = diffAt < 0;
      if (!same && (S[0].kind === 'binary' || S[1].kind === 'binary')) {
        // バイナリの表示は先頭だけなので、表示上の差がなくても中身が違えば「同一」とは言わない
        msg = `<b style="color:#b45309">⚠ バイナリの内容が異なります</b><span>最初の違い：オフセット 0x${diffAt.toString(16).toUpperCase()}（${fmtNum(diffAt)}）。表示は先頭 ${fmtSize(Enc.DUMP_MAX)} のみです</span>`;
      } else {
      msg = `<b style="color:#21752f">✓ ${same ? '完全に同一です' : (ignored ? '比較条件の範囲で同一です' : 'テキスト内容は同一です')}</b>`;
      // 何を外したせいで「条件の範囲で」なのかを書く（外したことに気づかないと、見落としになる）
      if (hfn) msg += `<span title="ページの端にあって毎ページ繰り返される行です。［比較条件］の「ヘッダー・フッター」で戻せます">（ヘッダー・フッターの ${fmtNum(hfn)} 行は、比較から外しています）</span>`;
      if (ncol) msg += `<span title="［比較条件］の「比較しない列」で選んだ列です">（${ncol} 列を比較から外しています）</span>`;
      if (!same && !ignored && S[0].kind === S[1].kind && S[0].kind === 'text' && (S[0].enc !== S[1].enc || S[0].eol !== S[1].eol || !!S[0].mixed !== !!S[1].mixed)) msg += `<span>（文字コードまたは改行コードが異なります${S[0].mixed || S[1].mixed ? `。${[0, 1].filter(i => S[i].mixed).map(i => i ? '右' : '左').join('・')}は改行コードが混在しています` : ''}）</span>`;
      if (!same && shifted()) msg += `<span>（数式の参照の番号だけがずれている ${fmtNum(shifted())} 行は、同じとして扱っています）</span>`;
      const nn = noNLSide();
      if (!same && nn >= 0) msg += `<span>（末尾の改行の有無が異なります：${nn ? '右' : '左'}は改行なしで終わる）</span>`;
      }
    } else {
      let dl = 0, il = 0, cl = 0;
      for (const r of st.rows) { if (r.t === 'c') cl++; else if (r.t === 'd') dl++; else if (r.t === 'i') il++; }
      msg = `変更箇所 <b>${st.cur >= 0 ? st.cur + 1 : '-'} / ${n}</b><span>変更 ${fmtNum(cl)}行・左のみ ${fmtNum(dl)}行・右のみ ${fmtNum(il)}行</span>`;
      // 移動したかたまりの数（出どころと行き先で2つになるので、組の数にする）
      const nmv = st.moves ? st.moves.size / 2 : 0;
      if (nmv >= 1) msg += `<span title="消えて増えたのではなく、同じ中身が別の場所へ動いたものです。一覧の「⇄ 移動」で相手へ移れます">（うち移動 ${fmtNum(nmv)} 組）</span>`;
      if (shifted()) msg += `<span title="行を足した・消したために、数式の参照の番号（=C5 → =C6 など）だけがずれている行です">（数式の番号ずれだけの ${fmtNum(shifted())} 行は、変更に数えていません）</span>`;
      if (st.skipCols.size) msg += `<span title="［比較条件］の「比較しない列」で選んだ列です。表示はそのままで、比較のときだけ外しています">（${st.skipCols.size} 列を比較から外しています）</span>`;
      if (hfCount()) msg += `<span title="ページの端にあって毎ページ繰り返される行（版名・ページ番号・部署名など）です。行の対応付けからも外しているので、差分の箇所には数えません。［比較条件］の「ヘッダー・フッター」で戻せます">（ヘッダー・フッターの ${fmtNum(hfCount())} 行は、比較から外しています）</span>`;
      /* 外していないときでも、差分の多くがヘッダー・フッターなら知らせる（この機能は6人から要望されたもので、
         既定は「比較する」のままにしているため、気づかないと使われない） */
      else { const h = hfDiffRows(); if (h.n >= 5 && h.n * 5 >= h.tot) msg += `<span style="color:#b45309" title="版名・ページ番号・部署名のように毎ページ繰り返される行です">※ 違う ${fmtNum(h.tot)} 行のうち ${fmtNum(h.n)} 行はヘッダー・フッターです <button type="button" id="hfOnBtn" class="mini">ヘッダー・フッターを外す</button></span>`; }
      const nn = noNLSide();
      if (nn >= 0) msg += `<span style="color:#b45309">（末尾の改行の有無も異なります：${nn ? '右' : '左'}は改行なしで終わる）</span>`;
      if ([0, 1].some(i => S[i].kind === 'binary' && S[i].bytes && S[i].bytes.length > Enc.DUMP_MAX)) msg += `<span>（バイナリは先頭 ${fmtSize(Enc.DUMP_MAX)} だけを表示・比較しています。それより後ろの違いは数に含みません）</span>`;
    }
    $('#textStatus').innerHTML = `${msg}${wideMsg}${opts().pos ? '<span style="color:#b45309">　※ 同じ行番号どうしで比較しています（行のずれは合わせていません）</span>' : ''}<span class="grow"></span><span>左: ${esc(sideInfo(S[0]))}</span><span>右: ${esc(sideInfo(S[1]))}</span>`;
    const go = $('#goOverlay'); if (go) go.onclick = () => App.setTab('overlay');
    // その場で外せるようにする（読んでから［比較条件］を探しに行く手間をなくす。デザインレビュー 2026-12-19）
    const hb = $('#hfOnBtn'); if (hb) hb.onclick = () => { $('#oHf').value = 'auto'; Settings.set('hfSkip', 'auto'); toast('ヘッダー・フッターを自動で見つけて外しました（［比較条件］で戻せます）'); };
  }

  /* ---- export ---- */
  function exactRows() {
    const A = L(0), B = L(1), ids = new Map();
    const idOf = s => { let v = ids.get(s); if (v === undefined) { v = ids.size; ids.set(s, v); } return v; };
    const ia = Int32Array.from(A, idOf), ib = Int32Array.from(B, idOf);
    return Diff.buildRows(Diff.seq(ia, ib), A, B).rows;
  }
  /* パッチの見出しに書くファイル名。日本語など、ASCII の印字できる文字以外を含む名前は、git と同じ引用形式（"…" で囲み、UTF-8 のバイトを8進で書く）にする。
     パッチの本文を Shift_JIS などで出すと、名前までその文字コードになり、git apply・patch が UTF-8 の名前のファイルを見つけられないため */
  function gitName(p) {
    if (!/[^\x20-\x7e]|["\\]/.test(p)) return p;
    const ESC = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r', 34: '"', 92: '\\' };
    let out = '"';
    for (const b of new TextEncoder().encode(p)) out += ESC[b] ? '\\' + ESC[b] : b < 0x20 || b >= 0x7f ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b);
    return out + '"';
  }
  /* unified diff（git形式）。各ファイルの改行コード・末尾改行の有無・文字コードを保つ */
  function unified() {
    const A = L(0), B = L(1), R = exactRows().slice(), ctx = 3;
    const sa = S[0], sb = S[1];
    const eolA = (sa && sa.eol) || '\n', eolB = (sb && sb.eol) || '\n';
    const nlA = !sa || sa.finalNL !== false, nlB = !sb || sb.finalNL !== false;
    // 一致行でも、片側だけ「改行のない最終行」なら行末が違うので、変更として扱う
    // （最終行が反対側では途中の行になる場合も含む。文脈行にすると git apply の結果が壊れる）
    const noEolA = i => i === A.length - 1 && !nlA, noEolB = i => i === B.length - 1 && !nlB;
    for (let i = 0; i < R.length; i++) {
      const x = R[i];
      if (x.t === 'e' && noEolA(x.a) !== noEolB(x.b)) R[i] = { ...x, t: 'c' };
    }
    // フォルダ比較の一覧から開いたファイルは、フォルダからの相対パスで書く（フォルダの直下で git apply / patch -p1 を実行すれば当たる）
    const name = sa ? sa.rel || sa.name : 'file';
    const na = gitName('a/' + name), nb = gitName('b/' + name), tab = na[0] !== '"' && name.includes(' ') ? '\t' : ''; // 空白を含む名前は、行末にタブを付ける（git と同じ。GNU patch が名前の終わりを読み違えない）
    const out = [`diff --git ${na} ${nb}`, `--- ${na}${tab}`, `+++ ${nb}${tab}`].map(l => l + '\n');
    const NONL = '\\ No newline at end of file\n';
    const lineA = (pre, i) => pre + A[i] + (i === A.length - 1 && !nlA ? '\n' + NONL : eolA === '\n' ? '\n' : eolA);
    const lineB = (pre, i) => pre + B[i] + (i === B.length - 1 && !nlB ? '\n' + NONL : eolB === '\n' ? '\n' : eolB);
    const aBefore = new Int32Array(R.length + 1), bBefore = new Int32Array(R.length + 1);
    for (let i = 0; i < R.length; i++) { aBefore[i + 1] = aBefore[i] + (R[i].a >= 0); bBefore[i + 1] = bBefore[i] + (R[i].b >= 0); }
    const chg = r => r.t !== 'e';
    let i = 0, hunks = 0;
    while (i < R.length) {
      if (!chg(R[i])) { i++; continue; }
      const start = Math.max(0, i - ctx);
      let j = i;
      for (; ;) {
        while (j < R.length && chg(R[j])) j++;
        let k = j; while (k < R.length && !chg(R[k]) && k - j <= 2 * ctx) k++;
        if (k < R.length && chg(R[k]) && k - j <= 2 * ctx) { j = k; continue; }
        break;
      }
      const stop = Math.min(R.length, j + ctx);
      const body = []; let dels = [], ins = [], ac = 0, bc = 0;
      // 配列を push(...配列) で展開すると、要素が数万を超えたときに引数の数の上限に当たって失敗する
      // （4回目のレビューで、12万行のファイルのパッチ出力が、通知もエラーもなく何も出なかった。R10 が報告）
      const flush = () => { for (const x of dels) body.push(x); for (const x of ins) body.push(x); dels = []; ins = []; };
      for (let r = start; r < stop; r++) {
        const x = R[r];
        if (x.t === 'e') { flush(); body.push(lineA(' ', x.a)); ac++; bc++; }
        else { if (x.a >= 0) { dels.push(lineA('-', x.a)); ac++; } if (x.b >= 0) { ins.push(lineB('+', x.b)); bc++; } }
      }
      flush();
      const as = ac ? aBefore[start] + 1 : aBefore[start], bs = bc ? bBefore[start] + 1 : bBefore[start];
      out.push(`@@ -${as},${ac} +${bs},${bc} @@\n`); for (const x of body) out.push(x);
      hunks++; i = stop;
    }
    if (!hunks) return null;
    return out.join('');
  }
  function exportPatch() {
    if (!S[0] || !S[1]) return toast('左右にファイルを読み込んでください');
    let p;
    // 失敗したときに、何も起きないまま終わらせない（4回目のレビューで、12万行のファイルで
    // 通知もエラーもなく、ダウンロードも始まらなかったと R10 が報告）
    try { p = unified(); } catch (e) { console.error(e); return toast(`パッチを作れませんでした（${e && e.name || 'エラー'}）。ファイルが大きすぎる可能性があります`, true, 9000); }
    if (!p) return toast('違いがないため出力するものはありません');
    // 両方が同じ日本語の文字コードなら、その文字コードで書き出す（元ファイルに当てられるように）
    const e0 = S[0].kind === 'text' ? S[0].enc : 'utf-8', e1 = S[1].kind === 'text' ? S[1].enc : 'utf-8';
    let enc = e0 === e1 && /^(shift_jis|euc-jp|iso-2022-jp)$/.test(e0) ? e0 : 'utf-8';
    let bytes = Enc.encode(p, enc).bytes;
    download(`${baseName(S[0].name)}.diff`, bytes, 'text/plain');
    const extracted = S[0].kind !== 'text' || S[1].kind !== 'text';
    // 元のファイルに当てられるのは、左右が同じ文字コード（UTF-8・Shift_JIS・EUC-JP・JIS）のテキストどうしのときだけ
    const base = e => e === 'utf-8-bom' ? 'utf-8' : e, applicable = !extracted && base(e0) === base(e1) && /^(utf-8|shift_jis|euc-jp|iso-2022-jp)$/.test(base(e0));
    toast(extracted ? '取り出した文字の差分を出力しました（差分の記録用です。Word・Excel・PDF などの元のファイルには当てられません）'
      : !applicable ? `差分を UTF-8 で出力しました（差分の記録用です）。${/^utf-16/.test(e0) || /^utf-16/.test(e1) ? 'UTF-16 のファイルには' : '左右の文字コードが違うため、元のファイルには'}、そのままでは当てられません`
        : `パッチを出力しました（git形式・${Enc.NAMES[enc]}）。適用: ${S[0].rel ? 'フォルダの直下で ' : ''}git apply / patch -p1`, false, applicable ? undefined : 9000);
    /* パッチは、画面の表示（比較条件）に関わらず、いつも本当の差分から作る（そうしないと git apply で当たらない）。
       「行のずれを合わせない」がオンのときは画面と中身が食い違うので、そのことを知らせる */
    if (opts().pos) toast('パッチは元のファイルに当てられるよう、行のずれを合わせた差分で作っています', false, 9000);
  }
  /* レポートの大きさの見込み（MB）。1行あたり、左右の文字数＋タグの分をざっと見込む */
  function estReportMB() {
    const A = L(0), B = L(1), n = Math.max(A.length, B.length);
    const sample = Math.min(n, 300); let len = 0;
    for (let i = 0; i < sample; i++) len += (A[i] || '').length + (B[i] || '').length;
    return (n * (len / Math.max(1, sample) + 120)) / 1e6;
  }
  const bigReport = () => estReportMB() > 8;
  async function exportReport() {
    if (!S[0] || !S[1]) return toast('左右にファイルを読み込んでください');
    const o = await Report.options('text', 'テキスト比較のレポート', '出力する内容を選んでください。',
      [{ k: 'range', label: '載せる行', type: 'radio', def: bigReport() ? 'ctx' : 'view',
        choices: [['view', '画面と同じ（「違う行だけ表示」の設定に従う）'], ['all', 'すべての行'], ['ctx', '違う行と前後3行だけ']],
        // 行数が多いと、すべての行を載せたレポートは数十MBになり、開くのに何分もかかる（4回目のレビューで4人が報告）
        note: bigReport() ? `行数が多いので「差分と前後3行だけ」を選んでいます（すべての行にすると、およそ ${fmtNum(Math.round(estReportMB()))}MB になります）` : '' },
        { k: 'layout', label: '並べ方', type: 'radio', def: 'side', choices: [['side', '左右に並べる'], ['unified', '一列（変更前→変更後の順）']] },
        { k: 'files', label: 'ファイル情報（SHA-256）', type: 'check', def: true },
        { k: 'cond', label: '比較条件と凡例', type: 'check', def: true },
        { k: 'notes', label: '変更点の一覧（確認・コメント）', type: 'check', def: true },
        // 一覧は1まとまり6行までにしていた。4回目・5回目で4人から「7行目以降が落ちる」と要望された
        { k: 'notesFull', label: '一覧にまとまりの全行を載せる', type: 'check', def: false }],
      [{ label: '出力', value: 'ok', primary: true }]);
    if (!o) return;
    const A = L(0), B = L(1);
    // 差分のまとまりの最初の行に、変更点の番号（#3）を付ける（変更点の一覧と見比べられるように）
    const firstRow = new Map(st.blocks.map((b, i) => [b.r0, i]));
    const bno = e => o.notes && firstRow.has(e) ? `<span class="bn">#${firstRow.get(e) + 1}</span>` : '';
    const MARK = { c: '＊', d: '−', i: '＋', w: '' };
    // 載せる行：画面の表示上の行／すべての行／差分と前後3行（それ以外は「n 行省略」にまとめる）
    let items;
    if (o.range === 'view') items = st.view;
    else if (o.range === 'all') items = st.rows.map((_, i) => i);
    else {
      const keep = new Uint8Array(st.rows.length);
      st.rows.forEach((r, i) => { if (r.t !== 'e') for (let j = Math.max(0, i - 3); j <= Math.min(st.rows.length - 1, i + 3); j++) keep[j] = 1; });
      items = []; let from = -1;
      for (let i = 0; i <= st.rows.length; i++) {
        if (i < st.rows.length && !keep[i]) { if (from < 0) from = i; continue; }
        if (from >= 0) { items.push({ fold: true, from, to: i }); from = -1; }
        if (i < st.rows.length) items.push(i);
      }
    }
    const uni = o.layout === 'unified';
    let body = '';
    for (const e of items) {
      if (typeof e === 'object') { body += `<tr class="fold"><td colspan="${uni ? 4 : 4}">… ${e.to - e.from} 行省略 …</td></tr>`; continue; }
      const r = st.rows[e];
      if (uni) {
        // 一列：一致は1行、変更は変更前（−）と変更後（＋）の2行
        const line = (side, li, mk, cls) => `<tr><td class="ln">${side === 0 ? bno(e) : ''}${side === 0 || mk === '' ? li + 1 : ''}</td><td class="ln">${side === 1 || mk === '' ? (mk === '' ? r.b : li) + 1 : ''}</td><td class="mk">${mk}</td><td class="${cls}${hfAt(side, li) ? ' hfr' : ''}">${hfAt(side, li) ? '<span class="hfm">H/F</span>' : ''}${r.t === 'c' ? inlineHtml(r, side) : esc((side ? B : A)[li])}</td></tr>`;
        if (r.t === 'e') body += line(0, r.a, '', '');
        else { if (r.a >= 0) body += line(0, r.a, '−', `t-${r.t === 'w' ? 'w' : r.t === 'c' ? 'c' : 'd'} s0`); if (r.b >= 0) body += line(1, r.b, '＋', `t-${r.t === 'w' ? 'w' : r.t === 'c' ? 'c' : 'i'} s1`); }
        continue;
      }
      // ヘッダー・フッターとして比較から外した行は、薄く表示して H/F の印を付ける（画面と同じ扱い。付けると書いていたのに付いていなかった）
      const cell = (side, li) => li < 0 ? `<td class="ln">${side ? '' : bno(e)}</td><td class="pad"></td>` :
        `<td class="ln">${side ? '' : bno(e)}${r.t !== 'e' ? `<b>${MARK[r.t]}</b>` : ''}${li + 1}</td><td class="t-${r.t} s${side}${hfAt(side, li) ? ' hfr' : ''}">${hfAt(side, li) ? '<span class="hfm">H/F</span>' : ''}${r.t === 'c' ? inlineHtml(r, side) : esc((side ? B : A)[li])}</td>`;
      body += `<tr>${cell(0, r.a)}${cell(1, r.b)}</tr>`;
    }
    let cl = 0, dl = 0, il = 0; for (const r of st.rows) { if (r.t === 'c') cl++; else if (r.t === 'd') dl++; else if (r.t === 'i') il++; }
    const co = opts();
    const HFCOND = { auto: 'ヘッダー・フッターを自動で見つけて比較から外す', mm: `ヘッダー・フッターを上端 ${Settings.get('hfTop')}mm・下端 ${Settings.get('hfBottom')}mm${+Settings.get('hfLeft') ? `・左端 ${Settings.get('hfLeft')}mm` : ''}${+Settings.get('hfRight') ? `・右端 ${Settings.get('hfRight')}mm` : ''} で比較から外す` };
    const cond = [co.ws === 'change' ? '空白の量を無視' : co.ws === 'all' ? '空白を無視' : '', co.ignoreCase ? '大小文字無視' : '', co.blank ? '空行無視' : '', co.zen ? '全角半角無視' : '', co.pos ? '行のずれを合わせない（同じ行番号どうし）' : '', (co.pos ? '' : HFCOND[co.hf]) || '', st.skipCols.size ? `比較しない列 ${[...st.skipCols].sort((x, y) => x - y).map(i => `${i + 1}列目`).join('・')}` : '', co.fold ? '違う行だけ表示' : ''].filter(Boolean).join('、') || 'なし（完全一致で比較）';
    const [h0, h1] = o.files ? await Promise.all([Report.sha256(S[0].bytes), Report.sha256(S[1].bytes)]) : ['', ''];
    // 画面の状態表示に出していることのうち、受け取った人が知らないと読み違えるもの
    const extra = [];
    for (const i of [0, 1]) if (S[i].tracked) extra.push(`${i ? '右' : '左'}の文書には変更履歴が残っています（挿入 ${S[i].tracked.ins}・削除 ${S[i].tracked.del}）。変更をすべて承諾した状態の文字で比較しています`);
    if (!st.blocks.length) {
      const sameBytes = firstByteDiff(S[0].bytes, S[1].bytes) < 0, t = i => `${i ? '右' : '左'} ${Enc.NAMES[S[i].enc] || S[i].enc}・${S[i].mixed ? '改行コード混在' : Enc.EOLNAME[S[i].eol] || ''}`;
      extra.push(sameBytes ? '左右のファイルは完全に同一です' : '文字の内容は同じです' + (S[0].kind === 'text' && S[1].kind === 'text' && (S[0].enc !== S[1].enc || S[0].eol !== S[1].eol || !!S[0].mixed !== !!S[1].mixed) ? `（文字コードまたは改行コードが異なります：${t(0)}／${t(1)}）` : '（ファイルとしては同一ではありません）'));
    }
    if (shifted()) extra.push(`数式の参照の番号だけがずれている ${fmtNum(shifted())} 行は、変更に数えていません`);
    if (hfCount()) extra.push(`ヘッダー・フッターの ${fmtNum(hfCount())} 行は、比較から外しています（ページの端にあって毎ページ繰り返される行です。レポートには薄く表示し、H/F の印を付けています）`);
    const lnW = o.notes ? 96 : 62;
    const info = (s, h) => !o.files ? esc(s.name) : `${esc(s.name)}<br><span class="sub">${s.size ? fmtSize(s.size) + '・' : ''}更新 ${fmtDate(s.mtime)}${s.kind === 'text' ? '・' + (Enc.NAMES[s.enc] || s.enc) + '・' + (Enc.EOLNAME[s.eol] || '') : ''}${h ? `<br>SHA-256: ${h}` : ''}</span>`;
    const css = `*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:"BIZ UDPGothic","Meiryo",sans-serif;margin:20px;color:#222}h1{font-size:18px;margin:0 0 8px}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-family:"BIZ UDGothic","MS Gothic",monospace;font-size:12.5px}
td{white-space:pre-wrap;overflow-wrap:anywhere;padding:1px 6px;vertical-align:top;border-bottom:1px solid #f0f0f0}
td.ln{width:${lnW}px;text-align:right;color:#999;background:#f7f7f7;white-space:nowrap;overflow-wrap:normal}td.ln b{color:#444;margin-right:4px}th{background:#eee;padding:6px;text-align:left;vertical-align:top;font-family:"BIZ UDPGothic","Meiryo",sans-serif;font-weight:600}
th .sub{font-weight:400;color:#666;font-size:11px;word-break:break-all}
.t-c.s0,.t-d{background:#ffebe9}.t-c.s1,.t-i{background:#ddf4ff}.t-w{background:#f6f6f2}.pad{background:#eee}
.s0 .cd{background:#ffb8b3;text-decoration:line-through;text-decoration-color:rgba(179,38,30,.55);text-decoration-thickness:1px}.wzw::before{content:"◊";color:#b45309;font-size:.75em}
.wzw::after,.cpc::after{content:attr(data-cp);font-family:sans-serif;font-size:9px;color:#b45309;vertical-align:super;margin:0 1px}.cpc{outline:1px dotted #b45309;border-radius:2px}
.wsc{position:relative;color:transparent}.wsc::before{position:absolute;left:0;top:0;color:#9aa5b1;font-size:.8em}.wsp::before{content:"·";left:.15em}.wzsp::before{content:"□"}.wtab::before{content:"→"}.s1 .cd{background:#a8d4ff;text-decoration:underline;text-decoration-color:#0550ae;text-underline-offset:2px}
.ipt{display:inline-block;width:0;height:1em;border-left:2px solid #0550ae;margin:0 1px;vertical-align:-.15em}.s1 .ipt{border-left-color:#b3261e}
.dnum{font-family:sans-serif;font-size:10.5px;color:#0b4a8f;background:#eaf4ff;border:1px solid #7fbcf5;border-radius:8px;padding:0 4px;margin:0 3px}
.colclue{margin-top:3px;font-size:11px;color:#2f4858;font-family:"BIZ UDPGothic","Meiryo",sans-serif}
td.hfr{opacity:.62}.hfm{font-family:sans-serif;font-size:9.5px;color:#6b5b3c;background:#f3eee1;border:1px solid #ddd2b4;border-radius:2px;padding:0 2px;margin-right:4px;vertical-align:.1em}
.wsc,.weol{color:#9aa5b1}
td.mk{text-align:center;color:#444;font-weight:700}
h2{font-family:"BIZ UDPGothic","Meiryo",sans-serif;font-size:15px;margin:18px 0 6px;padding-bottom:3px;border-bottom:2px solid #d0d7de}
table.nt{font-family:"BIZ UDPGothic","Meiryo",sans-serif;font-size:12px;margin-bottom:8px}table.nt td{white-space:normal;border-bottom:1px solid #e3e6ea;padding:3px 6px}
table.nt td.b{background:#fff3f2;font-family:"BIZ UDGothic","MS Gothic",monospace}table.nt td.a{background:#f0f7ff;font-family:"BIZ UDGothic","MS Gothic",monospace}
table.nt .ok{color:#1b5e20;font-weight:700}table.nt .ask{color:#c2410c;font-weight:700}table.nt .none{color:#888}table.nt .by{color:#777;font-size:10.5px;margin-top:2px}
.bn{display:inline-block;background:#5b3cc4;color:#fff;border-radius:3px;padding:0 3px;font-size:10px;margin-right:3px;font-family:sans-serif}table.files{font-family:"BIZ UDPGothic","Meiryo",sans-serif;margin-bottom:10px}table.files th{width:40px}table.files td{white-space:normal}
tr.fold td{background:#eef3fb;color:#4c6a96;text-align:center;font-family:sans-serif}
.meta{color:#444;font-size:12.5px;margin-bottom:12px;line-height:1.7}.meta b{color:#222}
.legend span{display:inline-block;margin-right:14px}
@media print{body{margin:8mm}thead{display:table-header-group}tr{break-inside:avoid}}`;
    // 変更点の一覧（番号・場所・変更前→後・確認・コメント）
    const nrows = o.notes ? noteRows() : [];
    const nst = { ok: '<span class="ok">確認済</span>', ask: '<span class="ask">要確認</span>', '': '<span class="none">未確認</span>' };
    // 長いまとまりは先頭の6行まで（1行は200文字まで）。省いたときは、残りの行数を示す（下の「比較結果」には全部載る）
    /* 一覧の変更前・変更後。
       - 「違う行」を優先して載せる（先頭から6行だと、番号ずれの行ばかりで肝心の変更が落ちていた。R06 が報告）
       - 文字単位の印（取り消し線・下線）を付ける（一覧だけ印がなく、番号ずれと中身の変更が見分けられなかった。
         R01・R09・R13 が報告）
       - 空白だけ・見えない文字だけの違いは、記号と文字コードで見せる */
    const cutRows = (x, side) => {
      const rs = st.rows.filter(r => r.blk === x.blkIdx);
      if (!rs.length) return esc(side ? x.after : x.before);
      const chg = rs.filter(r => r.t !== 'e'), use = (chg.length ? chg : rs);
      /* 既定は1まとまり6行まで。行数の多い帳票で一覧が何十ページにもなるのを防ぐため。
         「一覧にまとまりの全行を載せる」を選ぶと全行を載せる（まとまりは最大50行） */
      const lim = o.notesFull ? use.length : 6;
      const show = use.slice(0, lim), rest = use.length - show.length;
      const one = r => {
        const li = side ? r.b : r.a; if (li < 0) return '';
        const line = L(side)[li];
        const txt = r.t === 'c' ? inlineHtml(r, side) : (looksSame(L(0)[r.a] || '', L(1)[r.b] || '') ? oddHtml(line) : esc(line));
        return (line.length > 200 ? txt.slice(0, 2000) + '…' : txt);
      };
      const body = show.map(one).filter(t => t !== '').join('<br>');
      return body + (rest > 0 ? `<br><span style="color:#777">…（ほか ${rest} 行）</span>` : '');
    };
    const nOk = nrows.filter(x => x.st === 'ok').length, nAsk = nrows.filter(x => x.st === 'ask').length;
    // 「全 n 箇所」は本文の差分の件数と合わせる。末尾の改行は差分に数えないので、別に書く
    const nEol = nrows.some(x => x.no === '末尾');
    const noteTable = !nrows.length ? '' : `<h2>変更点の一覧</h2><div class="meta">確認済 ${nOk}・要確認 ${nAsk}・未確認 ${nrows.length - nOk - nAsk}（全 ${st.blocks.length} 箇所${nEol ? ' ＋ 末尾の改行' : ''}）</div>` +
      `<table class="nt"><colgroup><col style="width:42px"><col style="width:64px"><col style="width:110px"><col><col><col style="width:62px"><col style="width:24%"></colgroup><thead><tr><th>番号</th><th>種類</th><th>行（左・右）</th><th>変更前（左）</th><th>変更後（右）</th><th>確認</th><th>コメント</th></tr></thead><tbody>` +
      nrows.map(x => `<tr><td>#${x.no}</td><td>${x.kind}</td><td>${x.left}<br>${x.right}${(() => {
        const b2 = st.blocks[x.blkIdx]; let cc = [];
        if (b2) for (let q = b2.r0; q < b2.r1 && !cc.length; q++) if (st.rows[q].t === 'c') cc = colClue(st.rows[q]);
        return cc.length ? `<div class="colclue">${cc.map(y => esc(y)).join('<br>')}</div>` : '';
      })()}</td><td class="b">${cutRows(x, 0)}</td><td class="a">${cutRows(x, 1)}</td><td>${nst[x.st]}</td><td>${esc(x.text).replace(/\n/g, '<br>')}${x.text && (x.by || x.at) ? `<div class="by">${esc(x.by)}${x.by ? '・' : ''}${x.at ? fmtDate(x.at) : ''}</div>` : ''}</td></tr>`).join('') + '</tbody></table><h2>比較結果</h2>';
    const html = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>比較レポート - ${esc(S[0].name)} / ${esc(S[1].name)}</title><style>${css}</style></head><body>
<h1>比較レポート</h1>
<div class="meta">作成日時: ${fmtDate(Date.now())}　<b>変更箇所 ${st.blocks.length}</b>（変更 ${cl} 行・左のみ ${dl} 行・右のみ ${il} 行）${noNLSide() >= 0 ? `　<b style="color:#b45309">末尾の改行の有無も異なります（${noNLSide() ? '右' : '左'}は改行なしで終わる）</b>` : ''}${extra.map(t => `<br>※ ${esc(t)}`).join('')}${o.cond ? `${extra.length ? '<br>' : '　'}比較条件: ${esc(cond)}<br>
<span class="legend">${uni ? '<span>− 変更前・左だけにある行（赤）</span><span>＋ 変更後・右だけにある行（青）</span><span>変わった文字：変更前＝取り消し線、変更後＝下線</span>' : '<span>＊ 変更（変更前＝赤・取り消し線、変更後＝青・下線）</span><span>− 左だけにある行（赤）</span><span>＋ 右だけにある行（青）</span>'}</span>` : ''}</div>
${noteTable}
${uni ? `<table class="files"><tr><th>左</th><td>${info(S[0], h0)}</td></tr><tr><th>右</th><td>${info(S[1], h1)}</td></tr></table>
<table><colgroup><col style="width:${lnW - 10}px"><col style="width:52px"><col style="width:22px"><col></colgroup><thead><tr><th>左</th><th>右</th><th></th><th>内容</th></tr></thead><tbody>${body}</tbody></table>`
: `<table><colgroup><col style="width:${lnW}px"><col><col style="width:${lnW}px"><col></colgroup>
<thead><tr><th colspan="2">左: ${info(S[0], h0)}</th><th colspan="2">右: ${info(S[1], h1)}</th></tr></thead><tbody>${body}</tbody></table>`}</body></html>`;
    download(`比較レポート_${baseName(S[0].name)}.html`, html, 'text/html;charset=utf-8');
    if (o.notes) Unsaved.clear(); // コメントを載せたレポートを出力したら、保存したものとして扱う
  }

  function activate() {
    if (store.get('tvNotes', false) !== notesOn()) setNotes(!!store.get('tvNotes', false));
    measureChar(); applyLayout(); if (st.dirty) compare(); else { sizeSpacers(); render(); }
    renderNotes();
  }
  function invalidate() {
    st.skipCols.clear(); st.hdrCache = new Map(); queueMicrotask(syncCols); st.dirty = true; if (App.tab === 'text') compare(); }

  /* ---- toolbar ---- */
  $('#tFirst').onclick = () => go(0);
  $('#tLast').onclick = () => go(st.blocks.length - 1);
  $('#tPrev').onclick = prev; $('#tNext').onclick = next;
  $('#tFind').onclick = find;
  $('#searchBox').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } else if (e.key === 'Escape') { st.hit = -1; render(); e.target.blur(); } });
  $('#searchBox').addEventListener('input', () => { st.hit = -1; });
  $('#tPatch').onclick = exportPatch; $('#tReport').onclick = exportReport;
  // 比較条件のうち、既定から変えている数をボタンに出す（たたんでいても条件が効いていることが分かるように）
  function markOpts() {
    const n = ($('#oWs').value !== 'none') + $('#oCase').checked + $('#oBlank').checked + $('#oZen').checked + $('#oPos').checked + (Settings.get('hfSkip') !== 'off') + (st.skipCols.size ? 1 : 0);
    $('#oBadge').hidden = !n; $('#oBadge').textContent = n;
    $('#oBadge').setAttribute('aria-label', `既定から変えている比較条件が ${n} 件あります`);
    /* 「空行を無視」は行をずらして合わせる条件なので、「行のずれを合わせない」とは両立しない。
       オンのときは押せなくし、理由を説明に出す */
    const pos = $('#oPos').checked, bl = $('#oBlank');
    bl.disabled = pos;
    const lb = bl.closest('label'); if (lb) { lb.classList.toggle('off', pos); lb.title = pos ? '「行のずれを合わせない」がオンのときは使えません（空行を無視するには、行をずらして合わせる必要があります）' : ''; }
  }
  for (const id of ['#oWs', '#oCase', '#oBlank', '#oZen', '#oPos']) $(id).addEventListener('change', () => { saveOpts(); markOpts(); compare(); });
  /* ヘッダー・フッター：テキスト比較の「比較条件」と重ね合わせの「検査範囲」で同じ設定を使う。
     どちらを変えても、もう一方のつまみと両方のタブの表示に反映する */
  function syncHf() {
    const m = Settings.get('hfSkip');
    $('#oHf').value = m; $('#oHfMm').hidden = m !== 'mm';
    $('#oHfTop').value = Settings.get('hfTop'); $('#oHfBottom').value = Settings.get('hfBottom');
    $('#oHfLeft').value = Settings.get('hfLeft'); $('#oHfRight').value = Settings.get('hfRight');
    const ovh = $('#ovHf'); if (ovh) ovh.value = m;
    markOpts();
  }
  $('#oColsBtn').addEventListener('click', colsDialog);
  $('#oHf').addEventListener('change', () => Settings.set('hfSkip', $('#oHf').value));
  // 「？」：ヘッダー・フッターの詳しい説明を開く・閉じる（常に出す説明は短くし、細かい点はここに入れる）
  $('#oHfHelp').addEventListener('click', e => { const tip = $('#oHfTip'), on = tip.hidden; tip.hidden = !on; e.currentTarget.setAttribute('aria-expanded', String(on)); });
  for (const [id, k] of [['#oHfTop', 'hfTop'], ['#oHfBottom', 'hfBottom'], ['#oHfLeft', 'hfLeft'], ['#oHfRight', 'hfRight']])
    $(id).addEventListener('change', () => Settings.set(k, Math.max(0, Math.min(100, +$(id).value || 0))));
  /* ヘッダー・フッターの設定は、行の対応付けだけに効く。invalidate() は「比較しない列」も捨ててしまい、
     さらに compare() を二度呼ぶので使わない（選んだ列が黙って元に戻り、元帳の比較が赤一色に戻っていた） */
  Settings.on(k => { if (k === 'hfSkip' || k === 'hfTop' || k === 'hfBottom' || k === 'hfLeft' || k === 'hfRight') { syncHf(); st.hfHint = undefined; st.dirty = true; if (App.tab === 'text') compare(true); } });
  queueMicrotask(() => { syncHf(); syncCols(); });
  // 前回の比較条件を戻してから数を出す（逆の順だと、起動した直後は条件が効いているのにバッジが出ず、差分を見落とす）
  loadOpts(); markOpts();
  $('#oFold').addEventListener('change', () => {
    saveOpts(); st.expanded.clear();
    const keepBlk = st.cur; buildView(); sizeSpacers(); st.cur = keepBlk;
    if (st.cur >= 0) { panes[0].scrollTop = 0; scrollToBlock(st.cur); }
    render();
  });
  Settings.on(k => {
    if (k === 'unit') for (const r of st.rows) r.cd = null;
    if (k === 'fontSize') { applyMetrics(); measureChar(); sizeSpacers(); }
    if (['unit', 'showWs', 'numDelta', 'wrap', 'fontSize'].includes(k)) { st.wrapDirty = true; if (App.tab === 'text') render(); }
  });

  return { compare, activate, invalidate, next, prev, go, find, status, render, st, noteRows, renderNotes };
})();
