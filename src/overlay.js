/* 重ね合わせ比較（画像差分） */
const OV = (() => {
  const view = $('#ovView');
  const st = {
    mode: 'diff', l: 0, r: 0, dx: 0, dy: 0, ang: 0, resF: 1, zoom: 'fit', regions: [], regIdx: -1, cache: new Map(), alignMsg: new Map(), notPaper: new Map(), pageChk: new Set(), tolUser: false,
    blink: 0, blinkOn: false, hand: false, dirty: true, out: null, base: null, cl: null, cr: null, scanning: false, gen: 0,
    align: new Map() // ページの組み合わせごとの位置合わせ量 "l:r" -> [dx, dy]
  };
  /* スキャン画像（画像ファイル・文字情報のないPDF）を含むか */
  /* 「紙を取り込んだもの」が含まれるか。ずれの許容（2px）・2段階のしきい値・自動の位置合わせは、これが真のときだけ。
     v1.5.14 までは「画像ファイルか、文字のない PDF」を一律スキャン扱いにしていたため、
     画面の取り込み・版下・ベクター図面でも 2px のずれを許してしまい、1px のずれ・小さな文字・色の違いを
     見落としていた（4回目のレビューで R02・R07・R10・R12 が報告。要件 FR-OV-06 にも反していた） */
  // 文書として紙の取り込みか（ずれの許容・解像度の既定を決める）
  const scanMode = () => [0, 1].some(i => App.paperScan(S[i]));
  /* ページの組ごとに、紙の取り込みとして比べるか。文書が紙の取り込みでも、次の組は紙ではないとして、ずれを許さずに比べる。
     - 'vector'：そのページは線や文字を図形で描いている（1 ページ目だけ紙を取り込んだ PDF の、後ろの図面のページなど。ChatGPT のコードレビュー 4.2）
     - 'exact' ：自動の位置合わせが X0・Y0・回転0 で、インクも十分にある（画面から書き出した画像。R16）
     以前は最初の組で「紙ではない」と分かると、文書全体のずれの許容を 0 にしていた。
     白紙に近い表紙がたまたま 0 になると、後ろの紙のページまで位置合わせをしなくなった（Gemini のコードレビュー No.5） */
  const pairScan = key => scanMode() && !st.notPaper.has(key);
  // 組ごとの「ずれの許容」。紙ではない組は 0。利用者がつまみを動かしたら、どの組もその値
  const tolFor = key => (pairScan(key) || st.tolUser) ? (+$('#ovTolPx').value || 0) : 0;
  async function checkPages(key, l, r) {
    if (!scanMode() || st.pageChk.has(key)) return;
    st.pageChk.add(key);
    const sides = [[0, l], [1, r]].filter(([i, n]) => S[i] && S[i].paperScan && n >= 0);
    // 紙を取り込んだ側が、どちらも PDF で、そのページが図形で描かれているときだけ（JPEG などの画像は、ページを調べられない）
    if (!sides.length || sides.some(([i]) => S[i].kind !== 'pdf')) return;
    const v = await Promise.all(sides.map(([i, n]) => PDF.isScan(S[i].pdf, n + 1)));
    if (!v.some(Boolean)) st.notPaper.set(key, 'vector');
  }
  // ページの中にインク（白でない所）が十分あるか。白紙に近いページは、ずれがなくても自動の位置合わせが 0 になる
  function inked(cv) {
    const w = 120, h = Math.max(1, Math.round(cv.height / cv.width * w));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(cv, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 600) n++;
    c.width = c.height = 0;
    return n / (w * h) > 0.02;
  }
  // 見た目だけで比べる組か（文字で比べられない）。言葉の使い分けに使う
  const visualPair = () => [0, 1].some(i => App.visualOnly(S[i]));
  const pairKey = () => `${st.l}:${st.r}`;
  /* 位置合わせの対象：全ページ表示ではどのページに効くのか分からないと言われた（利用者の報告 2026-12-19）。
     今のページの組と、動かす側（左・右）を欄に出す。左を動かすときは、右に対する左の位置として入れる
     （内部では右のずれ (dx, dy, ang) だけを持ち、左を動かす表示ではその符号を逆にして見せる） */
  const moveL = () => Settings.get('ovMoveSide') === 'L';
  const offSign = () => moveL() ? -1 : 1;
  function showOffset() {
    const k = offSign();
    $('#ovDx').value = k * st.dx || 0; $('#ovDy').value = k * st.dy || 0; $('#ovRot').value = k * st.ang || 0;
    const t = $('#ovAlignTgt'); if (!t) return;
    if (st.l == null || (st.l < 0 && st.r < 0)) t.textContent = '';
    else if (st.l < 0 || st.r < 0 || !st.cl || !st.cr) t.textContent = `${st.l >= 0 ? `左 ${st.l + 1}` : `右 ${st.r + 1}`} ページは片側だけのため、位置合わせはありません`;
    else t.innerHTML = `<b>左 ${st.l + 1} ／ 右 ${st.r + 1} ページ</b>の<b>${moveL() ? '左' : '右'}</b>を動かします`;
    for (const r of $$('input[name=ovMoveSide]')) r.checked = r.value === (moveL() ? 'L' : 'R');
  }
  const pages = async side => (S[side] ? S[side].getPages() : null);

  async function renderAt(side, idx, W) {
    const key = `${S[side].key}:${idx}:${W}`;
    if (st.cache.has(key)) { const c = st.cache.get(key); st.cache.delete(key); st.cache.set(key, c); return c; }
    const pg = (await pages(side))[idx];
    const cv = document.createElement('canvas');
    await pg.draw(cv, W / pg.w, { exact: true }); // 比較に使うので、描くたびに画素が変わらない描き方で（pdf.js の draw を参照）
    st.cache.set(key, cv);
    // 描画結果は10件まで、かつ合計 6000万画素（約240MB）までに抑える（大きな図面でメモリを使いすぎないように）
    const px = () => { let n = 0; for (const c of st.cache.values()) n += c.width * c.height; return n; };
    while (st.cache.size > 12 || (st.cache.size > 2 && px() > 60e6)) {
      const k = st.cache.keys().next().value, c = st.cache.get(k); st.cache.delete(k); // 表示中のページが使っていることがあるので、消さずに参照を外すだけにする
    }
    return cv;
  }
  // 描画の幅の上限（解像度の設定）。A0 などの大きな図面は上限で頭打ちになるので、軽量にすると速く、精細にすると細い線まで拾える
  const RES = { low: 1600, std: 2400, high: 4000 };
  function widthFor(pl, pr, max) {
    const w = Math.max(pl ? pl.w : 0, pr ? pr.w : 0);
    return Math.round(Math.max(Math.min(900, max), Math.min(max, w * (max >= RES.high && !scanMode() ? 4 : 2))));
  }
  const renderWidth = (pl, pr) => widthFor(pl, pr, RES[Settings.get('ovRes')] || RES.std);
  // （「精細」は、スキャン以外では 1pt を4画素まで細かく描く。A4・A3 でも、標準より細かい線・小さな文字の違いを拾える。
  //  スキャンは元の画像より細かく描いても情報が増えないので、どの設定でも 1pt＝2画素まで）
  // 「標準」で描いた場合に対する倍率。許容幅や変更箇所のます目をこの倍率で換算し、解像度を変えても同じ実寸で判定する
  // （A4 などの小さなページは解像度の上限に届かないので、どの設定でも 1）
  const resFactor = (pl, pr) => renderWidth(pl, pr) / widthFor(pl, pr, RES.std);
  // ずれの許容の倍率：解像度の倍率と、描画の細かさ（1pt あたり何画素か ÷ 2。A4 では 1）の小さい方。
  // A1 などの大きなページは標準でも 1pt が2画素未満になるので、許容（太らせる量）も細かくし、小さな数字の変更を見落とさないようにする
  // 差分の感度：スライダーは右ほど敏感（値が大きい）。内部の閾値（明るさの差）は 165 − 感度
  const thrVal = () => 165 - (+$('#ovThr').value || 105);
  const tolFactor = (pl, pr) => Math.min(resFactor(pl, pr), renderWidth(pl, pr) / Math.max(pl ? pl.w : 0, pr ? pr.w : 0) / 2);
  /* 検査範囲（ヘッダー・フッターの帯）を、描いた画像の画素に換算する。
     App.hfBand は紙の上端・下端からの pt を返す（'auto' は見つけた行の位置から、'mm' は指定の mm から）。
     左右で違うときは広い方を使う（どちらの版名も外すため） */
  function bandPx(pgL, pgR, h) {
    if (Settings.get('hfSkip') === 'off') return { top: 0, bot: 0, left: 0, right: 0 };
    const pg = pgL || pgR; if (!pg || !pg.h || !h) return { top: 0, bot: 0, left: 0, right: 0 };
    const k = h / pg.h;
    const b0 = App.hfBand(0), b1 = App.hfBand(1);
    const pt = { top: Math.max(b0.top, b1.top), bot: Math.max(b0.bottom, b1.bottom), left: Math.max(b0.left || 0, b1.left || 0), right: Math.max(b0.right || 0, b1.right || 0) };
    // mm：結果の注意に、入力と同じ単位で出すため（px で出して、入れた 20mm と結びつかなかった。デザインレビュー 2026-12-19）
    const mm = v => Math.round(v * 25.4 / 72 * 10) / 10;
    return { top: pt.top * k, bot: pt.bot * k, left: pt.left * k, right: pt.right * k, mm: { top: mm(pt.top), bot: mm(pt.bot), left: mm(pt.left), right: mm(pt.right) } };
  }

  function fillSelect(sel, n, v) {
    // 対応するページがない側（挿入・削除されたページ）は「—」にする
    sel.innerHTML = `<option value="-1" hidden>— / ${n}</option>` + Array.from({ length: n }, (_, i) => `<option value="${i}">${i + 1} / ${n}</option>`).join('');
    sel.value = String(v < 0 ? -1 : Math.min(v, Math.max(0, n - 1)));
  }
  /* ---- ページの対応（挿入・削除されたページ） ---- */
  // 対応付けを（まだなら）計算し、結果を表示する。連動中なら右のページを左に対応するページへ合わせる
  // 対応付けの結果の説明。スキャンでページ数が同じとき（調べずに1対1とみなしたとき）は、見た目で調べ直すボタンを付ける
  // 手で合わせた組の一覧（1つずつ外せる）
  const pinsHtml = () => {
    const ps = PageMatch.pins(), so = PageMatch.solos(); if (!ps.length && !so.length) return '';
    return '<div class="ov-pins"><b>手で合わせた組</b>' + ps.map(a => `<span class="ov-pin">左 ${a.l + 1} ＝ 右 ${a.r + 1}<button type="button" data-unpin="${a.l}" title="この組の指定を外す" aria-label="左 ${a.l + 1} ＝ 右 ${a.r + 1} の指定を外す"><i data-i="x"></i></button></span>`).join('')
      + so.map(a => `<span class="ov-pin">${a.side ? '右' : '左'} ${a.i + 1}（相手なし）<button type="button" data-unsolo="${a.side}:${a.i}" title="この指定を外す" aria-label="${a.side ? '右' : '左'} ${a.i + 1} の「相手なし」を外す"><i data-i="x"></i></button></span>`).join('')
      + (ps.length + so.length > 1 ? '<button type="button" id="ovUnpinAll">すべて外す</button>' : '') + '</div>';
  };
  /* 「左だけにあるページ：左の 6・7 ページ目」などの一覧は、ここには出さない（利用者の指示 2026-12-19「ここに表示するセンスがわからない。いらない」）。
     片側だけのページは、表示の上（空き枠・ページの番号）とページを合わせる画面で分かる。調べなかったとき（時間がかかる・ページ数が多すぎる）の断りだけ出す */
  const matchInfoHtml = () => ((PageMatch.skipped() || PageMatch.big()) && PageMatch.ready() ? PageMatch.describe(PageMatch.ready()) : '') + pinsHtml() +
    (PageMatch.skipped() ? '<button type="button" id="ovRematch" title="各ページの縮小画像を比べて、入れ替え・差し替えられたページを探します（ページ数が多いと時間がかかります）"><i data-i="scan-search"></i>見た目で対応を調べ直す</button>' : '');
  async function ensureMatch() {
    const info = $('#ovMatchInfo');
    /* 重ね合わせの対象外（Word・Excel・テキスト）の組では、ページの対応を調べない。
       調べていないのに「ページの挿入・削除はありません」と断定していた（5回目のレビューで R20 が報告） */
    if (!S[0] || !S[1] || !ovUsable()) { info.innerHTML = ''; return null; }
    // 自動の対応付けを切っていても、手で合わせた組は使う
    if (!PageMatch.enabled()) { info.innerHTML = PageMatch.pins().length ? matchInfoHtml() : ''; return PageMatch.ready(); }
    if (PageMatch.computed()) { info.innerHTML = matchInfoHtml(); return PageMatch.ready(); }
    info.textContent = 'ページの対応を調べています…';
    await PageMatch.compute((k, n) => { info.textContent = `ページの対応を調べています… ${k} / ${n}`; }).catch(() => null);
    info.innerHTML = matchInfoHtml();
    return PageMatch.ready();
  }
  // スキャンでページ数が同じとき：利用者が頼んだら、見た目（縮小画像）で対応を調べ直す。
  // 1ページ削除して別の場所に1ページ挿入した改訂は、ページ数が同じでも途中の組がずれるため
  function rematch(...a) { return Pending.run(rematch_, this, a); } // 処理中の数を数える（自動テスト用）
  async function rematch_() {
    const info = $('#ovMatchInfo');
    info.textContent = 'ページの対応を見た目で調べています…';
    const pairs = await PageMatch.compute((k, n) => { info.textContent = `ページの対応を見た目で調べています… ${k} / ${n}`; }, true).catch(() => null);
    info.innerHTML = matchInfoHtml();
    if (!pairs || !PageMatch.ready()) return;
    // 今の左のページに対応する右のページへ合わせ、新しい組で描き直す（一括チェックの結果は、古い組のものなので消す）
    const p = st.l >= 0 ? pairs.find(q => q.l === st.l) : pairs.find(q => q.r === st.r);
    if (p && $('#ovLink').checked) { st.l = p.l; st.r = p.r; }
    $('#ovScanRes').innerHTML = '';
    update();
  }
  $('#ovMatchInfo').addEventListener('click', e => {
    if (e.target.closest('#ovRematch')) return rematch();
    const u = e.target.closest('[data-unpin]');
    if (u) { PageMatch.unpin(+u.dataset.unpin); return pinsChanged('指定を外しました'); }
    const us = e.target.closest('[data-unsolo]');
    if (us) { const [sd, i] = us.dataset.unsolo.split(':').map(Number); PageMatch.unsolo(sd, i); return pinsChanged('指定を外しました'); }
    if (e.target.closest('#ovUnpinAll')) { PageMatch.clearPins(); pinsChanged('手で合わせた組をすべて外しました'); }
  });
  // 今表示している組の位置（組の配列の何番目か）
  function pairIndex(pairs) {
    let k = pairs.findIndex(p => p.l === st.l && p.r === st.r);
    if (k < 0) k = pairs.findIndex(p => (st.l >= 0 && p.l === st.l) || (st.l < 0 && p.r === st.r));
    return Math.max(0, k);
  }

  /* 写真のような画像かどうか（白い紙に文字、ではないもの）。明るい画素（紙の白）が半分に満たなければ写真とみなす。
     スキャン用の比べ方（白地に濃い文字があるかどうかの2段階のしきい値）と自動位置合わせは、紙の文書を前提にしている。
     写真に使うと、明るい物が増えた・減ったことを見落とし（白 225 は「紙の白」230 に届かない）、位置合わせも合っている2枚をずらす */
  function photoLike(cv) {
    if (cv._photo !== undefined) return cv._photo;
    const w = Math.min(160, cv.width), h = Math.max(1, Math.round(cv.height * w / cv.width)), c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(cv, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data; let light = 0;
    for (let i = 0; i < d.length; i += 4) if ((d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8 >= 200) light++;
    return (cv._photo = light < d.length / 4 * 0.5);
  }
  const photoPair = (cl, cr) => !!(cl && cr && photoLike(cl) && photoLike(cr));
  // 劣化のない形式（PNG・BMP・GIF・劣化なしの WebP）の画像ファイルどうしで、大きさが同じ
  const exactImages = (cl, cr) => S.every(s => s && s.kind === 'image' && !s.lossy && /png|bmp|gif|webp/i.test(s.mime || '')) && cl.width === cr.width && cl.height === cr.height;
  // ぴったり重なる（位置合わせの量が 0 の）劣化のない画像の組
  const exactPair = (cl, cr, off) => !off[0] && !off[1] && !off[2] && exactImages(cl, cr);
  /* ---- pixel helpers ---- */
  /* 右画像を「中心で ang 度回転 → (dx,dy) 平行移動」して描く */
  function drawR(ctx, cv, dx, dy, ang) {
    if (!ang) { ctx.drawImage(cv, dx, dy); return; }
    ctx.save(); ctx.translate(dx + cv.width / 2, dy + cv.height / 2); ctx.rotate(ang * Math.PI / 180);
    ctx.drawImage(cv, -cv.width / 2, -cv.height / 2); ctx.restore();
  }
  // 明るさの配列。rgb を渡すと、色の比較用に RGBA の画素もそこに入れる
  function lumData(cv, W, H, dx = 0, dy = 0, ang = 0, rgb = null) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); drawR(x, cv, dx, dy, ang);
    const d = x.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    if (rgb) rgb.d = d;
    return g;
  }
  // 色の違いを調べるか（パネルのチェック）。既定は、紙のスキャン（文字のないPDF）だけオフ
  const colorCheck = () => $('#ovColor').checked;

  // 大きな図面でも画面が固まらないよう、段階ごと・一定の行ごとに画面へ制御を返す
  // o：位置合わせ量と解像度の倍率 {dx, dy, ang, resF}。途中で制御を返すので、共有の状態ではなく引数で受け取る
  async function diffImage(cl, cr, thr, faint, o) {
    const W = Math.max(cl.width, cr.width + Math.max(0, o.dx)), H = Math.max(cl.height, cr.height + Math.max(0, o.dy));
    const col = o.color !== undefined ? o.color : colorCheck(), ca = {}, cb = {};
    const a = lumData(cl, W, H, 0, 0, 0, col ? ca : null); await sleep(0);
    const b = lumData(cr, W, H, o.dx, o.dy, o.ang, col ? cb : null); await sleep(0);
    // ずれの許容（px）：スキャン画像は既定で2px、CADやWordから作ったPDFは0px（小さな変更を見落とさないため）
    // 許容幅は「標準（2400px）での px」として扱い、解像度に合わせて換算する（どの解像度でも同じ実寸の幅になるように）
    const tolSet = o.tol !== undefined ? o.tol : (+$('#ovTolPx').value || 0), tol = tolSet > 0;
    const rad = tol ? Math.max(1, Math.round(tolSet * (o.tolF || o.resF))) : 0;
    // スキャン画像は2段階のしきい値で比べる：片側に「はっきり濃い」画素（STRONG 未満）があり、
    // 反対側の近く（許容幅の中）に「薄くても」インク（WEAK 未満）が1つもないときだけ差分にする。
    // 縮小や回転で細い線が薄くなっても、消えたとは判定しない（大きな図面のスキャンで誤検出が多発するのを防ぐ）
    const scan = (o.scan !== undefined ? o.scan : scanMode()) && tol && !photoPair(cl, cr) && !exactPair(cl, cr, [o.dx, o.dy, o.ang]), STRONG = 170, WEAK = Math.min(250, STRONG + thr);
    // 両方にインクがある画素（相手側も INK より濃い）は、濃さの差が 1.5 倍を超えたときだけ差分にする。
    // 同じ文字でも、細い線（明朝体の横線など、太さ1画素ほど）の縁の濃さは描くたびにわずかに揺れることがあり（差は 60〜70 ほど）、
    // 既定のしきい値（60）をわずかに超えて「変わっていない文字に枠が出る」ため。片側にしかない線・文字は、これまでどおりのしきい値で拾う
    // （画像ファイルどうしは、読むたびに画素が揺れることはないので、この緩和はしない。文字の色を濃くした、のような変更を拾うため）
    const INK = 200, thr2 = S.every(s => s && s.kind === 'image') ? thr : Math.round(thr * 1.5);
    /* 位置合わせで右の画像をずらすと、ずらした分だけ右の画像が届かない帯ができる。
       そこは白で埋めているので、左に中身があると「左にだけある」と出てしまう（画像全体が1箇所として数えられる）。
       比べられない場所なので、覆われているかどうかを調べて除く（4回目のレビューで R13 が報告） */
    const covered = (o.dx || o.dy || o.ang) ? (() => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = '#000'; const sq = document.createElement('canvas');
      sq.width = cr.width; sq.height = cr.height;
      const sx = sq.getContext('2d'); sx.fillStyle = '#000'; sx.fillRect(0, 0, sq.width, sq.height);
      drawR(x, sq, o.dx, o.dy, o.ang);
      const d = x.getImageData(0, 0, W, H).data, m = new Uint8Array(W * H);
      // 回転させたときの縁は半透明になるので、しっかり覆われている所だけを「比べられる」とする
      // 右をずらして左の外へはみ出した所も、左の画像がないので比べられない（右にだけあると出てしまう。Gemini のコードレビュー No.4）
      for (let i = 0, j = 0; j < m.length; i += 4, j++) m[j] = d[i + 3] > 250 && j % W < cl.width && j < W * cl.height ? 1 : 0;
      /* 縁から rad+1 画素は、ずれの許容が「反対側のない所」を覗いてしまうため、ここも比較から外す。
         横・縦の2回に分けて縮める（まとめて見ると画素数×許容幅の2乗になり、大きな画像で待たされる） */
      const er = rad + 1;
      const shrink = (src, step, len, cnt) => {
        const out = new Uint8Array(W * H);
        for (let c = 0; c < cnt; c++) {
          const base = step === 1 ? c * W : c;
          let run = 0;                       // 直前に続いている1の数
          for (let i = 0; i < len; i++) { const j = base + i * step; run = src[j] ? run + 1 : 0; out[j] = run > er ? 1 : 0; }
          run = 0;
          for (let i = len - 1; i >= 0; i--) { const j = base + i * step; run = src[j] ? run + 1 : 0; if (run <= er) out[j] = 0; }
        }
        return out;
      };
      return shrink(shrink(m, 1, W, H), W, H, W);
    })() : null;
    const mf = async g => { let o2 = g; for (let k = 0; k < rad; k++) { o2 = minFilter(o2, W, H); await sleep(0); } return o2; };
    const aMin = tol ? await mf(a) : a, bMin = tol ? await mf(b) : b;
    const img = new ImageData(W, H), d = img.data, mask = new Uint8Array(W * H); // mask: 1=左だけ 2=右だけ 3=色が変わった
    // 色の変化：どちらかが白でなく、どちらかに色が付いている画素で、色の差（人の目の感じ方に寄せた重み付きの距離）が大きいもの。
    // 明るさが同じくらいの別の色（水色→青、赤→緑）への変更は、明るさだけの比較では見つからないため
    let cm = null;
    if (col) {
      cm = new Uint8Array(W * H);
      // 色のしきい値は、明るさのしきい値の 0.6 倍（既定で 36）。同じにすると、紫 (165,77,202) → えんじ (171,62,103) のように、
      // 明るさが近く色あいだけが変わった図形を、既定の感度で見落とす
      /* 色の違いのしきい値。T は「1色あたりの平均の差」に当たり、T を超えた画素を「色が変わった」とする。
       素材で3段階に分ける（4回目のレビューで、写真の色味・ブランドカラー #E60012→#D7000F・
       ボタンの地色 ΔG=7 が、感度を最大にしても出なかった。R07・R11・R12・R15 が報告）：
       - 紙を取り込んだもの：地色のムラを拾わないよう 24 を下限に（これまでどおり）
       - 画素がぴったり合うもの（同じ大きさ・ずれ0・写真でない）：違いはすべて本物なので 3 まで下げる
       - それ以外（写真、大きさの違うもの）：6 を下限に */
    const exact = !scan && !o.dx && !o.dy && !o.ang && cl.width === cr.width && cl.height === cr.height && !photoPair(cl, cr);
    const SATMIN = scan ? 40 : exact ? 10 : 24;   // 色が変わったとみなす前に求める「鮮やかさ」の下限
    const da = ca.d, db = cb.d, T = Math.max(scan ? 24 : exact ? 3 : 6, thr * (scan ? 0.6 : exact ? 0.05 : 0.18)), T2 = T * T * 9;
      const cdist = (p, i, q, k) => { const dr = p[i] - q[k], dg = p[i + 1] - q[k + 1], dbb = p[i + 2] - q[k + 2]; return dr * dr * 2 + dg * dg * 4 + dbb * dbb * 3; };
      const near = (p, i, q, x, y) => {
        for (let yy = Math.max(0, y - rad); yy <= Math.min(H - 1, y + rad); yy++) for (let xx = Math.max(0, x - rad); xx <= Math.min(W - 1, x + rad); xx++) if (cdist(p, i, q, (yy * W + xx) * 4) <= T2) return true;
        return false;
      };
      for (let j = 0, i = 0; j < cm.length; j++, i += 4) {
        if (a[j] > 235 && b[j] > 235) continue;
        /* 灰色どうし（白黒の文書・スキャン）は調べない。濃さの違いは明るさの比較に任せる。
           この下限は素材で変える。紙の取り込みでは地色のムラを拾わないよう 40 のままにするが、
           画素がぴったり合う画像では、淡い色どうしの塗り替えも本物の違いなので 10 まで下げる
           （5回目のレビューで R18 が、棚割図の区画 ベージュ(236,228,210)→緑(206,236,222) が出ないと報告。
            「最大−最小」が 26・30 で 40 に届かず、色の判定に入る前に捨てられていた） */
        const sa = Math.max(da[i], da[i + 1], da[i + 2]) - Math.min(da[i], da[i + 1], da[i + 2]), sb = Math.max(db[i], db[i + 1], db[i + 2]) - Math.min(db[i], db[i + 1], db[i + 2]);
        if (sa < SATMIN && sb < SATMIN) continue;
        if (cdist(da, i, db, i) <= T2) continue;
        // ずれの許容：相手の近く（許容の半径の中）に同じような色があれば、ずれとみなして色の変化にしない（両方向で確かめる）
        if (rad) { const x = j % W, y = (j / W) | 0; if (near(da, i, db, x, y) && near(db, i, da, x, y)) continue; }
        cm[j] = 1;
      }
      await sleep(0);
      // 線の縁（1〜2px）のにじみ・わずかなずれで出る色の差は捨てる：上下左右も色が変わっている画素だけを残す
      const er = new Uint8Array(W * H);
      for (let y = 1; y < H - 1; y++) for (let x = 1, j = y * W + 1; x < W - 1; x++, j++) if (cm[j] && cm[j - 1] && cm[j + 1] && cm[j - W] && cm[j + W]) er[j] = 1;
      cm = er; await sleep(0);
    }
    // 変更箇所をまとめるます目も、標準での 16px を解像度に合わせて換算する（解像度で箇所の数が変わらないように）
    const CELL = Math.max(8, Math.round(16 * o.resF)), gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL), grid = new Uint16Array(gw * gh);
    /* ます目ごとに「明るさの差のいちばん大きい値」と「色だけの違いを含むか」も覚える。
       変わっていない文字に枠が付く偽陽性（航空の整備規程で、別表2 の「整備管理部長」に枠）を
       落とすのに使う。前の行の「3年→4年」で文字の送り幅がわずかに変わると、変わっていない字も
       1画素未満ずれて、縁のアンチエイリアスだけが変わる。実測では
       本物の変更＝最大 246〜255・平均 133〜155、偽陽性＝最大 64・8画素だけ、とはっきり分かれた */
    const gmax = new Uint8Array(gw * gh), gcol = new Uint8Array(gw * gh);
    // ます目ごとの「左だけ（赤）」「右だけ（青）」の数。文字が1画素未満ずれた所は赤と青が交互に出る
    const gred = new Uint16Array(gw * gh), gblu = new Uint16Array(gw * gh);
    let changed = 0, ink = 0;
    /* 検査範囲：ヘッダー・フッターの帯（上端・下端）は比べない。
       「版名とページ番号ばかりが差分に出る」という要望（のべ6人）への対応で、
       テキスト比較の「比較条件」と同じ設定（hfSkip）から帯の太さを決める */
    const bTop = Math.max(0, Math.min(H, Math.round(o.bandTop || 0))), bBot = Math.max(0, Math.min(H - bTop, Math.round(o.bandBot || 0)));
    const bLft = Math.max(0, Math.min(W, Math.round(o.bandLeft || 0))), bRgt = Math.max(0, Math.min(W - bLft, Math.round(o.bandRight || 0)));
    for (let y = 0, j = 0; y < H; y++) {
      if (y && !(y % 400)) await sleep(0);
      const gy = (y / CELL | 0) * gw;
      const inBand = y < bTop || y >= H - bBot;
      for (let x = 0; x < W; x++, j++) {
        const ga = a[j], gb = b[j], k = j * 4;
        // 位置合わせでずらした分、右の画像が届いていない帯／検査範囲の外。比べられない場所なので、変更に数えない
        const unc = inBand || x < bLft || x >= W - bRgt || (covered !== null && !covered[j]);
        if (!unc && (ga < 200 || gb < 200)) ink++;
        if (unc) { const m = Math.min(ga, gb), v = 255 - ((255 - m) * 0.32 | 0); d[k] = d[k + 1] = d[k + 2] = v; }
        else if (scan ? (ga < STRONG && bMin[j] >= WEAK) : (ga + (bMin[j] < INK ? thr2 : thr) < bMin[j])) { d[k] = 229; d[k + 1] = 50; d[k + 2] = 45; mask[j] = 1; changed++; const gi = gy + (x / CELL | 0); grid[gi]++; gred[gi]++; const dv = Math.min(255, bMin[j] - ga) | 0; if (dv > gmax[gi]) gmax[gi] = dv; }
        else if (scan ? (gb < STRONG && aMin[j] >= WEAK) : (gb + (aMin[j] < INK ? thr2 : thr) < aMin[j])) { d[k] = 26; d[k + 1] = 115; d[k + 2] = 232; mask[j] = 2; changed++; const gi = gy + (x / CELL | 0); grid[gi]++; gblu[gi]++; const dv = Math.min(255, aMin[j] - gb) | 0; if (dv > gmax[gi]) gmax[gi] = dv; }
        else if (cm && cm[j]) { d[k] = 156; d[k + 1] = 54; d[k + 2] = 181; mask[j] = 3; changed++; const gi = gy + (x / CELL | 0); grid[gi]++; gcol[gi] = 1; }
        else { const m = Math.min(ga, gb), v = faint ? 255 - ((255 - m) * 0.32 | 0) : m; d[k] = d[k + 1] = d[k + 2] = v; }
        d[k + 3] = 255;
      }
    }
    // regions: connected components of changed cells (with 1-cell dilation)
    const mark = new Uint8Array(gw * gh);
    // ます目の画素数の下限も解像度に合わせて換算する（軽量で小さな文字の変更を落とさないように）
    /* 写真どうしは、JPEG の圧縮で小さな塊ができる。色の違いを拾えるようにしきい値を下げた分、
       採用する最小の大きさを上げて、保存し直しただけの写真で「1箇所」と騒がないようにする
       （4回目のレビューで、R11 は「騒がないのが助かる」、R12 は「色の変更を見落とす」と、両方を求めていた） */
    const photo = !scan && photoPair(cl, cr);
    const cellMin = Math.max(2, Math.round(3 * o.resF)), regMin = Math.max(4, Math.round(8 * o.resF)) * (photo ? 4 : 1);
    /* 枠として採用するのに必要な「明るさの差」の下限：しきい値の2倍（既定のしきい値 60 では 120）。
       感度のつまみに従わせる：感度を上げれば下限も下がり、利用者が頼んだとおり薄い差も拾う。
       上は 128 で止める。――以前は 200 で止めていたが、感度を下げる（しきい値を上げる）と
       この下限も上がってしまい、「灰色の地の上で文字を書き換えた」ような差（明るさの差が
       190 ほど）まで落ちていた。感度を下げたときの雑音は、しきい値そのものが落としている */
    const PEAK_MIN = Math.min(128, thr * 2);
    for (let i = 0; i < grid.length; i++) if (grid[i] >= cellMin) mark[i] = 1;
    const seen = new Uint8Array(gw * gh), regions = [];
    let spread = 0;   // 大きすぎるまとまりを「濃います目」でまとめ直した数（結果の欄で知らせる）
    let moved = 0;    // 数画素ずれただけで、変更に数えなかったまとまりの数（結果の欄で知らせる）
    /* 位置が数画素ずれただけのまとまりか。枠の範囲で、右を上下左右に SH 画素までずらしてみて、左とほぼ重なるなら true。
       1画素のにじみ（アンチエイリアス）は許す：相手の 3×3 の中にしきい値より近い濃さがあれば合っているとみなす。
       両方向（左→右・右→左）で確かめるので、細い線が足された・消えた所は重ならず、変更として残る。
       合わない画素が、もとの違いの 4% 以下（ただし 2 画素は許す）なら重なったとする */
    const SH = Math.max(2, Math.round(4 * o.resF));
    /* 1画素ほどの違いだけか（太さが1画素ほど違う・1画素ずれた）。まとまりの各ます目で、「左だけ」の画素は右の近く（標準での 1px
       の範囲）に、「右だけ」の画素は左の近くに、しきい値より近い濃さがあれば合っているとみなす。合わない画素が、もとの違いの
       4% 以下（最低 2 画素）なら true。細い線・点が足された／消えた所は、近くに相手のインクがないので残る */
    const R1 = Math.max(1, Math.round(o.tolF || o.resF));
    function within1(cells) {
      let d0 = 0, n = 0;
      for (const c of cells) {
        const cx = (c % gw) * CELL, cy = ((c / gw) | 0) * CELL;
        for (let y = cy; y < Math.min(H, cy + CELL); y++) for (let x = cx, j = y * W + x; x < Math.min(W, cx + CELL); x++, j++) {
          const m = mask[j]; if (m !== 1 && m !== 2) continue;
          d0++;
          const own = m === 1 ? a[j] : b[j], g = m === 1 ? b : a;
          let ok = false;
          for (let yy = Math.max(0, y - R1); yy <= Math.min(H - 1, y + R1) && !ok; yy++) for (let xx = Math.max(0, x - R1); xx <= Math.min(W - 1, x + R1); xx++) if (g[yy * W + xx] <= own + thr) { ok = true; break; }
          if (!ok) n++;
        }
      }
      return d0 > 0 && n <= Math.max(2, d0 * 0.04);
    }
    /* 変更に数えないまとまり（ずれ・太さ・にじみだけ）は、赤・青ではなく紫で塗る（利用者の指示 2026-12-19：
       「ズレは許容しつつ、差分として紫で表示しておいて欲しい。1px のズレまでは囲わなくていい」）。違いがあることは見えるが、
       消えた・増えた（赤・青）とは見分けられる */
    // まとまりのます目と、その範囲にある小さすぎて数えなかったます目（ほかのまとまりのものは除く）を塗る
    function toPurple(cells, x0, y0, x1, y1) {
      const own = new Set(cells), list = [];
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) { const c = cy * gw + cx; if (own.has(c) || !mark[c]) list.push(c); }
      for (const c of list) {
        const cx = (c % gw) * CELL, cy = ((c / gw) | 0) * CELL;
        for (let y = cy; y < Math.min(H, cy + CELL); y++) for (let x = cx, j = y * W + x; x < Math.min(W, cx + CELL); x++, j++) {
          if (mask[j] !== 1 && mask[j] !== 2) continue;
          const k = j * 4; d[k] = 156; d[k + 1] = 54; d[k + 2] = 181; mask[j] = 3;
        }
      }
    }
    function shiftOnly(px0, py0, px1, py1) {
      const bx0 = Math.max(SH + 1, px0), by0 = Math.max(SH + 1, py0), bx1 = Math.min(W - SH - 2, px1), by1 = Math.min(H - SH - 2, py1);
      if (bx1 <= bx0 || by1 <= by0 || (bx1 - bx0) * (by1 - by0) > 400000) return false;
      let d0 = 0;
      for (let y = by0; y < by1; y++) for (let x = bx0, j = y * W + x; x < bx1; x++, j++) if (mask[j] === 1 || mask[j] === 2) d0++;
      if (!d0) return false;
      const lim = Math.max(2, d0 * 0.04);
      const nb = (g, k, v) => { let best = 255; for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) { const e = Math.abs(v - g[k + yy * W + xx]); if (e < best) best = e; } return best; };
      for (let dy = -SH; dy <= SH; dy++) for (let dx = -SH; dx <= SH; dx++) {
        if (!dx && !dy) continue;
        let n = 0;
        out: for (let y = by0; y < by1; y++) for (let x = bx0, j = y * W + x; x < bx1; x++, j++) {
          const k = j + dy * W + dx, va = a[j], vb = b[k];
          if (va >= 235 && vb >= 235) continue;
          if (nb(b, k, va) > thr || nb(a, j, vb) > thr) { if (++n > lim) break out; }
        }
        if (n <= lim) return true;
      }
      return false;
    }
    // 大きなまとまりの中の「濃います目」（変わった画素が半分以上）を、上下左右・斜めに隣り合うものだけでまとめる。4ます未満は捨てる
    function denseRegions(cells) {
      const DENSE = CELL * CELL * 0.5, inC = new Uint8Array(gw * gh), done = new Uint8Array(gw * gh), out = [];
      for (const c of cells) if (grid[c] >= DENSE) inC[c] = 1;
      for (const c0 of cells) {
        if (!inC[c0] || done[c0]) continue;
        let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0; const q = [c0]; done[c0] = 1;
        while (q.length) {
          const c = q.pop(), cx = c % gw, cy = (c / gw) | 0; n++;
          x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
          for (let yy = cy - 1; yy <= cy + 1; yy++) for (let xx = cx - 1; xx <= cx + 1; xx++) {
            if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
            const m = yy * gw + xx; if (inC[m] && !done[m]) { done[m] = 1; q.push(m); }
          }
        }
        if (n >= 4) out.push({ x: x0 * CELL - 6, y: y0 * CELL - 6, w: (x1 - x0 + 1) * CELL + 12, h: (y1 - y0 + 1) * CELL + 12 });
      }
      // 枠どうしが重なるもの（同じ脚の太ももと膝、など）は1つにまとめる。重なりがなくなるまで繰り返す
      for (let merged = true; merged;) {
        merged = false;
        for (let a = 0; a < out.length && !merged; a++) for (let b = a + 1; b < out.length; b++) {
          const p = out[a], r = out[b];
          if (p.x < r.x + r.w && r.x < p.x + p.w && p.y < r.y + r.h && r.y < p.y + p.h) {
            const x = Math.min(p.x, r.x), y = Math.min(p.y, r.y);
            out[a] = { x, y, w: Math.max(p.x + p.w, r.x + r.w) - x, h: Math.max(p.y + p.h, r.y + r.h) - y };
            out.splice(b, 1); merged = true; break;
          }
        }
      }
      return out;
    }
    for (let i = 0; i < mark.length; i++) {
      if (!mark[i] || seen[i]) continue;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, cnt = 0, peak = 0, hasCol = false, nRed = 0, nBlu = 0; const q = [i], cells = []; seen[i] = 1;
      while (q.length) {
        const c = q.pop(), cx = c % gw, cy = (c / gw) | 0; cnt += grid[c]; cells.push(c);
        if (gmax[c] > peak) peak = gmax[c];
        if (gcol[c]) hasCol = true;
        nRed += gred[c]; nBlu += gblu[c];
        x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
        for (let yy = cy - 2; yy <= cy + 2; yy++) for (let xx = cx - 2; xx <= cx + 2; xx++) {
          if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
          const n = yy * gw + xx; if (mark[n] && !seen[n]) { seen[n] = 1; q.push(n); }
        }
      }
      if (cnt < regMin) continue;
      /* 変わっていない文字に枠が付く偽陽性（アンチエイリアスだけの違い）を落とす。
         次の2つがそろったときだけ捨てる：
         (1) 「左だけ」と「右だけ」が両方かなりある ― 文字が1画素未満ずれると、
             字の片側の縁が薄くなり反対側が濃くなるので、赤と青が交互に出る。
             一方、文字を濃くした・ボタンの地色を変えた、のような**一様な濃さの変化**は
             どちらか一方向にしか出ない（これを落とすと見落としになる）
         (2) 明るさの差のいちばん大きい値が小さい ― インクが増えた・消えたのなら、
             どこかに「白と黒」に近い差が必ず出る（実測 246〜255）。ずれただけなら縁の
             濃さがわずかに変わるだけ（実測 64）
         紙の取り込みは、薄い鉛筆や色の付いた紙で本物の差も小さくなるので、この条件は付けない
         （2段階のしきい値で別に守っている）。色だけの違いを含む枠も対象外 */
      const twoWay = Math.min(nRed, nBlu) * 3 >= Math.max(nRed, nBlu);
      if (!scan && !hasCol && twoWay && peak < PEAK_MIN) { toPurple(cells, x0, y0, x1, y1); continue; }
      /* 位置が数画素ずれただけのもの（利用者の報告 2026-12-19：Web の画面を PDF にしたものの「DLsite」のロゴの文字が、
         見た目はほぼ同じなのに、感度を最低にしても変更として枠が付き、件数に入った）。字が1画素以上ずれると、縁に白と黒に
         近い差が出るので、上の (2) では落とせない。右をずらすと重なるなら、ずれだけとして枠も件数も出さない（色の塗りは残す）。
         書き換えた字・増えた線は、どうずらしても重ならないので残る。紙の取り込み（ずれの許容で別に守る）・写真・色だけの違いは対象外 */
      /* 色の違い（紫）を含むまとまりも、紫が「左だけ・右だけ」の 4分の1 以下なら、ずれ・太さの判定に回す。
         色の付いた字（青いリンクの文字など）が太くなると、縁にだけ少し色の違いが出る（利用者の PDF の「プライバシーポリシー」で
         赤 14・青 402・紫 14 画素）。本当に色を変えた所は、紫が大部分を占める（形は同じなので赤・青はほとんど出ない） */
      let colOk = !hasCol;
      if (hasCol) {
        let p12 = 0, p3 = 0;
        for (const c of cells) { const cx = (c % gw) * CELL, cy = ((c / gw) | 0) * CELL;
          for (let y = cy; y < Math.min(H, cy + CELL); y++) for (let x = cx, j = y * W + x; x < Math.min(W, cx + CELL); x++, j++) { const m = mask[j]; if (m === 3) p3++; else if (m) p12++; } }
        colOk = p3 * 4 <= p12;
      }
      if (!scan && !photo && colOk && (within1(cells) || shiftOnly(x0 * CELL, y0 * CELL, (x1 + 1) * CELL, (y1 + 1) * CELL))) { moved++; toPurple(cells, x0, y0, x1, y1); continue; }
      /* 写真・イラストのように画面全体に模様がある画像では、圧縮のノイズや描き直しで、輪郭という輪郭が
         少しずつ変わる。「2ます以内でつながる」でそれが次々に連結され、画像全体が1つの枠になって、
         はっきり変わった所（膝の位置など）に枠が付かなかった（利用者の報告 2026-12-05：AI で手直しした
         イラストの比較）。画像の4分の1以上を覆う大きなまとまりは、変わった画素がます目の半分以上を
         占める「濃います目」だけで、隣どうしのつながりでまとめ直す。
         白い紙の文書（写真でない組）は、ページ全体の書き換えを細かく割らないよう、これまでどおり */
      if (photo && (x1 - x0 + 1) * (y1 - y0 + 1) * CELL * CELL >= W * H * 0.25) {
        const sub = denseRegions(cells);
        if (sub.length) { spread++; regions.push(...sub); continue; }
      }
      regions.push({ x: x0 * CELL - 6, y: y0 * CELL - 6, w: (x1 - x0 + 1) * CELL + 12, h: (y1 - y0 + 1) * CELL + 12 });
    }
    /* 上から下、同じ高さの帯の中では左から右に並べる。
       「y の差が 30 未満なら x で比べる」という比べ方は、3つ以上を並べたときに順序が決まらず
       （a<b・b<c なのに a>c になりうる）、9・10・13 が 12 の後に来ることがあった（R13 が報告）。
       高さを帯に切ってから比べると、どの組でも同じ答えになる */
    const BANDY = Math.max(30, Math.round(30 * o.resF));
    regions.sort((p, q) => (Math.floor(p.y / BANDY) - Math.floor(q.y / BANDY)) || (p.x - q.x) || (p.y - q.y));
    return { img, mask, W, H, changed, ink, regions, aw: cl.width, ah: cl.height, cw: cr.width, ch: cr.height, scan, spread, moved };
  }

  /* 3x3 minimum filter (= ink dilation by 1px) */
  function minFilter(g, W, H) {
    const t = new Uint8Array(g.length), o = new Uint8Array(g.length);
    for (let y = 0; y < H; y++) {
      const r = y * W;
      for (let x = 0; x < W; x++) {
        let m = g[r + x]; if (x > 0 && g[r + x - 1] < m) m = g[r + x - 1]; if (x < W - 1 && g[r + x + 1] < m) m = g[r + x + 1]; t[r + x] = m;
      }
    }
    for (let y = 0; y < H; y++) {
      const r = y * W;
      for (let x = 0; x < W; x++) {
        let m = t[r + x]; if (y > 0 && t[r - W + x] < m) m = t[r - W + x]; if (y < H - 1 && t[r + W + x] < m) m = t[r + W + x]; o[r + x] = m;
      }
    }
    return o;
  }

  /* ---- auto alignment ---- */
  /* 自動位置合わせ：平行移動と回転（±1.2°）を推定して [dx, dy, ang] を返す */
  async function autoAlign(cl, cr) {
    const W2 = Math.max(cl.width, cr.width), H2 = Math.max(cl.height, cr.height);
    if (W2 < 64 || H2 < 64) return [0, 0, 0];
    const ink = (cv, f, ang) => {
      const w = Math.ceil(W2 / f), h = Math.ceil(H2 / f);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.scale(1 / f, 1 / f); drawR(x, cv, 0, 0, ang);
      const d = x.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 255 - ((d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8);
      return { g, w, h };
    };
    const score = (A, B, W, H, dx, dy, step) => {
      let s = 0, n = 0;
      for (let y = Math.max(0, dy); y < Math.min(H, H + dy); y += step) {
        const ra = y * W, rb = (y - dy) * W;
        for (let x = Math.max(0, dx); x < Math.min(W, W + dx); x += step) {
          const va = A[ra + x], vb = B[rb + x - dx];
          if (va | vb) { s += Math.abs(va - vb); n++; }
        }
      }
      return n ? s / n : 1e9;
    };
    // 角度ごとに処理を区切って画面に制御を返す（大きな図面で画面が固まらないように）
    const search = async (f, angs, cx, cy, R, step) => {
      const A = ink(cl, f, 0); let best = { s: 1e18 };
      for (const ang of angs) {
        await sleep(0);
        const B = ink(cr, f, ang);
        for (let dy = cy - R; dy <= cy + R; dy++) {
          await sleep(0); // 1行ごとに区切る
          for (let dx = cx - R; dx <= cx + R; dx++) {
            const sc = score(A.g, B.g, A.w, A.h, dx, dy, step);
            if (sc < best.s) best = { s: sc, dx, dy, ang };
          }
        }
      }
      return best;
    };
    const range = (c, r, st) => { const o = []; for (let v = c - r; v <= c + r + 1e-9; v += st) o.push(Math.round(v * 100) / 100); return o; };
    // 粗い段階は、描画の幅によらず同じくらいの大きさ（幅 600〜800px）に縮小して探す。
    // 探す範囲は「標準（2400px）で ±56px」に相当する実寸にそろえる（精細で遅くならないように）
    const big = Math.max(1, W2 / 2400), f1 = Math.max(4, Math.round(W2 / 600)), f2 = Math.max(3, Math.round(W2 / 800));
    const R1 = Math.ceil(56 * big / f1);
    // 1) 縮小して平行移動だけを探す
    let b = await search(f1, [0], 0, 0, R1, 1);
    // 2) 回転 -1.2～1.2°（0.1°刻み）と平行移動 ±3 を探す
    b = await search(f2, range(0, 1.2, 0.1), Math.round(b.dx * f1 / f2), Math.round(b.dy * f1 / f2), 3, 2);
    // 3) 回転を 0.02° 刻みで詰める
    b = await search(f2, range(b.ang, 0.06, 0.02), b.dx, b.dy, 1, 2);
    // 4) 原寸で平行移動 ±3
    b = await search(1, [b.ang], b.dx * f2, b.dy * f2, 3, 3);
    return [b.dx, b.dy, Math.abs(b.ang) < 0.01 ? 0 : b.ang];
  }

  /* ---- drawing ---- */
  // 表示中のページ（1ページ表示なら今のページ、全ページ表示なら描画済みのページ）
  const liveViews = () => st.slots ? st.slots.filter(s => s.v).map(s => s.v) : (st.cur ? [st.cur] : []);
  st.blinkFrame = () => { st.blinkOn = !st.blinkOn; liveViews().forEach(v => v.frame && v.frame(st.blinkOn)); };
  function stopBlink() { clearInterval(st.blink); st.blink = 0; }
  function startBlink() {
    stopBlink();
    if (st.mode === 'blink' && !$('#ovBlinkManual').checked) st.blink = setInterval(st.blinkFrame, +$('#ovBlinkMs').value);
  }
  /* ---- 表示の大きさ：幅に合わせる（fit）／縦に合わせる（fith）／倍率 ---- */
  // 描画の画素数（全ページ表示のまだ描いていないページは、仮の枠に入れた大きさ）
  const dims = el => el.tagName === 'CANVAS' ? [el.width, el.height] : [+el.dataset.w, +el.dataset.h];
  const scaleOf = el => +el.dataset.scale || st.scale || 2;
  function cssWidth(el, half) {
    const [w, h] = dims(el);
    const vw = view.clientWidth - 30, vh = view.clientHeight - 30 - (st.slots ? 24 : 0);
    if (st.zoom === 'fit') return half ? Math.max(150, (view.clientWidth - 50) / 2) : Math.max(200, vw);
    if (st.zoom === 'fith') return Math.max(100, vh) * w / h;   // 縦に合わせる：高さは左右とも同じになる
    return w * (+st.zoom) * (96 / 72) / scaleOf(el);
  }
  function placeCanvas(el, half = false) {
    el.dataset.half = half ? '1' : '';
    // 表示領域が見えていない（幅0）間は大きさを決めない。見えたときに ResizeObserver が合わせる
    if (!view.clientWidth && (st.zoom === 'fit' || st.zoom === 'fith')) { lastVW = 0; return; }
    const [w, h] = dims(el), cw = cssWidth(el, half);
    el.style.width = cw + 'px'; el.style.height = (h / w * cw) + 'px';
  }
  const sized = () => $$('canvas, .ov-ph', view);
  function mkCanvas(w, h, scale) { const d = document.createElement('canvas'); d.width = w; d.height = h; d.dataset.scale = scale; return d; }
  // 今の表示倍率（幅・縦に合わせているときも数値にする）
  function effZoom() {
    const cv = sized()[0]; if (!cv || !dims(cv)[0]) return 1;
    return cv.getBoundingClientRect().width / (dims(cv)[0] * (96 / 72) / scaleOf(cv));
  }
  function syncZoomSel() {
    const zs = $('#ovZoom'), custom = $('option[value=custom]', zs);
    if ([...zs.options].some(o => o.value === st.zoom && o.value !== 'custom')) { zs.value = st.zoom; custom.hidden = true; }
    else { custom.hidden = false; custom.textContent = Math.round(+st.zoom * 100) + '%'; zs.value = 'custom'; }
  }
  // 描き直さずに大きさだけ変える。ax, ay（表示領域の中の位置）を中心に拡大・縮小する
  function rezoom(z, ax, ay) {
    const cvs = sized();
    st.zoom = z; syncZoomSel();
    if (!cvs.length) return;
    if (ax == null) { ax = view.clientWidth / 2; ay = view.clientHeight / 2; }
    // 全ページ表示では、指した位置のページを基準にする（ページの間のすき間は拡大しないため）
    const anchor = st.slots ? (cvs.find(c => { const r = c.getBoundingClientRect(), v = view.getBoundingClientRect(); return r.bottom >= v.top + ay; }) || cvs[0]) : cvs[0];
    const vr = view.getBoundingClientRect(), r0 = anchor.getBoundingClientRect();
    const fx = (vr.left + ax - r0.left) / (r0.width || 1), fy = (vr.top + ay - r0.top) / (r0.height || 1);
    cvs.forEach(c => placeCanvas(c, c.dataset.half === '1'));
    const r1 = anchor.getBoundingClientRect();
    view.scrollLeft += r1.left + fx * r1.width - (vr.left + ax);
    view.scrollTop += r1.top + fy * r1.height - (vr.top + ay);
  }
  function zoomBy(f, ax, ay) {
    const z = Math.max(0.1, Math.min(8, effZoom() * f));
    rezoom(String(Math.round(z * 1000) / 1000), ax, ay);
  }
  // 枠の色：確認済＝緑、要確認＝赤橙、それ以外＝橙。コメントがあれば番号に ✎ を付ける
  const NOTE_COL = { ok: ['#2f9e44', 'rgba(47,158,68,.9)'], ask: ['#d9480f', 'rgba(232,89,12,.95)'], '': ['#ff6d00', 'rgba(255,152,0,.9)'] };
  function drawBoxesOn(c, regions, sel = -1, ids = null) {
    regions.forEach((r, i) => {
      const nv = ids && ids[i] ? Notes.get(ids[i]) : null, col = NOTE_COL[nv ? nv.st : ''];
      c.lineWidth = i === sel ? 6 : 3; c.strokeStyle = i === sel ? col[0] : col[1];
      c.strokeRect(r.x, r.y, r.w, r.h);
      c.fillStyle = i === sel ? col[0] : col[1]; c.font = 'bold 20px sans-serif';
      const label = String(i + 1) + (nv && nv.st === 'ok' ? ' ✓' : nv && nv.st === 'ask' ? ' !' : '') + (nv && nv.text ? ' ✎' : ''), tw = c.measureText(label).width + 10;
      c.fillRect(r.x, r.y - 24, tw, 24); c.fillStyle = '#fff'; c.fillText(label, r.x + 5, r.y - 5);
    });
  }
  /* 検査範囲の外（ヘッダー・フッターとして外した上端・下端の帯）を灰色で覆う。チェックボックスで切り替える
     （利用者の要望 2026-12-19「検出範囲として外す場合に検査範囲外をグレーアウトしてください。オン・オフできるチェックボックスを」） */
  function bandOfView(v) {
    if (!v || !$('#ovHfShade').checked || Settings.get('hfSkip') === 'off' || !v.pgH) return null;
    const c0 = v.cl || v.cr; if (!c0) return null;
    const h = c0.height, k = h / v.pgH, b0 = App.hfBand(0), b1 = App.hfBand(1);
    const top = Math.max(b0.top, b1.top) * k, bot = Math.max(b0.bottom, b1.bottom) * k;
    const left = Math.max(b0.left || 0, b1.left || 0) * k, right = Math.max(b0.right || 0, b1.right || 0) * k, w = c0.width;
    return top >= 1 || bot >= 1 || left >= 1 || right >= 1 ? { top, bot, left, right, h, w } : null;
  }
  function shadeBand(c, v) {
    const b = bandOfView(v); if (!b) return;
    const W = c.canvas.width;
    c.save(); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.fillStyle = 'rgba(96,104,116,.42)';
    const t = b.top >= 1 ? Math.round(b.top) : 0, bt = b.bot >= 1 ? Math.round(b.bot) : 0;
    if (t) c.fillRect(0, 0, W, t);
    if (bt) c.fillRect(0, Math.round(b.h - bt), W, bt);
    // 左端・右端は、上下の帯と重ねて濃くしないよう、その間だけ塗る
    if (b.left >= 1) c.fillRect(0, t, Math.round(b.left), Math.round(b.h - bt) - t);
    if (b.right >= 1) c.fillRect(Math.round(b.w - b.right), t, Math.round(b.right), Math.round(b.h - bt) - t);
    c.restore();
  }
  function drawBoxes(v) {
    if (!v) return liveViews().forEach(drawBoxes);
    if (v.side) return drawSide(v);
    if (!v.out || !v.base || st.mode !== 'diff') return;
    const c = v.out.getContext('2d');
    c.putImageData(v.base.img, 0, 0); shadeBand(c, v);
    if ($('#ovBoxes').checked) drawBoxesOn(c, v.regions, v.regIdx, v.noteIds);
  }
  // 色付け：濃い部分（線・文字）を指定の色にした画像（白はそのまま）
  const tintCache = new WeakMap();
  function tinted(cv, color) {
    let m = tintCache.get(cv); if (!m) tintCache.set(cv, m = new Map());
    if (m.has(color)) return m.get(color);
    if (m.size >= 2) m.clear();
    const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height;
    const c = t.getContext('2d'); c.drawImage(cv, 0, 0); c.globalCompositeOperation = 'lighten'; c.fillStyle = color; c.fillRect(0, 0, t.width, t.height);
    m.set(color, t); return t;
  }
  // 並べて表示：左はそのまま、右は位置合わせした状態で並べ、変更箇所に色と枠を付ける
  function drawSide(v) {
    if (!v) return liveViews().forEach(drawSide);
    const sd = v.side; if (!sd) return;
    const hl = $('#ovSideHl').checked && sd.res, boxes = $('#ovBoxes').checked && sd.res;
    /* 変更箇所に色を付けた画像は、今のページの分だけ覚えておく。枠の選択・確認の状態を変えるたびに
       全画素を塗り直していたため、並べて表示では押してから反映まで待たされた（利用者の報告 2026-12-19） */
    const ck = hl ? sd.res : null, cache = hl && sd.hlCache && sd.hlCache.res === ck ? sd.hlCache : null;
    const ims = [];
    sd.canvases.forEach((cv, k) => {
      const c = cv.getContext('2d');
      if (cache) c.putImageData(cache.ims[k], 0, 0);
      else {
        c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
        if (k === 0) c.drawImage(v.cl, 0, 0); else drawR(c, v.cr, v.dx, v.dy, v.ang);
        if (hl) {
          const im = c.getImageData(0, 0, cv.width, cv.height), d = im.data, m = sd.res.mask, want = k + 1;
          const col = k ? [26, 115, 232] : [229, 50, 45];
          for (let j = 0; j < m.length; j++) if (m[j] === want) { const q = j * 4; d[q] = col[0]; d[q + 1] = col[1]; d[q + 2] = col[2]; }
          else if (m[j] === 3) { const q = j * 4; d[q] = (d[q] + 156) >> 1; d[q + 1] = (d[q + 1] + 54) >> 1; d[q + 2] = (d[q + 2] + 181) >> 1; } // 色の変化：その色を残して紫を混ぜる
          c.putImageData(im, 0, 0); ims.push(im);
        }
      }
      shadeBand(c, v);
      if (boxes) drawBoxesOn(c, v.regions, v.regIdx, v.noteIds);
      /* 左を動かすときは、描いた2枚をそろって逆向きにずらす（左がずれ、右は元の位置に見える）。
         比べた結果（色・枠）は左の位置で求めてあるので、描いた絵ごと動かす */
      if (moveL() && (v.dx || v.dy || v.ang)) {
        const tmp = document.createElement('canvas'); tmp.width = cv.width; tmp.height = cv.height; tmp.getContext('2d').drawImage(cv, 0, 0);
        c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); drawR(c, tmp, -v.dx, -v.dy, -v.ang); tmp.width = 0;
      }
    });
    if (!cache) sd.hlCache = hl && v === st.cur && ims.length === 2 ? { res: ck, ims } : null;
  }
  const pctText = p => p < 0.01 ? '0.01%未満' : (p >= 100 ? '100' : p >= 10 ? p.toFixed(1) : p.toFixed(2)) + '%';
  /* 左右のページの大きさが大きく違うときの注意。同じ幅に縮めて重ねるので、中身の倍率がずれて全面が差になる
     （4回目のレビューで R12 が、トンボ付き 230×317mm と仕上がり 210×297mm で全面が差になると報告） */
  const mm = pt => Math.round(pt * 25.4 / 72);
  function sizeNote(a, b) {
    if (!a || !b || !a.w || !b.w) return '';
    const ra = a.w / a.h, rb = b.w / b.h;
    if (Math.abs(a.w - b.w) < a.w * 0.02 && Math.abs(a.h - b.h) < a.h * 0.02) return '';
    return `左右でページの大きさが違います（左 ${mm(a.w)}×${mm(a.h)}mm ／ 右 ${mm(b.w)}×${mm(b.h)}mm）。`
      + `同じ幅にそろえて重ねるため、${Math.abs(ra - rb) > 0.02 ? '縦横の比も違い、' : ''}中身の大きさがずれて差が多く出ます`;
  }
  function resultHtml(res, autoMsg) {
    const pct = res.ink ? Math.min(100, res.changed / res.ink * 100) : 0;
    // 見落としやすい場合の注意：スキャンは、ずれを許す分だけ小さな文字の違いを拾えない。Word・Excel などは元の見た目ではない
    const notes = [];
    if (res.scan) notes.push('紙を取り込んだ画像の比較では、小さな文字1字の違い（数字の 8 と 9 など）に枠が付かないことがあります。大事な数字は「並べて表示」「点滅」でも確かめてください');
    if (res.W && res.cw && res.ch && ((res.aw > res.ah * 1.15 && res.ch > res.cw * 1.15) || (res.ah > res.aw * 1.15 && res.cw > res.ch * 1.15))) notes.unshift('左右でページの向き（縦・横）が違います。90°回った文書は、重ね合わせでは合わせられません（向きをそろえた文書で比べてください）');
    // ページの大きさが違うと、同じ幅に縮めて重ねるので中身の倍率がずれ、全面が差になる（トンボ付き↔仕上がりなど）
    else if (res.sizeNote) notes.unshift(res.sizeNote);
    if (res.shrinkNote) notes.push(res.shrinkNote);
    // 検査範囲（ヘッダー・フッターの帯）を外して比べていることを、結果に出す（黙って狭めない）
    if (res.band && (res.band.top >= 1 || res.band.bot >= 1 || res.band.left >= 1 || res.band.right >= 1)) {
      const bb = res.band, mmv = bb.mm || {}, parts = [['上端', 'top'], ['下端', 'bot'], ['左端', 'left'], ['右端', 'right']].filter(q => bb[q[1]] >= 1)
        .map(q => mmv[q[1]] != null ? `${q[0]} ${mmv[q[1]]}mm` : `${q[0]} ${Math.round(bb[q[1]])}px`);
      notes.push(`検査範囲を狭めています：${parts.join('・')} は比べていません`
        + `（ヘッダー・フッターを外す設定）。全体を比べるには、右の「検査範囲」を「ページ全体」にしてください`);
    } else if (Settings.get('hfSkip') !== 'off' && !visualPair()) {
      notes.push('ヘッダー・フッターを外す設定ですが、この組では帯を決められませんでした（文字の位置が取れないため）。'
        + '「検査範囲」を「端の幅で外す」にすると、指定した mm で外せます');
    }
    // 「戻して比べています」と書くと、そのあと利用者が許容を 3px に上げても文言が食い違う（R02 B5 と同じ指摘）
    if (res.spread) notes.push('画像全体に細かな違い（圧縮のノイズ・描き直しなど）があり、ひとつながりになるため、'
      + 'はっきり変わった部分（色を塗った部分が密に集まった所）だけに枠を付けています。細かな違いは色の塗りで確かめてください');
    if (res.moved) notes.push(`位置のずれ・文字の太さの違いだけの ${res.moved} か所は、紫で示し、変更には数えていません`);
    autoMsg += notes.map(t => `<br><span class="muted" style="color:#8a5a00">※ ${t}</span>`).join('');
    return (res.regions.length
      ? `<b style="color:#b42318">${res.regions.length} 箇所</b>の変更を検出<br><span class="muted">変化量: ${pctText(pct)}（文字・図の部分に対する割合）</span>`
      : (res.changed ? `<b>目立った変更はありません</b><br><span class="muted">わずかな差 ${pctText(pct)}（位置ずれや描画の違い）</span>` : '<b style="color:#21752f">✓ 差異は見つかりませんでした</b>')) + autoMsg;
  }

  /* ---- 1組のページを描く（1ページ表示・全ページ表示で共通） ---- */
  // 描画・位置合わせ・差分の計算。途中で状態が変わったら（世代番号が進んだら）null を返す
  // 左右のファイルの組（読み込みの途中で片側だけ入れ替わったら、その途中の結果は使わない）
  const fileKeys = () => `${S[0] ? S[0].key : ''}||${S[1] ? S[1].key : ''}`;
  /* 差分の計算結果を、描いた左の画像ごとに覚えておく（同じページへ戻ったとき・表示の切り替えで計算し直さない）。
     比べ方の条件（感度・許容・位置合わせなど）を鍵にし、右の画像も同じときだけ使う。左の画像が捨てられれば一緒に消える */
  const dcache = new WeakMap();
  function diffCached(cl, cr, k) {
    const m = dcache.get(cl), e = m && m.get(k);
    return e && e.cr === cr ? e.res : null;
  }
  function diffKeep(cl, cr, k, res) {
    let m = dcache.get(cl); if (!m) dcache.set(cl, m = new Map());
    if (m.size >= 4) m.delete(m.keys().next().value);
    m.set(k, { cr, res });
  }
  // o.noDiff：差分を計算しない（覚えてあれば使う）。並べて表示の全ページ表示で、先に画像だけ出すのに使う
  async function prepare(pl, pr, l, r, gen, o = {}) {
    const fk = fileKeys(), stale = () => gen !== st.gen || fk !== fileKeys();
    const pgL = pl && l >= 0 ? pl[l] : null, pgR = pr && r >= 0 ? pr[r] : null;
    const W = renderWidth(pgL, pgR), scale = W / Math.max(pgL ? pgL.w : 0, pgR ? pgR.w : 0), resF = resFactor(pgL, pgR), tolF = tolFactor(pgL, pgR);
    const [cl, cr] = await Promise.all([pgL ? renderAt(0, l, W) : null, pgR ? renderAt(1, r, W) : null]);
    if (stale()) return null;
    // 位置合わせ：手動・自動で決めた量をページの組ごとに覚える。スキャンは初回に自動で合わせる
    const key = `${l}:${r}`;
    let off = [0, 0, 0], autoMsg = '';
    // 一度合わせた組に戻ったときも、同じ説明を出す（消えると、位置合わせが外れたのかと不安になる。R13 が報告）
    if (cl && cr) { await checkPages(key, l, r); if (stale()) return null; }
    if (st.align.has(key)) { off = st.align.get(key); autoMsg = st.alignMsg.get(key) || ''; }
    else if (cl && cr && pairScan(key) && photoPair(cl, cr)) {
      st.align.set(key, off);
      autoMsg = '<br><span class="muted">写真のような画像のため、自動の位置合わせはしていません（ずれているときは「自動位置合わせ」を押してください）</span>';
      st.alignMsg.set(key, autoMsg);
    }
    else if (cl && cr && pairScan(key)) {
      off = st.slots ? await autoAlign(cl, cr) : await withBusy('スキャン画像の位置を合わせています…', () => autoAlign(cl, cr));
      if (stale()) return null;
      st.align.set(key, off);
      /* 紙を取り込んだ画像なら、必ずどこかしらずれる。自動で合わせた結果が「X0・Y0・回転0」なら、
         それは紙ではなく、画面から書き出した画像（入稿用の PDF など）。
         紙向けの比べ方（2段階のしきい値＋ずれの許容2px）のままだと、
         写真の差し替えや「20％→25％」のような小さな文字の変更まで消えてしまう
         （5回目のレビューで R16 が「差異は見つかりませんでした」と断言されたと報告。
          ずれの許容を 0 にすると、同じ組で 2 箇所・1,819 画素の差が出ることを確認）。
         最初の組で分かった時点で、ずれの許容を 0 に戻し、その理由を画面に出す */
      if (off[0] === 0 && off[1] === 0 && !off[2] && inked(cl) && inked(cr)) st.notPaper.set(key, 'exact');
      const jpegOnly = S.every(s => s && s.kind === 'image') && S.some(s => s.lossy);
      const fmt = S.some(s => s && /jpeg/.test(s.mime || '')) ? 'JPEG' : '劣化のある WebP';
      if (!st.notPaper.has(key)) autoMsg = `<br><span class="muted">${jpegOnly ? `${fmt} は写真や紙の取り込みに使う形式のため、ずれを許して` : '紙を取り込んだ画像のため、'}自動で位置合わせしました（X ${off[0]} / Y ${off[1]}px${off[2] ? ` / 回転 ${off[2]}°` : ''}）`
        + `${jpegOnly ? '。画面から書き出した図なら、「ずれの許容」を 0 にすると小さな違いも拾えます' : ''}</span>`;
      st.alignMsg.set(key, autoMsg);
    }
    /* 「ずれの許容」を 0 から 3px に上げても「ずれを許さずに比べています」と出たままだった
       （5回目のレビューで R02 が報告）。いまの許容を文言に反映する */
    if (!autoMsg && cl && cr && !pairScan(key) && (visualPair() || st.notPaper.has(key))) {
      const tol = tolFor(key), why = st.notPaper.get(key);
      autoMsg = '<br><span class="muted">' + (why === 'vector' ? 'このページは線や文字を図形で描いた（紙の取り込みではない）ため、'
        : why === 'exact' ? 'この組はぴったり重なる画像（紙の取り込みではない）として、' : 'ぴったり重なる画像として、')
        + (tol > 0 ? `${tol}px までのずれを許して比べています（細かな違いも拾うには「ずれの許容」を 0 にしてください）`
          : 'ずれを許さずに比べています（位置がずれているときは「自動位置合わせ」を押してください）')
        + '</span>';
    }
    const [dx, dy, ang] = off;
    let res = null;
    if (cl && cr && (st.mode === 'diff' || sideNeedsDiff())) {
      const bd = bandPx(pgL, pgR, cl.height), thr = thrVal(), faint = $('#ovFaint').checked;
      const ptol = tolFor(key), pscan = pairScan(key);
      const dk = [thr, faint, dx, dy, ang, resF, tolF, bd.top, bd.bot, bd.left, bd.right, colorCheck(), ptol, pscan].join(':');
      res = diffCached(cl, cr, dk);
      if (!res && o.noDiff) return { l, r, cl, cr, dx, dy, ang, res: null, lite: true, autoMsg, scale, resF, both: !!(pl && pr),
        pgW: (pgL || pgR) ? (pgL || pgR).w : 0, pgH: (pgL || pgR) ? (pgL || pgR).h : 0 };
      if (!res) {
        res = await diffImage(cl, cr, thr, faint, { dx, dy, ang, resF, tolF, tol: ptol, scan: pscan, bandTop: bd.top, bandBot: bd.bot, bandLeft: bd.left, bandRight: bd.right });
        res.band = bd;
        if (stale()) return null;
        diffKeep(cl, cr, dk, res);
      }
      res.sizeNote = sizeNote(pgL, pgR);
      /* 7,000万画素の画像を 2400×1680（約1/17）に縮めて比べていたのに、その案内がなかった（R19 が報告）。
         縮めると細い線・小さな文字の違いは消えるので、どれだけ縮めたかと、精細にする手だてを出す */
      // 画像のページは w が「96dpi の画素を 72dpi の点として見た値」（実画素の 0.75 倍）なので、
      // 案内には srcW（実際の画素数）を使う。11,000px の画像を「8,250px 幅」と言っていた（5回目で R19 が報告）
      const srcW = Math.max(pgL ? (pgL.srcW || pgL.w) : 0, pgR ? (pgR.srcW || pgR.w) : 0), dstW = res.W;
      if (srcW > dstW * 1.3 && [0, 1].every(i => S[i] && S[i].kind === 'image')) {
        res.shrinkNote = `元の画像より小さく描いて比べています（${fmtNum(srcW)}px 幅 → ${fmtNum(dstW)}px 幅。面積で約 1/${Math.round((srcW / dstW) ** 2)}）。`
          + '細い線や小さな文字の違いは消えることがあります。'
          // すでに「精細」を選んでいるのに「精細にすると、より細かく比べられます」と出ていた（5回目で R19 が報告）
          + (Settings.get('ovRes') === 'high' ? 'これが「精細」での上限です（これ以上大きくすると描けなくなるため）'
            : '解像度を「精細（〜4000px）」にすると、より細かく比べられます');
      }
    }
    // pgW・pgH：紙の大きさ（pt）。枠の位置から「どの行か」を引くのに使う
    return { l, r, cl, cr, dx, dy, ang, res, autoMsg, scale, resF, both: !!(pl && pr),
      pgW: (pgL || pgR) ? (pgL || pgR).w : 0, pgH: (pgL || pgR) ? (pgL || pgR).h : 0 };
  }
  const sideNeedsDiff = () => st.mode === 'side' && ($('#ovSideHl').checked || $('#ovBoxes').checked);
  // 表示用の要素を組み立てる（v.el）。差分の枠・点滅・スワイプはページごとの v に持たせる
  function compose(d) {
    const v = { ...d, regions: [], regIdx: -1, out: null, base: null, side: null, frame: null, drawSwipe: null, stats: '', noteIds: [] };
    const { cl, cr, dx, dy, ang } = d;
    if (!cl || !cr) {
      const pair = document.createElement('div'); pair.className = 'pair';
      /* 並べて表示では、片側だけのページもその側に置き、反対側は空けておく
         （真ん中に1枚だけ置くと、左右どちらのページか分かりにくい。利用者の報告 2026-12-19） */
      if (st.mode === 'side' && d.both) {
        const c = cl || cr, x = mkCanvas(c.width, c.height, d.scale); x.getContext('2d').drawImage(c, 0, 0); placeCanvas(x, true);
        const blank = document.createElement('div'); blank.className = 'ov-ph ov-blank';
        blank.dataset.w = c.width; blank.dataset.h = c.height; blank.dataset.scale = d.scale;
        blank.textContent = cl ? '右にはないページ（削除）' : '左にはないページ（追加）'; placeCanvas(blank, true);
        for (const e of cl ? [x, blank] : [blank, x]) { const col = document.createElement('div'); col.className = 'pcol'; col.appendChild(e); pair.appendChild(col); }
        v.el = pair;
        v.stats = cl ? '<b>左だけにあるページです</b><br><span class="muted">右では削除されています</span>' : '<b>右だけにあるページです</b><br><span class="muted">右で追加されたページです</span>';
        return v;
      }
      for (const c of [cl, cr]) if (c) { const x = mkCanvas(c.width, c.height, d.scale); x.getContext('2d').drawImage(c, 0, 0); placeCanvas(x, false); pair.appendChild(x); }
      v.el = pair;
      v.stats = d.both ? (cl ? '<b>左だけにあるページです</b><br><span class="muted">右では削除されています</span>' : '<b>右だけにあるページです</b><br><span class="muted">右で追加されたページです</span>') : '片側のみ読み込まれています';
      return v;
    }
    const W2 = Math.max(cl.width, cr.width + Math.max(0, dx)), H2 = Math.max(cl.height, cr.height + Math.max(0, dy));
    if (st.mode === 'side') {
      const pair = document.createElement('div'); pair.className = 'pair';
      /* 左右をそれぞれの枠に入れ、横のスクロールを連動させる。
         1本の帯にしていたため、拡大すると「左の右半分」と「右の左半分」が並び、別の場所を見比べてしまっていた
         （4回目のレビューで R12・R13 が報告） */
      const cols = [0, 1].map(() => { const c = document.createElement('div'); c.className = 'pcol'; pair.appendChild(c); return c; });
      const canvases = [0, 1].map(i => { const x = mkCanvas(W2, H2, d.scale); placeCanvas(x, true); cols[i].appendChild(x); return x; });
      let syncing = false;
      cols.forEach((c, i) => c.addEventListener('scroll', () => {
        if (syncing) return; syncing = true;
        cols[1 - i].scrollLeft = c.scrollLeft;
        requestAnimationFrame(() => { syncing = false; });
      }, { passive: true }));
      v.side = { canvases, res: d.res }; v.regions = d.res ? d.res.regions : []; v.out = canvases[0]; v.el = pair;
      v.noteIds = d.res ? v.regions.map(g => Notes.ovId(d.l, d.r, g, d.res.W, d.res.H)) : [];
      canvases.forEach(cv => cv.addEventListener('click', e => pickRegion(v, cv, e)));
      drawSide(v);
      v.stats = d.res ? resultHtml(d.res, d.autoMsg) : d.lite ? '<span class="muted">変更箇所を調べています…</span>' : '並べて表示中';
      // 色を変えた所を見たいときは、色付けを外せることを書いておく（最初からオンで、元の色が分からなかった。R16 が報告）
      if (st.mode === 'side' && $('#ovSideHl').checked) v.stats += '<br><span class="muted">元の色を見るときは「変更箇所を色で表示」のチェックを外してください（枠だけになります）</span>';
      return v;
    }
    const out = mkCanvas(W2, H2, d.scale), c = out.getContext('2d');
    v.out = out; v.el = out;
    const tint = $('#ovTint').checked, colL = $('#ovColL').value, colR = $('#ovColR').value;
    if (st.mode === 'diff') {
      v.base = d.res; v.regions = d.res.regions;
      v.noteIds = v.regions.map(g => Notes.ovId(d.l, d.r, g, d.res.W, d.res.H));
      out.addEventListener('click', e => pickRegion(v, out, e));
      drawBoxes(v);
      v.stats = resultHtml(d.res, d.autoMsg);
    } else if (st.mode === 'overlay') {
      // 色付け：左右の線をそれぞれの色にして乗算で重ねる（重なった線は濃く、片側だけの線はその色で見える）
      c.fillStyle = '#fff'; c.fillRect(0, 0, W2, H2); c.drawImage(tint ? tinted(cl, colL) : cl, 0, 0);
      /* 色付けのときは、右の濃さ 50％以上で右の色をそのままの濃さで乗算する（以前は 50％の濃さで乗算していたため、
         右だけの線が薄く、重なった線も左の色に見えて、右の色が効いていないように見えた）。50％未満では薄くしていく */
      const op = +$('#ovOpacity').value / 100;
      c.globalAlpha = tint ? Math.min(1, op * 2) : op; if (tint) c.globalCompositeOperation = 'multiply';
      drawR(c, tint ? tinted(cr, colR) : cr, dx, dy, ang);
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; shadeBand(c, v);
      v.stats = '左の上に右を半透明で重ねています' + (tint ? '<br><span class="muted">色：左＝左の色、右＝右の色、重なった線は濃く表示</span>' : '');
    } else if (st.mode === 'swipe') {
      const L = tint ? tinted(cl, colL) : cl, R = tint ? tinted(cr, colR) : cr;
      v.drawSwipe = () => {
        const x = Math.round(W2 * +$('#ovSwipe').value / 100);
        c.fillStyle = '#fff'; c.fillRect(0, 0, W2, H2); c.drawImage(L, 0, 0);
        c.save(); c.beginPath(); c.rect(x, 0, W2 - x, H2); c.clip(); c.fillStyle = '#fff'; c.fillRect(x, 0, W2 - x, H2); drawR(c, R, dx, dy, ang); c.restore();
        shadeBand(c, v);
        c.fillStyle = '#1f6feb'; c.fillRect(x - 2, 0, 4, H2);
        // 境界のつまみ（手のひらツールのときも、ここをドラッグすれば境界を動かせる）
        const kr = Math.max(14, Math.round(W2 * 0.012)), ky = Math.round(H2 / 2);
        c.beginPath(); c.arc(x, ky, kr, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#fff'; c.lineWidth = Math.max(2, kr / 6); c.beginPath();
        c.moveTo(x - kr * 0.25, ky - kr * 0.45); c.lineTo(x - kr * 0.6, ky); c.lineTo(x - kr * 0.25, ky + kr * 0.45);
        c.moveTo(x + kr * 0.25, ky - kr * 0.45); c.lineTo(x + kr * 0.6, ky); c.lineTo(x + kr * 0.25, ky + kr * 0.45); c.stroke();
        c.font = 'bold 22px sans-serif'; c.fillStyle = tint ? colL : 'rgba(180,35,24,.9)'; c.fillText('◀ 左', Math.max(8, x - 80), 30); c.fillStyle = tint ? colR : 'rgba(11,87,176,.9)'; c.fillText('右 ▶', Math.min(W2 - 70, x + 12), 30);
      };
      v.drawSwipe();
      // 境界は全ページ共通（どのページで動かしても、表示中のページすべてに反映）
      const move = e => { const rc = out.getBoundingClientRect(); $('#ovSwipe').value = Math.max(0, Math.min(100, (e.clientX - rc.left) / rc.width * 100)); drawSwipes(); };
      // 手のひらツールのときは、境界の線の近く（±16px）をつかんだときだけ境界を動かし、それ以外は表示位置を動かす。
      // 指のときも同じ（線の近く ±28px）。それ以外の所を指でなぞると、画面のスクロール（全ページ表示で次のページへ）になる
      const nearEdge = e => { const rc = out.getBoundingClientRect(); return Math.abs(e.clientX - (rc.left + rc.width * +$('#ovSwipe').value / 100)) <= (e.pointerType === 'touch' ? 28 : 16); };
      let drag = false, dragId = -1;
      out.addEventListener('pointerdown', e => {
        if (e.button !== 0 || ((st.hand || e.pointerType === 'touch') && !nearEdge(e))) return;
        e.preventDefault(); e.stopPropagation(); drag = true; dragId = e.pointerId; out.setPointerCapture(e.pointerId); move(e);
      });
      out.addEventListener('pointermove', e => {
        /* 指のときは e.buttons が 0 で届くことがあり、押した所で止まっていた（4回目のレビューで R18 が報告）。
           つかんでいるかどうかは drag と捕まえた pointerId で見る（マウスは pointerup で必ず外れる） */
        if (drag && e.pointerId === dragId) move(e);
        else out.classList.toggle('edge', st.hand && nearEdge(e));
      });
      const end = () => { drag = false; dragId = -1; };
      out.addEventListener('pointerup', end); out.addEventListener('pointercancel', end);
      out.classList.add('swipe');
      v.stats = TOUCH ? '境界の線（つまみ）を左右に動かして、左と右を見比べます' : '画像上をドラッグして境界を動かせます<br><span class="muted">「移動」がオンのときは、境界の線（つまみ）をドラッグします</span>';
    } else if (st.mode === 'blink') {
      v.frame = on => {
        c.fillStyle = '#fff'; c.fillRect(0, 0, W2, H2);
        if (on) drawR(c, cr, dx, dy, ang); else c.drawImage(cl, 0, 0);
        shadeBand(c, v);
        c.font = 'bold 26px sans-serif'; c.fillStyle = on ? 'rgba(11,87,176,.95)' : 'rgba(180,35,24,.95)';
        c.fillText(on ? '右' : '左', 14, 34);
      };
      v.frame(st.blinkOn);
      out.addEventListener('click', () => { if (!st.hand) st.blinkFrame(); });
      v.stats = $('#ovBlinkManual').checked ? (TOUCH ? '画像をタップすると左右を切り替えます' : '画像をクリック（または Space）で左右を切り替えます') : `左右を交互に表示しています（変わった部分がちらつきます）。画像の${TOUCH ? 'タップ' : 'クリック'}でも切り替えられます`;
    }
    placeCanvas(out);
    return v;
  }
  const drawSwipes = () => liveViews().forEach(v => v.drawSwipe && v.drawSwipe());
  // 今のページ（パネルの結果・位置合わせ・前後の変更の対象）を切り替える
  function setCurrent(v) {
    // 色付けを覚えておくのは今のページだけ（メモリを使いすぎないように）
    if (st.cur && st.cur !== v && st.cur.side) st.cur.side.hlCache = null;
    st.cur = v;
    st.l = v.l; st.r = v.r; st.dx = v.dx; st.dy = v.dy; st.ang = v.ang; st.scale = v.scale; st.resF = v.resF;
    st.cl = v.cl; st.cr = v.cr; st.out = v.out; st.base = v.base; st.side = v.side; st.regions = v.regions; st.regIdx = v.regIdx;
    showOffset();
    $('#ovStats').innerHTML = v.stats;
    renderOvNotes();
    takeWant(v);
  }
  function selectPages(pl, pr) {
    fillSelect($('#ovLPage'), pl ? pl.length : 0, st.l); fillSelect($('#ovRPage'), pr ? pr.length : 0, st.r);
  }
  const EMPTY = '<div class="pv-empty" style="color:#f2f4f6">左右にPDFまたは画像を読み込むと、ページを重ねて変更箇所を検出します<br><span style="font-size:12.5px">スキャン画像（PNG/JPEG）同士や、PDFとスキャン画像の比較にも使えます</span></div>';

  const BINARY = '<div class="pv-empty" style="color:#f2f4f6">バイナリとして読み込んだファイルは、重ね合わせでは比べられません<br><span style="font-size:12.5px">「テキスト」タブで、中身（16進表示）の違いを確かめられます</span></div>';
  const hasBinary = () => S.some(s => s && s.kind === 'binary');
  /* 重ね合わせは画素を重ねる機能なので、使えるのは左右とも PDF か画像のときだけ（要件 FR-OV-01）。
     Word・Excel・PowerPoint・テキストは、取り出した文字を A4 に組み直した画像を重ねることになり、
     元の見た目とは似ても似つかず、1文字増えただけで以降が全部ずれて全面が差になる。
     v1.5.14 までは注意書きを出すだけだったが、それでは誤解を招くため、比較そのものをしない */
  const OVOK = ['pdf', 'image'];
  const ovUsable = () => S[0] && S[1] && S.every(s => OVOK.includes(s.kind));
  const NOT_OV = () => {
    const bad = [0, 1].filter(i => S[i] && !OVOK.includes(S[i].kind));
    const what = bad.map(i => `${i ? '右' : '左'}の「${esc(S[i].name)}」（${{ docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', text: 'テキスト', binary: 'バイナリ' }[S[i].kind] || S[i].kind}）`).join('と');
    return '<div class="pv-empty" style="color:#f2f4f6">重ね合わせで比べられるのは、<b>左右とも PDF または画像</b>のときだけです'
      + `<br><span style="font-size:12.5px">${what ? what + 'は、' : 'Word・Excel・PowerPoint・テキストは、'}`
      + '文書から取り出した文字を組み直した表示になり、元の見た目とは違うため対象外です。<br>'
      + '中身の違いは［テキスト］で比べてください。見た目で比べたいときは、元のアプリから PDF に出力するか、'
      + '画面を画像として保存してから読み込んでください</span>'
      + '<br><button id="ovGoText" style="margin-top:10px">テキスト比較へ</button></div>';
  };
  /* 対象外のときは、どの入口でも同じ言葉で断る。v1.5.16 までは入口ごとに言うことが違い、
     ［自動位置合わせ］は「左右に文書を読み込んでください」（読み込んでいるのに）、
     ［レポート］は断らずに出力まで通っていた（5回目のレビューで R06・R07 が報告） */
  const NOT_OV_MSG = '重ね合わせで比べられるのは、左右とも PDF または画像のときだけです（Word・Excel・テキストは、取り出した文字を組み直した表示になり、画素では比べられません）';
  const refuseOv = () => { toast(NOT_OV_MSG, false, 8000); return true; };
  const showNotOv = () => {
    view.innerHTML = NOT_OV();
    const b = $('#ovGoText'); if (b) b.onclick = () => App.setTab('text');
  };
  function update(...a) { return Pending.run(update_, this, a); } // 処理中の数を数える（自動テスト用）
  async function update_() {
    st.dirty = false; stopBlink();
    const gen = ++st.gen;
    if (hasBinary()) { dropSlots(); st.cur = null; view.innerHTML = BINARY; $('#ovStats').textContent = '—'; $('#ovMatchInfo') && ($('#ovMatchInfo').textContent = ''); return; }
    syncPanelEnabled();
    if (S[0] && S[1] && !ovUsable()) {
      dropSlots(); st.cur = null; showNotOv(); $('#ovStats').textContent = NOT_OV_MSG;
      // 調べていないのに「ページの挿入・削除はありません」と出ていた（5回目のレビューで R20 が報告）
      $('#ovMatchInfo') && ($('#ovMatchInfo').textContent = '');
      mapOn && showMap(false); return;
    }
    const pl = await pages(0).catch(() => null), pr = await pages(1).catch(() => null);
    if (gen !== st.gen) return;
    selectPages(pl, pr);
    if (!pl && !pr) { dropSlots(); st.cur = null; view.innerHTML = EMPTY; $('#ovStats').textContent = '—'; return; }
    if (st.scroll) return buildScroll(pl, pr, gen);
    if (st.mode === 'blink') st.blinkOn = false; // 左から表示する
    let d;
    try { d = await prepare(pl, pr, st.l, st.r, gen); }
    catch (e) { if (gen === st.gen) { dropSlots(); view.innerHTML = `<div class="pv-empty">描画に失敗しました: ${esc(e.message || '')}</div>`; } return; }
    if (!d) return;
    // 差分画像は表示を消す前に計算する（計算中も前の結果を見られるように）
    const v = compose(d);
    dropSlots(); view.innerHTML = ''; view.appendChild(v.el);
    setCurrent(v);
    startBlink();
    mapCur();
    planScan();
  }

  /* ---- 全ページ表示：全ページを縦に並べ、見えているページだけを描く ---- */
  let io = null;
  let heading = null; // ページへ移動している途中の、向かっている組（下の scrollToSlot の説明を参照）
  function dropSlots() { if (io) { io.disconnect(); io = null; } st.slots = null; st.curSlot = null; heading = null; }
  const pairLabel = p => `左 ${p.l < 0 ? '—' : p.l + 1} ／ 右 ${p.r < 0 ? '—' : p.r + 1}`;
  async function buildScroll(pl, pr, gen) {
    planScan();
    const pairs = pl && pr ? await pagePairs(pl, pr) : (pl || pr).map((_, i) => ({ l: pl ? i : -1, r: pr ? i : -1 }));
    if (gen !== st.gen) return;
    if (st.mode === 'blink') st.blinkOn = false;
    // 今のページの、ページ内のどこを見ていたかを覚えておき、組み立て直した後も同じ位置を表示する
    const cs = st.slots && st.curSlot, keep = cs && cs.p.l === st.l && cs.p.r === st.r ? keepPos() : null;
    dropSlots();
    const list = document.createElement('div'); list.className = 'ov-scroll';
    const half = st.mode === 'side';
    st.slots = pairs.map((p, k) => {
      const el = document.createElement('div'); el.className = 'ov-page'; el.dataset.k = k;
      const head = document.createElement('div'); head.className = 'ov-pghead';
      head.innerHTML = `<span>${pairLabel(p)}</span>` + (p.l < 0 ? '<span class="tag add">右で追加</span>' : p.r < 0 ? '<span class="tag del">右で削除</span>' : '');
      const body = document.createElement('div'); body.className = 'pair';
      // まだ描いていないページは、ページの大きさの仮の枠で場所を取っておく
      const pgL = pl && p.l >= 0 ? pl[p.l] : null, pgR = pr && p.r >= 0 ? pr[p.r] : null, pg = pgL || pgR;
      const W = renderWidth(pgL, pgR), sc = W / Math.max(pgL ? pgL.w : 0, pgR ? pgR.w : 0);
      const n = half && pl && pr ? 2 : 1;   // 並べて表示では、片側だけのページも左右2枠（反対側は空ける）
      for (let i = 0; i < n; i++) {
        const ph = document.createElement('div'); ph.className = 'ov-ph'; ph.textContent = '描画中…';
        ph.dataset.w = Math.round(pg.w * sc); ph.dataset.h = Math.round(pg.h * sc); ph.dataset.scale = sc;
        placeCanvas(ph, half && n === 2); body.appendChild(ph);
      }
      el.append(head, body); list.appendChild(el);
      return { k, p, el, head, body, v: null, near: false, busy: false };
    });
    view.innerHTML = ''; view.appendChild(list);
    // 開いたときは今のページへ
    let k0 = st.slots.findIndex(s => s.p.l === st.l && s.p.r === st.r);
    if (k0 < 0) k0 = Math.max(0, st.slots.findIndex(s => (st.l >= 0 && s.p.l === st.l) || (st.l < 0 && s.p.r === st.r)));
    st.curSlot = null;
    if (keep && st.slots[keep.k] && st.slots[keep.k].p.l === st.l && st.slots[keep.k].p.r === st.r) { restorePos(keep); markCurrent(st.slots[keep.k]); } else scrollToSlot(k0, false);
    io = new IntersectionObserver(ents => {
      for (const e of ents) { const s = st.slots && st.slots[+e.target.dataset.k]; if (s) s.near = e.isIntersecting; }
      trimSlots(); pump(gen);
    }, { root: view, rootMargin: '200% 0px' });
    st.slots.forEach(s => io.observe(s.el));
    onScroll();
    startBlink();
  }
  function keepPos() {
    const s = st.curSlot || st.slots[0], vr = view.getBoundingClientRect(), r = s.el.getBoundingClientRect();
    return { k: s.k, f: (vr.top - r.top) / (r.height || 1) };
  }
  function restorePos(kp) {
    const s = st.slots[kp.k]; if (!s) return;
    const vr = view.getBoundingClientRect(), r = s.el.getBoundingClientRect();
    view.scrollTop += r.top - vr.top + kp.f * r.height;
  }
  /* ページへの移動（滑らかなスクロール）の途中であることを覚えておく。heading：向かっている組と、向かい始めた時刻。
     ・着くまでは、途中で通るページを「今のページ」にしない（ページ番号の欄が、通過するページの番号に次々と変わらないように）
     ・途中で別のスクロール（上のページの描画が終わったときの表示位置の補正）が入ると、滑らかなスクロールはそこで打ち切られる。
       そのときは向かい直す（以前は、目的のページの手前で止まったままになることがあった） */
  const slotTop = s => view.scrollTop + s.el.getBoundingClientRect().top - view.getBoundingClientRect().top - 6;
  function scrollToSlot(k, smooth = true) {
    const s = st.slots[k]; if (!s) return;
    if (smooth) { heading = { s, t: performance.now() }; view.scrollTo({ top: slotTop(s), behavior: 'smooth' }); }
    else { heading = null; view.scrollTop = slotTop(s); }
    markCurrent(s);
  }
  // 利用者が自分でスクロールし始めたら、向かうのをやめる
  for (const ty of ['wheel', 'pointerdown', 'touchstart', 'keydown']) view.addEventListener(ty, () => { heading = null; }, { passive: true });
  // 見えていないページの描画は捨てる（メモリを使いすぎないように）。仮の枠に戻す
  function releaseSlot(s) {
    if (!s.v) return;
    // 並べて表示では、ページは左右の列（.pcol）の中にある。列の中の絵を見る
    // （列そのものを見ていて、大きさが取れず、仮の枠が壊れていた。Gemini のコードレビュー No.7）
    const els = [...s.body.children].map(el => el.classList.contains('pcol') ? (el.querySelector('canvas, .ov-ph') || el) : el);
    for (const c of $$('canvas', s.body)) { const w = c.width, h = c.height; c.dataset.w = c.dataset.w || w; c.dataset.h = c.dataset.h || h; }
    const ph = els.map(el => { const x = document.createElement('div'); x.className = 'ov-ph'; x.textContent = '描画中…'; x.dataset.w = el.width || el.dataset.w; x.dataset.h = el.height || el.dataset.h; x.dataset.scale = el.dataset.scale; placeCanvas(x, el.dataset.half === '1'); return x; });
    // 描いた画素のメモリをすぐ手放す（要素を外しただけでは、ガベージコレクションまで残る）
    for (const c of $$('canvas', s.body)) c.width = c.height = 0;
    s.body.replaceChildren(...ph); s.v = null;
  }
  /* 描いたページは、画面から離れてもすぐには捨てない（戻ったときに「描画中…」で待たされないように。
     スマホの並べて表示で、スクロールのたびに読み込みが起きると報告された）。
     描いた画素の合計が KEEP_PX を超えたら、今のページから遠いものから仮の枠に戻す。画面の近くのページは捨てない */
  let KEEP_PX = 48e6;
  // 並べて表示では、絵は列（.pcol）の中にあるので、中まで数える（直下だけ数えて常に 0 になり、メモリを手放さなかった。Gemini No.7）
  const slotPx = s => $$('canvas', s.body).reduce((n, c) => n + c.width * c.height, 0);
  function trimSlots() {
    if (!st.slots) return;
    const c = st.curSlot ? st.curSlot.k : 0;
    const kept = st.slots.filter(s => s.v).sort((a, b) => Math.abs(b.k - c) - Math.abs(a.k - c));
    let px = kept.reduce((n, s) => n + slotPx(s), 0);
    for (const s of kept) { if (px <= KEEP_PX) break; if (s.near) continue; px -= slotPx(s); releaseSlot(s); }
  }
  // 先読み：画面の近くを描き終えたら、手が空いているあいだに今のページの先（下へ4ページ・上へ2ページ）も描いておく
  const AHEAD = 4, BEHIND = 2;
  const wanted = (s, c) => s.near || (s.k - c <= AHEAD && c - s.k <= BEHIND);
  // 近くにあるページを、今のページに近い順に1つずつ描く
  let pumping = false;
  function pump(...a) { return Pending.run(pump_, this, a); } // 処理中の数を数える（自動テスト用）
  async function pump_(gen) {
    if (pumping) return; pumping = true;
    try {
      const pl = await pages(0).catch(() => null), pr = await pages(1).catch(() => null);
      while (st.slots && gen === st.gen) {
        const c = st.curSlot ? st.curSlot.k : 0;
        /* 描く順：①画面の近くでまだ描いていないページ（並べて表示では、差分を待たずに画像だけ先に出す）
           ②画面の近くで、差分（変更箇所の色・枠）がまだのページ ③先読み（今のページの先） */
        const near = (a, b) => Math.abs(a.k - c) - Math.abs(b.k - c), open = s => !s.failed && (!s.v || s.v.lite);
        const todo = st.slots.filter(s => s.near && !s.v && !s.failed).sort(near)[0]
          || st.slots.filter(s => s.near && s.v && s.v.lite && !s.failed).sort(near)[0]
          || st.slots.filter(s => wanted(s, c) && open(s)).sort(near)[0];
        if (!todo) break;
        // 先読みは、画面の操作（スクロール・指の動き）の邪魔をしないよう、少し間を空けてから
        if (!todo.near) { await sleep(60); if (!st.slots || gen !== st.gen) break; if (st.slots.some(s => s.near && open(s))) continue; }
        let d;
        try { d = await prepare(pl, pr, todo.p.l, todo.p.r, gen, { noDiff: st.mode === 'side' && todo.near && !todo.v }); }
        catch (e) { todo.body.innerHTML = `<div class="pv-empty">描画に失敗しました: ${esc(e.message || '')}</div>`; todo.failed = true; continue; }
        if (!d || gen !== st.gen || !st.slots) break;
        if (!wanted(todo, st.curSlot ? st.curSlot.k : 0)) continue;
        if (todo.v && todo.v.lite && d.res) { finishSlot(todo, d.res); continue; }
        fillSlot(todo, compose(d));
        trimSlots();
        await sleep(0);
      }
    } finally { pumping = false; }
    // 描いている間に世代が変わっていたら、新しい一覧で描き直す
    if (st.slots && gen !== st.gen && io) pump(st.gen);
  }
  function fillSlot(s, v) {
    /* 描いている間に位置合わせが変わったら（ほかの設定を変えた直後に X を入れたときなど）、描いた結果は古い。
       そのまま今のページにすると、入れた値が 0 に戻って見えた。新しい値で描き直す */
    const al = st.align.get(`${v.l}:${v.r}`);
    if (al && v.cl && v.cr && (al[0] !== v.dx || al[1] !== v.dy || al[2] !== v.ang)) { redrawSlot(s); return; }
    // 今見ている位置より上のページの大きさが変わっても、表示位置がずれないようにする
    const vr = view.getBoundingClientRect(), above = s.el.getBoundingClientRect().bottom <= vr.top + 1, h0 = s.el.offsetHeight;
    s.v = v; s.body.replaceChildren(...(v.el.classList && v.el.classList.contains('pair') ? [...v.el.children] : [v.el]));
    // 高さが変わったときだけ補正する（差が 0 でも scrollTop に代入すると、進行中の滑らかなスクロールが打ち切られる）
    const dh = s.el.offsetHeight - h0;
    if (above && dh) view.scrollTop += dh;
    // ページへ移動している途中なら、向かい直す（補正で打ち切られた分と、高さが変わって行き先がずれた分）
    if (dh && heading && st.slots && st.slots.includes(heading.s)) view.scrollTo({ top: slotTop(heading.s), behavior: 'smooth' });
    if (v.regions && v.regions.length && v.l >= 0 && v.r >= 0 && st.mode !== 'blink') {
      if (!$('.tag.diff', s.head)) s.head.insertAdjacentHTML('beforeend', `<span class="tag diff">${v.regions.length} 箇所</span>`);
    }
    if (st.curSlot === s) setCurrent(v);
  }
  // 画像だけ先に出したページに、差分の結果（変更箇所の色・枠）を書き足す。表示の要素はそのまま（横のスクロール位置を保つ）
  function finishSlot(s, res) {
    const v = s.v;
    v.lite = false; v.res = res; v.side.res = res; v.regions = res.regions; v.regIdx = -1;
    v.noteIds = v.regions.map(g => Notes.ovId(v.l, v.r, g, res.W, res.H));
    v.stats = resultHtml(res, v.autoMsg);
    if ($('#ovSideHl').checked) v.stats += '<br><span class="muted">元の色を見るときは「変更箇所を色で表示」のチェックを外してください（枠だけになります）</span>';
    drawSide(v);
    if (v.regions.length && !$('.tag.diff', s.head)) s.head.insertAdjacentHTML('beforeend', `<span class="tag diff">${v.regions.length} 箇所</span>`);
    if (st.curSlot === s) setCurrent(v);
  }
  // 表示領域の上から 1/3 の位置にあるページを「今のページ」にする
  function markCurrent(s) {
    if (st.curSlot === s) return;
    if (st.curSlot) st.curSlot.el.classList.remove('cur');
    st.curSlot = s; s.el.classList.add('cur');
    if (s.v) setCurrent(s.v);
    else {
      st.cur = null; st.l = s.p.l; st.r = s.p.r; st.cl = st.cr = st.out = st.base = st.side = null; st.regions = [];
      const off = st.align.get(`${s.p.l}:${s.p.r}`) || [0, 0, 0]; [st.dx, st.dy, st.ang] = off; showOffset();
      $('#ovStats').innerHTML = '<span class="muted">描画しています…</span>';
    }
    $('#ovLPage').value = String(st.l); $('#ovRPage').value = String(st.r);
    if (io) pump(st.gen); // 今のページが変わったら、その先を先読みする
  }
  function onScroll() {
    if (!st.slots) return;
    if (heading) {
      // 着いた（いちばん下までしか行けないときは、そこまで）ら、今のページはそのまま（向かった先のページ）。
      // 3秒たっても着かない・一覧が作り直されたときは、向かうのをやめて、見えている位置で決め直す
      const arrived = Math.abs(view.scrollTop - Math.max(0, Math.min(slotTop(heading.s), view.scrollHeight - view.clientHeight))) < 3;
      const alive = st.slots.includes(heading.s) && performance.now() - heading.t < 3000;
      if (arrived || !alive) heading = null;
      if (arrived || alive) return;
    }
    const vr = view.getBoundingClientRect(), y = vr.top + Math.min(vr.height / 3, 200);
    let s = st.slots.find(q => q.el.getBoundingClientRect().bottom > y) || st.slots[st.slots.length - 1];
    if (s) markCurrent(s);
  }
  view.addEventListener('scroll', () => { if (st.slots) onScroll(); }, { passive: true });
  // 1ページだけ描き直す（位置合わせを変えたとき）
  function redrawSlot(...a) { return Pending.run(redrawSlot_, this, a); } // 処理中の数を数える（自動テスト用）
  async function redrawSlot_(s) {
    const gen = st.gen, pl = await pages(0).catch(() => null), pr = await pages(1).catch(() => null);
    const d = await prepare(pl, pr, s.p.l, s.p.r, gen);
    if (d && st.slots && gen === st.gen) { const t = $('.tag.diff', s.head); if (t) t.remove(); fillSlot(s, compose(d)); }
  }
  // 1ページ表示はそのページを描き直し、全ページ表示はそのページまでスクロールする
  function go() {
    if (!st.slots) return update();
    let k = st.slots.findIndex(s => s.p.l === st.l && s.p.r === st.r);
    if (k < 0) k = st.slots.findIndex(s => (st.l >= 0 && s.p.l === st.l) || (st.l < 0 && s.p.r === st.r));
    if (k >= 0) scrollToSlot(k);
  }
  function setScroll(on) {
    st.scroll = on; Settings.set('ovScroll', on);
    $$('#ovViewSw button').forEach(b => setOn(b, (b.dataset.v === 'scroll') === on));
    update();
  }
  $$('#ovViewSw button').forEach(b => b.onclick = () => setScroll(b.dataset.v === 'scroll'));

  /* ---- 手のひらツール・ホイール ---- */
  function setHand(on) {
    st.hand = on; view.classList.toggle('hand', on);
    $('#ovHand').classList.toggle('on', on); $('#ovHand').setAttribute('aria-pressed', on);
  }
  $('#ovHand').onclick = () => setHand(!st.hand);
  // 通常：ホイール＝縦スクロール、Shift＋ホイール＝横スクロール（ブラウザの標準）、Ctrl＋ホイール＝拡大・縮小
  // 手のひらツール：ホイール＝拡大・縮小。表示領域の上では、ブラウザの Ctrl＋ホイール（ページの拡大）より優先する
  view.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey && !st.hand) return;
    e.preventDefault();
    const r = view.getBoundingClientRect();
    zoomBy(Math.exp(-Math.max(-300, Math.min(300, e.deltaY)) * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  // スマートフォン・タブレット：2本指で広げる・つまむと、指の間を中心に拡大・縮小する
  pinchZoom(view, (f, x, y) => zoomBy(f, x, y));
  // ドラッグで表示位置を動かす（手のひらツール、または中ボタン）
  let pan = null;
  view.addEventListener('pointerdown', e => {
    if (!((st.hand && e.button === 0) || e.button === 1)) return;
    e.preventDefault(); view.setPointerCapture(e.pointerId);
    pan = { x: e.clientX, y: e.clientY, sl: view.scrollLeft, st: view.scrollTop, moved: false }; view.classList.add('panning');
  });
  view.addEventListener('pointermove', e => {
    if (!pan) return;
    if (Math.abs(e.clientX - pan.x) + Math.abs(e.clientY - pan.y) > 3) pan.moved = true;
    view.scrollLeft = pan.sl - (e.clientX - pan.x); view.scrollTop = pan.st - (e.clientY - pan.y);
  });
  const endPan = () => { if (pan && pan.moved) st.panAt = Date.now(); pan = null; view.classList.remove('panning'); };
  view.addEventListener('pointerup', endPan); view.addEventListener('pointercancel', endPan);

  /* いま何番目の変更箇所にいるかを、読み上げにも伝える（見た目は枠が太くなるだけだった。4回目のレビューで R17 が報告） */
  function sayRegion(v) {
    const n = v && v.regions ? v.regions.length : 0;
    if (n && v.regIdx >= 0) $('#busyLive').textContent = `変更箇所 ${v.regIdx + 1} / ${n}`;
  }
  /* 前・次の変更：このページの最後（最初）まで来たら、変更のある次（前）のページへ移り、その最初（最後）の箇所を選ぶ。
     片側だけのページ（追加・削除）にも止まる。最後のページの最後の箇所（最初のページの最初の箇所）で止まる
     （利用者の要望 2026-12-19。以前はページの中で最初の箇所に戻っていた） */
  let seek = 0;
  function gotoRegion(d) {
    if (st.mode !== 'diff' && st.mode !== 'side') return toast('前・次の変更は「違いを色分け」と「並べて表示」で使えます');
    const v = st.cur, n = v && v.regions ? v.regions.length : 0;
    if (n) {
      const to = v.regIdx < 0 ? (d > 0 ? 0 : n - 1) : v.regIdx + d;
      if (to >= 0 && to < n) return selectRegion(v, to, true);
    }
    return seekPage(d);
  }
  async function seekPage(d) {
    const pairs = allPairs(); if (!pairs.length) return;
    const my = ++seek, k0 = pairIndex(pairs);
    let shown = false;
    const tm = setTimeout(() => { if (my === seek) { shown = true; $('#busyLive').textContent = '変更のあるページを探しています…'; toast(d > 0 ? '次の変更を探しています…' : '前の変更を探しています…'); } }, 400);
    try {
      for (let j = k0 + d; j >= 0 && j < pairs.length; j += d) {
        const p = pairs[j];
        if (p.l < 0 || p.r < 0) return arrive(p, d, true);
        const info = await regionsFor(p.l, p.r);
        if (my !== seek) return;
        if (info && info.regions.length) return arrive(p, d, false);
      }
      if (my === seek) toast(d > 0 ? 'これが最後の変更箇所です' : 'これが最初の変更箇所です', false, 3500);
    } finally { clearTimeout(tm); if (shown && my === seek) $('#busyLive').textContent = ''; }
  }
  function arrive(p, d, one) {
    st.wantReg = one ? null : { l: p.l, r: p.r, last: d < 0 };
    st.l = p.l; st.r = p.r; go();
    if (one) toast(p.l < 0 ? `右の ${p.r + 1} ページは右だけにあるページです（追加）` : `左の ${p.l + 1} ページは左だけにあるページです（削除）`, false, 3500);
  }
  // ページを移ってきたとき、そのページの最初（前へ戻ったときは最後）の変更箇所を選ぶ
  function takeWant(v) {
    const w = st.wantReg; if (!w || v.l !== w.l || v.r !== w.r) return;
    if (v.lite || (st.mode === 'side' && v.side && !v.side.res)) return;   // まだ変更箇所を調べていない（調べ終えたら、もう一度来る）
    st.wantReg = null;
    const n = v.regions ? v.regions.length : 0; if (!n) return;
    requestAnimationFrame(() => { if (st.cur === v) selectRegion(v, w.last ? n - 1 : 0, true); });
  }

  // 変更箇所を選ぶ（枠を太くし、「結果」パネルの入力欄をその箇所にする）。scroll なら表示位置も合わせる
  function selectRegion(v, i, scroll) {
    v.regIdx = i; if (v === st.cur) st.regIdx = i;
    sayRegion(v);
    drawBoxes(v);
    if (v !== st.cur && st.slots) { const s = st.slots.find(q => q.v === v); if (s) markCurrent(s); }
    renderOvNotes();
    if (!scroll) return;
    heading = null; // ページへ移動している途中でも、ここからは変更箇所へ向かう（ページの先頭へ向かい直さない）
    const r = v.regions[i], o = v.out.getBoundingClientRect(), vr = view.getBoundingClientRect(), k = o.width / v.out.width;
    view.scrollTo({ top: view.scrollTop + o.top - vr.top + r.y * k - view.clientHeight / 3, left: view.scrollLeft + o.left - vr.left + r.x * k - view.clientWidth / 3, behavior: 'smooth' });
  }
  // 画像のクリックで、その位置の変更箇所を選ぶ（手のひらツールのとき・ドラッグのあとは選ばない）
  function pickRegion(v, cv, e) {
    if (st.hand || Date.now() - (st.panAt || 0) < 300) return;
    const rc = cv.getBoundingClientRect(), k = cv.width / rc.width, m = 10 * k;
    const sh = v.side && moveL() ? [v.dx, v.dy] : [0, 0]; // 並べて表示で左を動かしているときは、絵をずらした分を戻す
    const x = (e.clientX - rc.left) * k + sh[0], y = (e.clientY - rc.top) * k + sh[1];
    const i = v.regions.findIndex(g => x >= g.x - m && x <= g.x + g.w + m && y >= g.y - 24 * k - m && y <= g.y + g.h + m);
    if (i >= 0) selectRegion(v, i, false);
  }
  /* ---- 変更箇所の一覧とコメント（「結果」パネル） ---- */
  /* 変更箇所の位置。中心だけを丸めて出していたため、大きさの違う別の箇所が同じ表示になっていた
     （5番と7番がどちらも「横91%・縦70%」。4回目のレビューで R17 が報告）。
     どこからどこまでかを出すと、重なる箇所も見分けられる */
  function regionPos(g, res) {
    const r = (a, b, t) => { const p = Math.round(a / t * 100), q = Math.round((a + b) / t * 100); return p === q ? `${p}%` : `${p}〜${q}%`; };
    return `横 ${r(g.x, g.w, res.W)}・縦 ${r(g.y, g.h, res.H)}`;
  }
  /* 枠に重なる行の文字（手がかり）。文字のある PDF どうしのときだけ取れる。
     4回目・5回目の利用者レビューで、のべ8人から「ページ3の2箇所」では報告に使えないので
     「どの行か」「近くの文字」を添えてほしいと要望された（FR-R4-10・FR-R5-04・FR-R5-05） */
  const CLUE_MAX = 54;
  const clueCut = x => { const t = (x || '').replace(/\s+/g, ' ').trim(); return t.length > CLUE_MAX ? t.slice(0, CLUE_MAX) + '…' : t; };
  function regionClue(v, g, res) {
    if (!v || v.l < 0 || v.r < 0 || !res || !res.W) return null;
    // 枠（描いた画像の画素）→ 紙の pt。y は上から下なので、下端からの値に直す
    const kx = (v.pgW || 0) / res.W, ky = (v.pgH || 0) / res.H;
    if (!kx || !ky) return null;
    const box = { x0: g.x * kx, x1: (g.x + g.w) * kx, y0: (v.pgH - (g.y + g.h) * ky), y1: (v.pgH - g.y * ky) };
    const a = App.pdfLineAt(0, v.l, box), b = App.pdfLineAt(1, v.r, box);
    if (!a && !b) return null;
    const ta = a ? clueCut(a.text) : '', tb = b ? clueCut(b.text) : '';
    return { left: ta, right: tb, same: ta === tb };
  }
  // 手がかりを1行の文にする（一覧・レポート・読み上げで同じ言い方にする）
  function clueText(c) {
    if (!c) return '';
    if (c.same) return c.left ? `「${c.left}」の行` : '';
    return `「${c.left || '（なし）'}」→「${c.right || '（なし）'}」`;
  }
  function renderOvNotes() {
    const box = $('#ovNotes'); if (!box) return;
    const v = st.cur;
    if (!v || !v.noteIds || !v.noteIds.length || !(v.base || (v.side && v.side.res))) { box.innerHTML = ''; return; }
    const res = v.base || v.side.res;
    box.innerHTML = `<div class="ov-nt-h muted">変更箇所を選ぶと、確認の状態とひとことを付けられます（画像の枠の${TOUCH ? 'タップ' : 'クリック'}でも選べます）</div>` +
      v.regions.map((g, i) => {
        const cl2 = clueText(regionClue(v, g, res));
        return `<div class="nt-item${i === v.regIdx ? ' cur' : ''}${noteCls(v.noteIds[i])}" data-i="${i}">`
          + `<div class="nt-h"><b>${i + 1}</b><span class="muted">${regionPos(g, res)}</span></div>`
          + (cl2 ? `<div class="ov-clue">${esc(cl2)}</div>` : '')
          + `<div class="nt-sum">${Notes.chip(v.noteIds[i])}</div></div>`;
      }).join('');
    const cur = $(`.nt-item[data-i="${v.regIdx}"]`, box);
    if (cur) { const cc = clueText(regionClue(v, v.regions[v.regIdx], res));
      cur.appendChild(Notes.editor(v.noteIds[v.regIdx], `左 ${v.l + 1} ページ ／ 右 ${v.r + 1} ページ　変更箇所 ${v.regIdx + 1}（${regionPos(v.regions[v.regIdx], res)}）${cc ? '　' + cc : ''}`)); }
    $$('.nt-item', box).forEach(el => el.addEventListener('click', e => { if (!e.target.closest('.nt-ed')) selectRegion(v, +el.dataset.i, true); }));
  }
  const noteCls = id => { const nv = Notes.get(id); return !nv ? '' : nv.st === 'ok' ? ' nt-ok' : nv.st === 'ask' ? ' nt-ask' : ' nt-c'; };
  Notes.on(id => {
    if (App.tab !== 'overlay') return;
    // 確認の状態を変えた箇所のあるページだけを描き直す（全ページを描き直すと、押してから反映まで待たされる）
    if (id) liveViews().filter(x => x.noteIds && x.noteIds.includes(id)).forEach(x => drawBoxes(x)); else drawBoxes();
    const v = st.cur, box = $('#ovNotes');
    if (!v || !box) return;
    const i = id ? v.noteIds.indexOf(id) : -1;
    if (i >= 0) { const it = $(`.nt-item[data-i="${i}"]`, box); if (it) { it.className = `nt-item${i === v.regIdx ? ' cur' : ''}${noteCls(id)}`; $('.nt-sum', it).innerHTML = Notes.chip(id); } }
    else if (!id) renderOvNotes();
  });

  // 比べるページの組（対応付けが有効ならその結果、なければ同じページ番号どうし）
  async function pagePairs(pl, pr) {
    const pairs = await ensureMatch();
    if (pairs) return pairs;
    return Array.from({ length: Math.max(pl.length, pr.length) }, (_, i) => ({ l: i < pl.length ? i : -1, r: i < pr.length ? i : -1 }));
  }
  // 1組を、1ページずつ表示したときと同じ解像度・位置合わせで調べる（件数をそろえるため）
  async function analyzePair(pl, pr, p, stop) {
    if (p.l < 0 || p.r < 0) return { ...p, kind: p.l < 0 ? 'add' : 'del', regs: 0, pct: 0 };
    const W = renderWidth(pl[p.l], pr[p.r]), fk = fileKeys();
    const a = await renderAt(0, p.l, W), b = await renderAt(1, p.r, W);
    const key = `${p.l}:${p.r}`;
    await checkPages(key, p.l, p.r); if (stop() || fk !== fileKeys()) return null;
    let off = st.align.get(key);
    if (!off) {
      off = pairScan(key) && !photoPair(a, b) ? await autoAlign(a, b) : [0, 0, 0]; if (stop()) return null;
      if (fk !== fileKeys()) return null; // 途中でファイルが変わった：位置合わせの結果を、新しいファイルの組に残さない
      if (pairScan(key)) {
        if (off[0] === 0 && off[1] === 0 && !off[2] && inked(a) && inked(b)) st.notPaper.set(key, 'exact');
        st.align.set(key, off);
      }
    }
    const bdS = bandPx(pl[p.l], pr[p.r], a.height);
    const res = await diffImage(a, b, thrVal(), $('#ovFaint').checked, { dx: off[0], dy: off[1], ang: off[2], resF: resFactor(pl[p.l], pr[p.r]), tolF: tolFactor(pl[p.l], pr[p.r]), tol: tolFor(key), scan: pairScan(key), bandTop: bdS.top, bandBot: bdS.bot, bandLeft: bdS.left, bandRight: bdS.right });
    return { ...p, kind: 'pair', regs: res.regions.length, pct: res.ink ? res.changed / res.ink * 100 : 0, res, off };
  }
  /* ---- ページ表示・注釈タブ用：ページの組の変更箇所を、各ページの座標（pt）で返す ---- */
  // 結果は、ファイル・感度・許容・解像度が同じあいだ覚えておく。同じ組を同時に頼まれたら同じ計算を待つ
  const rcache = new Map();
  function regionsFor(l, r) {
    if (!ovUsable()) return Promise.resolve(null);   // 画素の比較ができない組み合わせ（PDF・画像以外）
    const key = `${st.gen0}:${l}:${r}:${thrVal()}:${$('#ovTolPx').value}:${Settings.get('ovRes')}:${colorCheck()}`
      + `:${Settings.get('hfSkip')}:${Settings.get('hfTop')}:${Settings.get('hfBottom')}:${Settings.get('hfLeft')}:${Settings.get('hfRight')}`;
    if (!rcache.has(key)) {
      if (rcache.size > 200) rcache.clear();
      rcache.set(key, (async () => {
        const pl = await pages(0), pr = await pages(1);
        if (!pl || !pr || !pl[l] || !pr[r]) return null;
        const a = await analyzePair(pl, pr, { l, r }, () => false);
        if (!a) return null;
        const res = a.res, off = a.off || [0, 0, 0], W = renderWidth(pl[l], pr[r]);
        const sL = W / pl[l].w, sR = W / pr[r].w, cw = W, ch = Math.round(pr[r].h * sR);
        const ids = res.regions.map(g => Notes.ovId(l, r, g, res.W, res.H));
        // 左：描画の画素 → pt。右：位置合わせ（回転→平行移動）を逆にたどってから pt
        const cos = Math.cos(-off[2] * Math.PI / 180), sin = Math.sin(-off[2] * Math.PI / 180);
        const back = (x, y) => { const px = x - off[0] - cw / 2, py = y - off[1] - ch / 2; return [cos * px - sin * py + cw / 2, sin * px + cos * py + ch / 2]; };
        const toPt = (side, g) => {
          if (!side) return { x: g.x / sL, y: g.y / sL, w: g.w / sL, h: g.h / sL };
          const c = [back(g.x, g.y), back(g.x + g.w, g.y), back(g.x, g.y + g.h), back(g.x + g.w, g.y + g.h)];
          const xs = c.map(q => q[0]), ys = c.map(q => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
          return { x: x0 / sR, y: y0 / sR, w: (Math.max(...xs) - x0) / sR, h: (Math.max(...ys) - y0) / sR };
        };
        const W2 = res.W, H2 = res.H;
        return { l, r, regions: res.regions.map(({ x, y, w, h }) => ({ x, y, w, h })), ids, toPt, pos: g => `横 ${Math.round((g.x + g.w / 2) / W2 * 100)}%・縦 ${Math.round((g.y + g.h / 2) / H2 * 100)}%` };
      })().catch(e => { console.warn('regionsFor', e); return null; }));
    }
    return rcache.get(key);
  }
  /* ---- 全ページの差分を自動で調べる ----
     左右を読み込んで重ね合わせを開いたら、裏で全ページの差分を調べ始める。
     始めの2組を調べた時間から全体の時間を見積もり、1分を超えそうなら、そこで止めて続けるかを尋ねる
     （利用者の要望 2026-12-19「ページ数が少ないときは自動で走り、多ければ確認を取る。1分待たされるとイライラするので、そこが基準」）。
     見積もりはページ数ではなく実際にかかった時間で行う（ページの大きさ・解像度・端末の速さで大きく変わるため） */
  st.autoSec = 60;   // 自動で調べてよい時間（秒）。試験では短くして、尋ねる流れを確かめる
  let planned = null, declinedAt = null;   // declinedAt：「あとで」と答えたファイルの組（その組では、もう尋ねない）
  function planScan() {
    const key = String(st.gen0);
    if (!Settings.get('ovAutoScan')) return;
    if (planned === key || st.scanning || declinedAt === key || !S[0] || !S[1] || !ovUsable() || hasBinary()) return;
    planned = key;
    setTimeout(() => { if (planned === key && String(st.gen0) === key && !st.scanning && App.tab === 'overlay') scan({ auto: true }); }, 800);
  }
  const minText = sec => (sec < 90 ? `約 ${Math.max(1, Math.round(sec / 10) * 10)} 秒` : `約 ${Math.round(sec / 60)} 分`);
  async function scan(opt = {}) {
    if (opt instanceof Event) opt = {};
    if (st.scanning) { st.scanning = false; return; }
    if (hasBinary()) return toast('中身を読めない形式のファイルは、重ね合わせで比べられません（PDF か画像を使ってください）');
    if (!ovUsable()) return refuseOv();
    const pl = await pages(0).catch(() => null), pr = await pages(1).catch(() => null);
    if (!pl || !pr) return toast('左右に文書を読み込んでください');
    const res = $('#ovScanRes'), btn = $('#ovScan');
    st.scanning = true; $('.lbl', btn).textContent = '中止'; res.innerHTML = '';
    const my = st.scanId = (st.scanId || 0) + 1, alive = () => st.scanning && st.scanId === my;
    const pairs = await pagePairs(pl, pr), rows = [], gen0 = st.gen0;
    const nBoth = pairs.filter(p => p.l >= 0 && p.r >= 0).length;
    let t0 = performance.now(), done = 0, asked = !opt.auto, declined = 0;
    for (let k = 0; k < pairs.length && alive(); k++) {
      res.innerHTML = `<span class="muted">${opt.auto ? '全ページを自動で調べています' : '調べています'}… ${k + 1} / ${pairs.length}</span>`;
      // 進み具合は横の欄のいちばん下に出るので、1枚目のときに見える所まで送る（1280×720 で隠れていた。R14 が報告）
      if (!k && !opt.auto) res.scrollIntoView({ block: 'nearest' });
      const p = pairs[k], both = p.l >= 0 && p.r >= 0;
      const r = await analyzePair(pl, pr, p, () => !alive());
      if (!r || !alive() || st.gen0 !== gen0) break;
      delete r.res; rows.push(r);
      if (both) done++;
      // 自動のとき：2組（または3秒）調べたところで全体の時間を見積もり、1分を超えそうなら尋ねる
      const el = (performance.now() - t0) / 1000;
      if (!asked && both && (done >= 2 || el >= 3) && done < nBoth) {
        asked = true;
        const total = el / done * nBoth, rest = el / done * (nBoth - done);
        if (total > st.autoSec) {
          const go = await modal({ title: '全ページの差分を調べますか？', html: `全 ${nBoth} 組のページを調べると、あと${minText(rest)}かかる見込みです。<br><span class="muted">調べている間も、画面の操作はできます。あとで「全ページの差分を調べる」から始めることもできます。</span>`, buttons: [{ label: 'あとで', value: false }, { label: '続けて調べる', primary: true, value: true }] });
          if (!alive() || st.gen0 !== gen0) break;
          if (!go) { declined = total; declinedAt = String(gen0); st.scanning = false; break; }
          t0 = performance.now() - el * 1000;
        }
      }
      await sleep(0);
    }
    if (st.scanId !== my) return;   // 新しい一括チェックが始まった（この結果は古い組のもの）
    const stopped = !st.scanning; st.scanning = false; $('.lbl', btn).textContent = '全ページの差分を調べる';
    if (st.gen0 !== gen0) { res.innerHTML = ''; return; }
    if (declined) {
      res.innerHTML = `<span class="muted">時間がかかるため、全ページの差分は自動では調べませんでした（全部で${minText(declined)}の見込み）。「全ページの差分を調べる」で始められます</span>`;
      return;
    }
    const mx = Math.max(1, ...rows.map(r => r.pct));
    const changedPages = rows.filter(r => r.regs > 0).length, adds = rows.filter(r => r.kind === 'add').length, dels = rows.filter(r => r.kind === 'del').length;
    const pg = v => v < 0 ? '<span class="muted">—</span>' : v + 1;
    res.innerHTML = `<div style="margin-bottom:4px">${stopped ? '（途中で中止）' : ''}変更ありのページ: <b>${changedPages}</b> / ${rows.filter(r => r.kind === 'pair').length}` +
      (adds ? `<br><span style="color:#1a5fb4">追加されたページ: <b>${adds}</b></span>` : '') + (dels ? `<br><span style="color:#b42318">削除されたページ: <b>${dels}</b></span>` : '') +
      (pl.length !== pr.length && !PageMatch.ready() ? `<br><span style="color:#b42318">ページ数が違います（左 ${pl.length} / 右 ${pr.length}）</span>` : '') + '</div>' +
      `<table class="scan-table"><tr><th>左</th><th>右</th><th>箇所</th><th style="width:45%">変化量</th></tr>` +
      rows.map((r, k) => `<tr data-k="${k}"><td>${pg(r.l)}</td><td>${pg(r.r)}</td><td>${r.kind === 'add' ? '<b style="color:#1a5fb4">追加</b>' : r.kind === 'del' ? '<b style="color:#b42318">削除</b>' : r.regs ? `<b style="color:#b42318">${r.regs}</b>` : '<span class="muted">0</span>'}</td><td>${r.kind === 'pair' ? `<div class="barw"><span class="bt"><span class="bar" style="width:${r.regs ? Math.max(3, r.pct / mx * 100) : 0}%"></span></span>${r.regs ? `<span class="pv">${pctText(r.pct)}</span>` : ''}</div>` : ''}</td></tr>`).join('') + '</table>';
    /* 行を押したら、今の表示方法（透かし重ね・点滅など）のまま、その組へ移る。
       以前は「違いを色分け」に切り替えていたが、見ていた表示方法が変わってしまう（利用者の指摘 2026-12-20） */
    const goPair = go;
    const open = tr => { const r = rows[+tr.dataset.k]; st.l = r.l; st.r = r.r; goPair(); };
    $$('tr[data-k]', res).forEach(tr => {
      // 行は Tab で選べ、Enter・Space で開ける
      tr.tabIndex = 0; tr.title = 'このページの組を表示'; tr.onclick = () => open(tr);
      tr.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); open(tr); } };
    });
    // 結果は画面の下のほうに出るので、見える所まで送り、読み上げにも伝える（自動のときは、見ている所を動かさない）
    if (!opt.auto) res.scrollIntoView({ block: 'nearest' });
    const said = `${stopped ? '途中で中止しました。' : '全ページを調べました。'}変更ありのページ ${changedPages} / ${rows.filter(r => r.kind === 'pair').length}${adds ? `、追加されたページ ${adds}` : ''}${dels ? `、削除されたページ ${dels}` : ''}`;
    $('#busyLive').textContent = said;
    if (opt.auto && !stopped) toast(said + '（一覧は「結果」の欄）', false, 5000);
  }

  /* ---- レポート：全ページの差分画像（枠と番号付き）と変更箇所の一覧 ---- */
  // 左右に並べるときの画像：左はそのまま、右は位置合わせした状態にし、変更箇所に色と枠を付ける
  function sideImages(a, b, off, res, ids) {
    const W2 = Math.max(a.width, b.width + Math.max(0, off[0])), H2 = Math.max(a.height, b.height + Math.max(0, off[1]));
    return [0, 1].map(k => {
      const cv = document.createElement('canvas'); cv.width = W2; cv.height = H2;
      const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, W2, H2);
      if (k === 0) c.drawImage(a, 0, 0); else drawR(c, b, off[0], off[1], off[2]);
      if (res) {
        const im = c.getImageData(0, 0, W2, H2), d = im.data, m = res.mask, want = k + 1, col = k ? [26, 115, 232] : [229, 50, 45];
        for (let j = 0; j < m.length; j++) if (m[j] === want) { const q = j * 4; d[q] = col[0]; d[q + 1] = col[1]; d[q + 2] = col[2]; }
        else if (m[j] === 3) { const q = j * 4; d[q] = (d[q] + 156) >> 1; d[q + 1] = (d[q + 1] + 54) >> 1; d[q + 2] = (d[q + 2] + 181) >> 1; }
        c.putImageData(im, 0, 0); drawBoxesOn(c, res.regions, -1, ids);
      }
      return cv;
    });
  }
  async function exportReport() {
    if (!ovUsable()) return refuseOv();
    const pl = await pages(0).catch(() => null), pr = await pages(1).catch(() => null);
    if (!pl || !pr) return toast('左右に文書を読み込んでください');
    const o = await Report.options('overlay', '重ね合わせ比較のレポート',
      '出力する内容を選び、下のボタンで載せるページを選んでください。<br><span class="muted">追加・削除されたページは、どちらを選んでも載せます。変更のないページは一覧にだけ載せます（「すべてのページ」を選ぶと画像も載せます）。ページ数が多いと時間がかかります。</span>',
      [{ k: 'layout', label: '画像の並べ方', type: 'radio', def: 'diff', choices: [['diff', '色分けした画像（重ねた画像）'], ['side', '左右に並べる'], ['both', '色分けした画像＋左右に並べる']] },
        Report.qualityField,
        { k: 'files', label: 'ファイル情報（SHA-256）', type: 'check', def: true },
        { k: 'cond', label: '比較条件', type: 'check', def: true },
        { k: 'summary', label: 'ページの一覧', type: 'check', def: true },
        { k: 'regions', label: '変更箇所の位置の表', type: 'check', def: true }],
      [{ label: 'すべてのページ', value: 'all' }, { label: '変更のあるページだけ', value: 'changed', primary: true }]);
    if (!o) return;
    const scope = o.scope, maxW = Report.width(o.quality), sideW = Math.round(maxW * 0.7);
    const nm = side => esc(S[side].name);
    let html, stopped = false;
    await withBusy('レポートを作成しています…', async () => {
      const pairs = await pagePairs(pl, pr), rows = [], secs = [];
      const pg = v => v < 0 ? '—' : v + 1;
      for (let k = 0; k < pairs.length; k++) {
        if (stopped) return;
        $('#busyMsg').textContent = `レポートを作成しています… ${k + 1} / ${pairs.length}`;
        const r = await analyzePair(pl, pr, pairs[k], () => stopped);
        if (!r || stopped) return;
        rows.push(r);
        const title = `左 ${pg(r.l)} ページ ／ 右 ${pg(r.r)} ページ`;
        if (r.kind !== 'pair') {
          // 追加・削除されたページは、そのページだけを載せる（左右に並べるときは、ない側を空けておく）
          const side = r.kind === 'add' ? 1 : 0, idx = side ? r.r : r.l, cv = await renderAt(side, idx, Math.min(maxW, renderWidth(side ? null : pl[idx], side ? pr[idx] : null)));
          const cap = r.kind === 'add' ? '右だけにあるページ（追加されたページ）' : '左だけにあるページ（削除されたページ）';
          const fig = `<figure><img src="${Report.jpeg(cv, o.layout === 'diff' ? maxW : sideW)}" alt=""><figcaption>${side ? '右' : '左'}：${nm(side)}　${idx + 1} ページ<br>${cap}</figcaption></figure>`;
          const body = o.layout === 'diff' ? fig : `<div class="pair">${side ? '<div class="none">（対応するページなし）</div>' + fig : fig + '<div class="none">（対応するページなし）</div>'}</div>`;
          secs.push(`<h2 id="p${k}">${title}　<span class="tag ${r.kind}">${r.kind === 'add' ? '右で追加' : '右で削除'}</span></h2>${body}`);
        } else if (scope === 'all' || r.regs) {
          const res = r.res, parts = [], ids = res.regions.map(g => Notes.ovId(r.l, r.r, g, res.W, res.H));
          const offTxt = r.off && (r.off[0] || r.off[1] || r.off[2]) ? `。右の位置合わせ：X ${r.off[0]} / Y ${r.off[1]}px${r.off[2] ? ` / 回転 ${r.off[2]}°` : ''}` : '';
          if (o.layout !== 'side') {
            const cv = document.createElement('canvas'); cv.width = res.W; cv.height = res.H;
            const c = cv.getContext('2d'); c.putImageData(res.img, 0, 0); drawBoxesOn(c, res.regions, -1, ids);
            parts.push(`<figure><img src="${Report.jpeg(cv, maxW)}" alt=""><figcaption>色分けした画像：赤＝左にだけある（削除・変更前）、青＝右にだけある（追加・変更後）、紫＝形は同じ（色・太さ・わずかな位置だけが違う。色以外は変更に数えない）、橙の枠＝変更箇所。変化量 ${r.pct.toFixed(2)}%${offTxt}</figcaption></figure>`);
            cv.width = cv.height = 0;
          }
          if (o.layout !== 'diff') {
            const W = renderWidth(pl[r.l], pr[r.r]);
            const [a, b] = await Promise.all([renderAt(0, r.l, W), renderAt(1, r.r, W)]);
            const [ca, cb] = sideImages(a, b, r.off || [0, 0, 0], res, ids);
            parts.push(`<div class="pair"><figure><img src="${Report.jpeg(ca, sideW)}" alt=""><figcaption>左：${nm(0)}　${r.l + 1} ページ（赤＝左にだけある部分）</figcaption></figure>` +
              `<figure><img src="${Report.jpeg(cb, sideW)}" alt=""><figcaption>右：${nm(1)}　${r.r + 1} ページ（青＝右にだけある部分）${o.layout === 'side' ? `。変化量 ${r.pct.toFixed(2)}%${offTxt}` : ''}</figcaption></figure></div>`);
            ca.width = ca.height = cb.width = cb.height = 0;
          }
          const nst = v => !v || !v.st ? '<span class="nst none">未確認</span>' : v.st === 'ok' ? '<span class="nst ok">確認済</span>' : '<span class="nst ask">要確認</span>';
          /* 枠ごとの手がかり（その枠に重なる行の文字。文字のある PDF どうしのときだけ）。
             のべ8人から「ページ3の2箇所」では報告に使えないと要望された（FR-R4-10・FR-R5-04・FR-R5-05） */
          const cv2 = { l: r.l, r: r.r, pgW: (pl[r.l] || pr[r.r] || {}).w || 0, pgH: (pl[r.l] || pr[r.r] || {}).h || 0 };
          const clues = res.regions.map(g => clueText(regionClue(cv2, g, res)));
          const anyClue = clues.some(Boolean);
          const list = o.regions ? res.regions.map((g, i) => { const v = Notes.get(ids[i]); return `<tr><td class="num">${i + 1}</td><td>${regionPos(g, res)}</td><td>${Math.round(g.w / res.W * 100)}% × ${Math.round(g.h / res.H * 100)}%</td>${anyClue ? `<td class="clue">${esc(clues[i])}</td>` : ''}<td>${nst(v)}</td><td>${v && v.text ? esc(v.text).replace(/\n/g, '<br>') + (v.by || v.at ? `<div class="by">${esc(v.by)}${v.by ? '・' : ''}${v.at ? fmtDate(v.at) : ''}</div>` : '') : ''}</td></tr>`; }).join('') : '';
          r.nOk = ids.filter(id => (Notes.get(id) || {}).st === 'ok').length; r.nAsk = ids.filter(id => (Notes.get(id) || {}).st === 'ask').length;
          secs.push(`<h2 id="p${k}">${title}　${r.regs ? `<span class="tag diff">${r.regs} 箇所</span>` : '<span class="tag same">変更なし</span>'}</h2>` + parts.join('') +
            (list ? `<table class="list"><thead><tr><th style="width:50px">番号</th><th style="width:${anyClue ? 16 : 22}%">位置（枠の中心。ページの左上から）</th><th style="width:${anyClue ? 12 : 18}%">大きさ</th>${anyClue ? '<th style="width:34%">その行の文字（変更前 → 変更後）</th>' : ''}<th style="width:70px">確認</th><th>コメント</th></tr></thead><tbody>${list}</tbody></table>` : ''));
        }
        delete r.res;
        await sleep(0);
      }
      const nPair = rows.filter(r => r.kind === 'pair').length, nChg = rows.filter(r => r.regs).length;
      const nAdd = rows.filter(r => r.kind === 'add').length, nDel = rows.filter(r => r.kind === 'del').length;
      const summary = !o.summary ? '' : `<h2>ページの一覧</h2><table class="list"><thead><tr><th class="num">左</th><th class="num">右</th><th>結果</th><th class="num">変化量</th></tr></thead><tbody>` +
        rows.map((r, k) => `<tr><td class="num">${pg(r.l)}</td><td class="num">${pg(r.r)}</td><td>${r.kind === 'add' ? '<span class="tag add">右で追加</span>' : r.kind === 'del' ? '<span class="tag del">右で削除</span>' : r.regs ? `<span class="tag diff">${r.regs} 箇所</span>` : '<span class="tag same">変更なし</span>'}${r.nOk ? ` <span class="nst ok">確認済 ${r.nOk}</span>` : ''}${r.nAsk ? ` <span class="nst ask">要確認 ${r.nAsk}</span>` : ''}</td><td class="num">${r.kind === 'pair' ? r.pct.toFixed(2) + '%' : ''}</td></tr>`).join('') + '</tbody></table>';
      const HFC = { auto: 'ヘッダー・フッターを自動で外す', mm: `ヘッダー・フッターを上端 ${Settings.get('hfTop')}mm・下端 ${Settings.get('hfBottom')}mm${+Settings.get('hfLeft') ? `・左端 ${Settings.get('hfLeft')}mm` : ''}${+Settings.get('hfRight') ? `・右端 ${Settings.get('hfRight')}mm` : ''} で外す` };
      const cond = [`差分の感度 ${$('#ovThr').value}（5〜160、大きいほど敏感）`, `ずれの許容 ${$('#ovTolPx').value}px`, colorCheck() ? '色の違いも検出' : '色の違いは検出しない', `解像度 ${$('#ovRes').selectedOptions[0].textContent}`, HFC[Settings.get('hfSkip')] || '検査範囲 ページ全体', PageMatch.enabled() ? 'ページの挿入・削除を自動で対応付け' : '同じページ番号どうしで比較'].join('、');
      html = Report.page({
        title: `重ね合わせレポート - ${S[0].name} / ${S[1].name}`, heading: '重ね合わせ比較レポート',
        meta: `<b>変更のあるページ ${nChg} / ${nPair}</b>${nAdd ? `　右で追加 ${nAdd} ページ` : ''}${nDel ? `　右で削除 ${nDel} ページ` : ''}` + (o.cond ? `<br>比較条件: ${esc(cond)}` : '') +
          (o.files ? '' : `<br>左: ${nm(0)}　右: ${nm(1)}`),
        body: (o.files ? await Report.bothInfo() : '') + summary + secs.join(''),
        css: '.pair figure{margin:4px 0 14px}.none{border:1px dashed #bbb;color:#888;display:flex;align-items:center;justify-content:center;min-height:120px;margin:4px 0 14px}.nst{font-weight:700;font-size:11.5px}.nst.ok{color:#1b5e20}.nst.ask{color:#c2410c}.nst.none{color:#999;font-weight:400}.by{color:#777;font-size:10.5px}'
      });
    }, { onCancel: () => { stopped = true; $('#busyMsg').textContent = '中止しています…'; } });
    if (stopped) return toast('レポートの作成を中止しました');
    if (html) { download(`重ね合わせレポート_${baseName(S[0].name)}.html`, html, 'text/html;charset=utf-8'); Unsaved.clear(); }
  }
  $('#ovReport').onclick = exportReport;

  /* 左右のパネル：既定は「結果」が左、「表示の設定」が右（Office に倣う）。見出しのボタンで反対側へ移す・たたむ */
  // 狭い画面（スマートフォン）では、パネルは表示領域の下に並ぶ。表示の設定は最初はたたみ、表示領域を広く取る
  const dock = Dock.create($('#tab-overlay .ov-wrap'), 'ovDock', { res: { side: 'left', open: true }, set: { side: 'right', open: !(window.matchMedia && matchMedia('(max-width: 760px)').matches) } });
  Settings.onReset(() => dock.reset());
  // パネルには、そのモードで使う項目だけを出す
  function showPanelFor(m) { $$('#tab-overlay [data-modes]').forEach(el => { el.hidden = !el.dataset.modes.split(' ').includes(m); }); }
  function setMode(m) {
    st.mode = m;
    $$('#ovModes button').forEach(b => setOn(b, b.dataset.mode === m));
    showPanelFor(m);
    update();
  }
  /* 対象外の組（PDF・画像どうしでない）では、パネルの操作を押せなくする。
     v1.5.16 までは「比べられません」と言いながら感度・許容・位置合わせ・一括チェックがそのまま効き、
     「ページ数が同じため、同じページ番号どうしを組にしています」とも出て食い違っていた（5回目のレビューで6人が報告） */
  const PANEL_CTL = '#ovThr,#ovTolPx,#ovRes,#ovHf,#ovHfTop,#ovHfBottom,#ovHfLeft,#ovHfRight,#ovHfShade,#ovBoxes,#ovColor,#ovFaint,#ovSideHl,#ovOpacity,#ovSwipe,#ovTint,'
    + '#ovColL,#ovColR,#ovBlinkMs,#ovBlinkManual,#ovBlinkToggle,#ovDx,#ovDy,#ovRot,#ovAuto,#ovReset,#ovScan,'
    + '#ovRegPrev,#ovRegNext,#ovMatch,#ovRematch,#ovReport';
  function syncPanelEnabled() {
    const ok = ovUsable();
    $$(PANEL_CTL).forEach(e => {
      e.disabled = !ok;
      const lb = e.closest('label,div.thr-row,div.ov-colors');
      if (lb) lb.classList.toggle('off', !ok);
    });
    const mi = $('#ovMatchInfo'); if (mi && !ok) mi.innerHTML = '';
  }
  // 連動中で対応付けを計算している途中なら、終わるのを待つ（待たずに送ると、挿入・削除されたページを飛ばせず組がずれる）
  const needMatch = () => $('#ovLink').checked && S[0] && S[1] && PageMatch.enabled() && !PageMatch.computed();
  let waiting = null;
  async function afterMatch(fn) {
    if (!needMatch()) return fn();
    const ticket = {}; waiting = ticket;
    toast('ページの対応を調べています。終わりしだい移動します…');
    await ensureMatch().catch(() => null);
    if (waiting === ticket) { waiting = null; fn(); } // 待っている間に別の操作が来たら、最後の操作だけを行う
  }
  function step(side, d) {
    if (needMatch()) return afterMatch(() => step(side, d));
    if (st.slots) { const c = st.curSlot ? st.curSlot.k : 0; return scrollToSlot(Math.max(0, Math.min(st.slots.length - 1, c + d))); }
    const lsel = $('#ovLPage'), rsel = $('#ovRPage');
    const nl = lsel.options.length - 1, nr = rsel.options.length - 1; // 先頭は「—」
    const pairs = $('#ovLink').checked && PageMatch.ready();
    if (pairs) {
      // 連動中で対応付けがあるときは、組の順にページを送る（挿入・削除されたページは片側だけを表示）
      const k = Math.max(0, Math.min(pairs.length - 1, pairIndex(pairs) + d));
      st.l = pairs[k].l; st.r = pairs[k].r;
    } else if ($('#ovLink').checked) { st.l = Math.max(0, Math.min(nl - 1, st.l + d)); st.r = Math.max(0, Math.min(nr - 1, st.r + d)); }
    else if (side === 0) st.l = Math.max(0, Math.min(nl - 1, st.l + d));
    else st.r = Math.max(0, Math.min(nr - 1, st.r + d));
    go();
  }

  /* ---------- ページを手で合わせる（ドラッグ＆ドロップ） ----------
     改版で途中にページが挿入・削除され、自動の対応付けが外れたときに使う。
     ［ページを合わせる］で、左右のページの縮小画像を組ごとに1行ずつ並べた画面を出す。
     ページを、反対側の同じ内容のページの行へドラッグすると、その2ページを組にする（PageMatch のピン）。
     後ろのページもその組に続けて合わせ直すので、挿入されたページの直後を1回合わせれば、以降のずれはまとめて直る。
     ドラッグのほか、「片側のページを押す → 反対側のページを押す」でも合わせられる（キーボード・ドラッグしにくい環境向け）。
     指では、少し長押ししてからドラッグする（すぐ動かすと一覧のスクロールになる） */
  const dlg = $('#pairDlg'), dlist = $('.pd-list', dlg);
  let dOpen = false, dPages = null, dSel = null, dBack = null, dGen = 0, dIo = null;
  const thumbs = new Map();   // 'side:idx' → 描いた縮小画像（開き直しても描き直さない）
  const sideName = i => (i ? '右' : '左');
  function dPairs() {
    const ps = PageMatch.ready(); if (ps) return ps;
    const [pl, pr] = dPages, n = pl.length, m = pr.length;
    return Array.from({ length: Math.max(n, m) }, (_, i) => ({ l: i < n ? i : -1, r: i < m ? i : -1 }));
  }
  function cellHtml(side, idx, p) {
    if (idx < 0) return `<div class="pd-cell empty" data-side="${side}"><span>${side ? '右にはない（削除）' : '左にはない（追加）'}</span></div>`;
    return `<button type="button" class="pd-cell" data-side="${side}" data-i="${idx}" aria-label="${sideName(side)}の ${idx + 1} ページ"><canvas data-side="${side}" data-i="${idx}"></canvas><span class="pd-n">${sideName(side)} ${idx + 1}</span></button>`;
  }
  function renderPairs(flash) {
    const top = dlist.scrollTop; dGen++;
    if (dIo) dIo.disconnect();
    const ps = dPairs();
    const edge = w => `<button type="button" class="pd-edge" data-edge="${w}"><i data-i="unlink"></i>${w === 'top' ? 'ここへ運ぶと「相手のないページ」にします（表紙を足した・消したときなど）' : 'ここへ運ぶと「相手のないページ」にします（最後にページを足した・消したときなど）'}</button>`;
    dlist.innerHTML = edge('top') + ps.map((p, k) => {
      const one = p.l < 0 ? [1, p.r] : [0, p.l];
      const mid = p.solo ? `<span class="pd-link solo" title="相手のないページ（手で指定）"><i data-i="unlink"></i><button type="button" class="pd-unpin" data-unsolo="${one[0]}:${one[1]}" title="相手のないページの指定を外す" aria-label="${sideName(one[0])} ${one[1] + 1} の「相手なし」を外す"><i data-i="x"></i></button></span>`
        : p.pin ? `<span class="pd-link pin" title="手で合わせた組"><i data-i="link-2"></i><button type="button" class="pd-unpin" data-unpin="${p.l}" title="この組の指定を外す" aria-label="左 ${p.l + 1} と右 ${p.r + 1} の指定を外す"><i data-i="x"></i></button></span>`
        : p.l >= 0 && p.r >= 0 ? '<span class="pd-link" title="組になっています">＝</span>' : '<span class="pd-link none"></span>';
      return `<div class="pd-row${p.pin || p.solo ? ' pinned' : ''}${p.l < 0 || p.r < 0 ? ' one' : ''}" role="listitem" data-k="${k}" data-l="${p.l}" data-r="${p.r}">${cellHtml(0, p.l)}${mid}${cellHtml(1, p.r)}</div>`;
    }).join('') + edge('bottom');
    dlist.scrollTop = top;
    const my = dGen;
    dIo = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { dIo.unobserve(e.target); drawThumb(e.target, my); } }), { root: dlist, rootMargin: '400px 0px' });
    $$('canvas', dlist).forEach(c => dIo.observe(c));
    if (flash) { const r = $(`.pd-row[data-l="${flash.l}"][data-r="${flash.r}"]`, dlist); if (r) { r.classList.add('flash'); r.scrollIntoView({ block: 'nearest' }); } }
    syncSel();
  }
  async function drawThumb(cv, my) {
    const side = +cv.dataset.side, i = +cv.dataset.i, key = side + ':' + i;
    let t = thumbs.get(key);
    if (!t) {
      const pg = dPages[side][i]; if (!pg) return;
      t = document.createElement('canvas');
      try { await pg.draw(t, 160 / pg.w); } catch (e) { return; }
      thumbs.set(key, t);
    }
    if (my !== dGen || !cv.isConnected) return;
    cv.width = t.width; cv.height = t.height; cv.getContext('2d').drawImage(t, 0, 0);
    cv.classList.add('ok');
  }
  function syncSel() {
    $$('.pd-cell.sel', dlist).forEach(c => c.classList.remove('sel'));
    if (dSel) { const c = $(`.pd-cell[data-side="${dSel.side}"][data-i="${dSel.i}"]`, dlist); if (c) c.classList.add('sel'); }
    $('#pdMsg').textContent = dSel ? `${sideName(dSel.side)} ${dSel.i + 1} を選びました。${sideName(1 - dSel.side)}の同じ内容のページを押すと合わせます` : '';
    $('#pdClear').hidden = !PageMatch.pins().length && !PageMatch.solos().length;
    dlg.classList.toggle('picking', !!dSel);
  }
  function doPin(side, i, j) {
    const l = side ? j : i, r = side ? i : j, [pl, pr] = dPages;
    if (!PageMatch.pin(l, r, pl.length, pr.length)) return;
    dSel = null;
    pinsChanged();
    renderPairs({ l, r });
    $('#pdMsg').textContent = `左 ${l + 1} と右 ${r + 1} を合わせました。後ろのページもこの組に続けて合わせ直しました`;
  }
  function doSolo(side, i) {
    const [pl, pr] = dPages;
    if (!PageMatch.solo(side, i, pl.length, pr.length)) return;
    dSel = null;
    pinsChanged();
    renderPairs(side ? { l: -1, r: i } : { l: i, r: -1 });
    $('#pdMsg').textContent = `${sideName(side)} ${i + 1} を「相手のないページ」にしました（${side ? '右で追加' : '右で削除'}されたページとして扱います）`;
  }
  // 押して合わせる：片側を選び、反対側を押す
  function tapCell(c) {
    const side = +c.dataset.side, i = +c.dataset.i;
    if (dSel && dSel.side !== side) return doPin(dSel.side, dSel.i, i);
    dSel = dSel && dSel.side === side && dSel.i === i ? null : { side, i };
    syncSel();
  }
  async function openPairs() {
    if (!S[0] || !S[1]) return toast('左右にファイルを読み込んでから使ってください');
    if (!ovUsable()) return refuseOv();
    const pl = await pages(0).catch(() => null), pr = await pages(1).catch(() => null);
    if (!pl || !pr) return;
    await ensureMatch().catch(() => null);
    if (dPages && (dPages[0] !== pl || dPages[1] !== pr)) thumbs.clear();
    dPages = [pl, pr]; dSel = null; dBack = document.activeElement;
    dlg.hidden = false; dOpen = true; setOn($('#ovPairBtn'), true);
    renderPairs();
    // 今見ている組の行から見せる
    const r = $(`.pd-row[data-l="${st.l}"]`, dlist) || $(`.pd-row[data-r="${st.r}"]`, dlist); if (r) r.scrollIntoView({ block: 'center' });
    $('.pd-x', dlg).focus();
  }
  function closePairs() {
    if (!dOpen) return;
    dOpen = false; dlg.hidden = true; dSel = null; drag = null; setOn($('#ovPairBtn'), false);
    if (dIo) { dIo.disconnect(); dIo = null; }
    dlist.innerHTML = ''; dGen++;
    if (dBack && dBack.isConnected) try { dBack.focus(); } catch (e) { }
  }
  function pinsChanged(msg) {
    $('#ovScanRes').innerHTML = '';   // 一括チェックの結果は古い組のものなので消す（短く済むなら、新しい組で自動で調べ直す）
    if (st.scanning) st.scanning = false;
    planned = null;
    $('#ovMatchInfo').innerHTML = matchInfoHtml();
    document.dispatchEvent(new Event('pagepins'));
    if (mapOn) pmap.build();
    // 今のページを新しい組に合わせる（左のページを基準に）
    const ps = PageMatch.ready(); if (ps && $('#ovLink').checked) { const p = ps.find(q => q.l === st.l && st.l >= 0) || ps.find(q => q.r === st.r); if (p) { st.l = p.l; st.r = p.r; } }
    if (msg) toast(msg, false, 6000);
    update();
  }
  $('#ovPairBtn').onclick = () => (dOpen ? closePairs() : openPairs());
  $('.pd-x', dlg).onclick = closePairs; $('#pdClose').onclick = closePairs;
  dlg.addEventListener('click', e => {
    if (e.target === dlg) return closePairs();
    const u = e.target.closest('[data-unpin]');
    if (u) { PageMatch.unpin(+u.dataset.unpin); pinsChanged(); renderPairs(); $('#pdMsg').textContent = '指定を外しました'; return; }
    const us = e.target.closest('[data-unsolo]');
    if (us) { const [sd, i] = us.dataset.unsolo.split(':').map(Number); PageMatch.unsolo(sd, i); pinsChanged(); renderPairs(); $('#pdMsg').textContent = '指定を外しました'; return; }
    // 押して合わせる：ページを選んでから端の帯を押すと「相手なし」
    if (e.target.closest('.pd-edge')) { if (dSel) doSolo(dSel.side, dSel.i); else $('#pdMsg').textContent = '先にページを押して選んでから、この帯を押してください（またはページをここへドラッグ）'; return; }
    if (e.target.closest('#pdClear')) { PageMatch.clearPins(); pinsChanged(); renderPairs(); $('#pdMsg').textContent = '手で合わせた組をすべて外しました'; }
  });
  dlg.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return dSel ? (dSel = null, syncSel()) : closePairs(); }
    const c = e.target.closest && e.target.closest('.pd-cell[data-i]');
    if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tapCell(c); }
  });

  // ---- ドラッグ ----
  let drag = null;
  const rowAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest && el.closest('.pd-row, .pd-edge'); };
  function beginDrag() {
    drag.on = true; clearTimeout(drag.t);
    const c = drag.c, b = c.getBoundingClientRect(), g = drag.ghost = c.cloneNode(true);
    const src = $('canvas', c), dst = $('canvas', g); if (src && dst && src.width) { dst.width = src.width; dst.height = src.height; dst.getContext('2d').drawImage(src, 0, 0); }
    g.classList.add('pd-ghost'); g.style.width = b.width + 'px'; g.style.left = (drag.x - b.width / 2) + 'px'; g.style.top = (drag.y - 30) + 'px';
    document.body.appendChild(g); c.classList.add('dragging'); dlg.classList.add('dragging');
    dSel = null; syncSel();
    $('#pdMsg').textContent = `${sideName(drag.side)} ${drag.i + 1} を、${sideName(1 - drag.side)}の同じ内容のページの行へ運んでください`;
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { }
    autoScroll();
  }
  function moveDrag(x, y) {
    drag.x = x; drag.y = y;
    const g = drag.ghost; g.style.left = (x - g.offsetWidth / 2) + 'px'; g.style.top = (y - 30) + 'px';
    const r = rowAt(x, y), ok = r && (r.classList.contains('pd-edge') || (+r.dataset[drag.side ? 'l' : 'r'] >= 0 && +r.dataset[drag.side ? 'r' : 'l'] !== drag.i)) ? r : null;
    if (drag.target !== ok) { if (drag.target) drag.target.classList.remove('pd-target'); drag.target = ok; if (ok) ok.classList.add('pd-target'); }
  }
  function autoScroll() {
    if (!drag || !drag.on) return;
    const b = dlist.getBoundingClientRect(), y = drag.y, edge = 56;
    const v = y < b.top + edge ? -Math.ceil((b.top + edge - y) / 4) : y > b.bottom - edge ? Math.ceil((y - b.bottom + edge) / 4) : 0;
    if (v) { dlist.scrollTop += v; moveDrag(drag.x, drag.y); }
    requestAnimationFrame(autoScroll);
  }
  function endDrag(drop) {
    const d = drag; drag = null; if (!d) return;
    clearTimeout(d.t);
    if (d.ghost) d.ghost.remove();
    d.c.classList.remove('dragging'); dlg.classList.remove('dragging');
    if (d.target) d.target.classList.remove('pd-target');
    if (!d.on) { if (drop) tapCell(d.c); return; }
    if (drop && d.target && d.target.classList.contains('pd-edge')) doSolo(d.side, d.i);
    else if (drop && d.target) doPin(d.side, d.i, +d.target.dataset[d.side ? 'l' : 'r']);
    else $('#pdMsg').textContent = '';
  }
  dlist.addEventListener('pointerdown', e => {
    const c = e.target.closest('.pd-cell[data-i]'); if (!c || e.button > 0 || e.target.closest('[data-unpin]')) return;
    drag = { c, side: +c.dataset.side, i: +c.dataset.i, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, on: false, touch: e.pointerType !== 'mouse', id: e.pointerId };
    if (drag.touch) { const d = drag; d.t = setTimeout(() => { if (drag === d && !d.on) beginDrag(); }, 300); }
    else e.preventDefault();   // マウスでは文字の選択を始めない
  });
  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.on) {
      const far = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > (drag.touch ? 10 : 5);
      if (!far) return;
      if (drag.touch) { clearTimeout(drag.t); drag = null; return; }   // 長押しの前に動いた：一覧のスクロール
      drag.x = e.clientX; drag.y = e.clientY; beginDrag();
    }
    moveDrag(e.clientX, e.clientY);
  });
  document.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) endDrag(true); });
  document.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) endDrag(false); });
  // 指でドラッグしている間は、一覧をスクロールさせない
  document.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
  dlist.addEventListener('contextmenu', e => { if (e.target.closest('.pd-cell')) e.preventDefault(); });
  // ドラッグのあとの click（ボタンの既定動作）は使わない（押して合わせるは pointerup で扱う）
  dlist.addEventListener('click', e => { if (e.target.closest('.pd-cell[data-i]') && e.detail) e.preventDefault(); });

  /* ---------- ページの一覧（ページマップ）：縮小画像に変更箇所の位置を重ねて出す ---------- */
  const mapBtn = $('#ovMapBtn'), mapEl = $('#ovMap');
  const allPairs = () => {
    const pairs = PageMatch.ready();
    if (pairs) return pairs;
    const nl = $('#ovLPage').options.length - 1, nr = $('#ovRPage').options.length - 1;   // 先頭は「—」
    if (nl <= 0 && nr <= 0) return [];
    return Array.from({ length: Math.max(nl, nr) }, (_, i) => ({ l: i < nl ? i : -1, r: i < nr ? i : -1 }));
  };
  const pmap = PageMap.create(mapEl, {
    pairs: () => (ovUsable() ? allPairs() : []),
    current: () => { const ps = allPairs(); return ps.length ? pairIndex(ps) : -1; },
    regions: () => ovUsable(),
    pick: p => { st.l = p.l; st.r = p.r; go(); },
    hide: () => showMap(false)
  });
  let mapOn = store.get('ovMap', false) === true;
  function syncMap() {
    mapEl.hidden = !mapOn;
    mapBtn.classList.toggle('on', mapOn); mapBtn.setAttribute('aria-pressed', mapOn);
    if (mapOn) pmap.build(); else pmap.clear();
  }
  function showMap(on) { mapOn = !!on; store.set('ovMap', mapOn); syncMap(); }
  mapBtn.onclick = () => { if (!mapOn && !ovUsable()) return refuseOv(); showMap(!mapOn); };
  const mapCur = () => { if (mapOn) { const ps = allPairs(); pmap.setCurrent(ps.length ? pairIndex(ps) : -1); } };

  $$('#ovModes button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $('#ovLPrev').onclick = () => step(0, -1); $('#ovLNext').onclick = () => step(0, 1);
  $('#ovRPrev').onclick = () => step(1, -1); $('#ovRNext').onclick = () => step(1, 1);
  $('#ovLPage').onchange = e => {
    const v = +e.target.value;
    if (needMatch()) { e.target.value = String(st.l); return afterMatch(() => { $('#ovLPage').value = String(v); $('#ovLPage').dispatchEvent(new Event('change')); }); }
    const d = v - st.l, pairs = PageMatch.ready();
    // 組が見つからないとき（対応付けとページの一覧がずれた場合の備え）は、同じだけ送った位置にする
    const shifted = Math.max(0, Math.min($('#ovRPage').options.length - 2, st.r + d)), hit = pairs && pairs.find(p => p.l === v);
    if ($('#ovLink').checked) st.r = hit ? hit.r : shifted;
    st.l = v; go();
  };
  $('#ovRPage').onchange = e => {
    const v = +e.target.value;
    if (needMatch()) { e.target.value = String(st.r); return afterMatch(() => { $('#ovRPage').value = String(v); $('#ovRPage').dispatchEvent(new Event('change')); }); }
    const pairs = PageMatch.ready();
    const hit = pairs && pairs.find(p => p.r === v);
    if ($('#ovLink').checked && hit) st.l = hit.l;
    st.r = v; go();
  };
  $('#ovMatch').checked = PageMatch.enabled();
  $('#ovMatch').onchange = async () => {
    Settings.set('pageMatch', $('#ovMatch').checked);
    $('#ovScanRes').innerHTML = '';
    if ($('#ovMatch').checked) await ensureMatch();
    else {
      $('#ovMatchInfo').innerHTML = '';
      /* 「自動で対応付ける」を外したら、同じページ番号どうしに戻す。
         v1.5.16 までは、片側だけのページ（-1）を 0 に直すだけだったため、
         外したあとも「左10ページ目・右1ページ目」のような食い違った組のまま重ねていた
         （5回目のレビューで R12 が報告） */
      st.l = Math.max(0, st.l); st.r = Math.max(0, st.r);
      if ($('#ovLink').checked) st.r = st.l;
    }
    update();
  };
  $('#ovOpacity').oninput = () => { if (st.mode === 'overlay') update(); };
  $('#ovSwipe').oninput = () => { if (st.mode === 'swipe') drawSwipes(); };
  const staleScan = () => { if (!st.scanning && $('#ovScanRes').innerHTML) $('#ovScanRes').innerHTML = '<span class="muted">設定を変えたので、前の結果を消しました。もう一度「全ページの差分を調べる」を押してください</span>'; };
  let thrT = 0; $('#ovThr').oninput = () => { staleScan(); clearTimeout(thrT); thrT = setTimeout(() => { if (st.mode === 'diff' || st.mode === 'side') update(); }, 150); };
    // 並べて表示で差分を計算していなかったページがあれば計算し直す
  const sideNoRes = () => liveViews().some(v => v.side && !v.side.res);
  $('#ovBoxes').onchange = () => { if (st.mode === 'side' && sideNoRes()) update(); else drawBoxes(); };
  $('#ovSideHl').onchange = () => { if (sideNoRes()) update(); else drawSide(); };
  /* 色を選んだら、その色がすぐ見えるようにする。
     ・「色を付けて見分ける」が外れたままだと、色を変えても何も変わらず、色の指定が効いていないように見えた。色を選んだら自動でオンにする
     ・選んでいる途中（input）でも描き直す（スマホの色選びは、閉じるまで change が来ないことがある）。続けて来るので間引く */
  let tintT = 0;
  const retint = () => { clearTimeout(tintT); tintT = setTimeout(() => { if (st.mode === 'overlay' || st.mode === 'swipe') update(); }, 120); };
  $('#ovTint').addEventListener('change', retint);
  for (const id of ['#ovColL', '#ovColR']) for (const ty of ['input', 'change']) $(id).addEventListener(ty, () => {
    if (!$('#ovTint').checked) { $('#ovTint').checked = true; $('#ovTint').dispatchEvent(new Event('change', { bubbles: true })); }
    retint();
  });
  $('#ovBlinkMs').oninput = () => { $('#ovBlinkVal').textContent = (+$('#ovBlinkMs').value / 1000).toFixed(2); startBlink(); };
  $('#ovBlinkManual').onchange = () => { startBlink(); if (st.mode === 'blink') $('#ovStats').innerHTML = $('#ovBlinkManual').checked ? (TOUCH ? '画像をタップすると左右を切り替えます' : '画像をクリック（または Space）で左右を切り替えます') : `左右を交互に表示しています（変わった部分がちらつきます）。画像の${TOUCH ? 'タップ' : 'クリック'}でも切り替えられます`; };
  $('#ovBlinkToggle').onclick = () => { if (!ovUsable()) return refuseOv(); if (st.blinkFrame) st.blinkFrame(); };
  // OS の「動きを減らす」設定のときは、点滅を自動で始めない（手動の切り替えを初期値にする。チェックを外せば自動にできる）
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) $('#ovBlinkManual').checked = true;
  $('#ovFaint').onchange = () => update();
  $('#ovHfShade').checked = Settings.get('ovHfShade') !== false;
  $('#ovHfShade').onchange = () => { Settings.set('ovHfShade', $('#ovHfShade').checked); update(); };
  $('#ovColor').onchange = () => { staleScan(); st.cache && rcache.clear(); update(); };
  let tolT = 0;
  $('#ovTolPx').oninput = () => { st.tolUser = true; staleScan(); $('#ovTolVal').textContent = $('#ovTolPx').value; clearTimeout(tolT); tolT = setTimeout(update, 150); };
  const setOff = () => {
    const sg = offSign();
    st.dx = sg * Math.round(+$('#ovDx').value || 0) || 0; st.dy = sg * Math.round(+$('#ovDy').value || 0) || 0;
    const angIn = +$('#ovRot').value || 0;
    st.ang = sg * Math.max(-10, Math.min(10, Math.round(angIn * 100) / 100)) || 0;
    if (Math.abs(angIn) > 10) { $('#ovRot').value = sg * st.ang; toast('傾きの補正は −10°〜10° までです（90° 回転した文書は合わせられません）', true, 7000); }
    st.align.set(pairKey(), [st.dx, st.dy, st.ang]);
    rcache.clear(); // ページ表示の変更箇所の枠（regionsFor）は位置合わせ量で変わる。覚えた結果を捨てて、次に開いたときに求め直す
    if (st.slots) { if (st.curSlot) redrawSlot(st.curSlot); } else update();
  };
  for (const r of $$('input[name=ovMoveSide]')) r.onchange = () => {
    Settings.set('ovMoveSide', r.value); showOffset();
    if (st.mode === 'side') drawSide();
  };
  $('#ovDx').onchange = setOff; $('#ovDy').onchange = setOff; $('#ovRot').onchange = setOff;
  $('#ovReset').onclick = () => { $('#ovDx').value = 0; $('#ovDy').value = 0; $('#ovRot').value = 0; setOff(); };
  $('#ovAuto').onclick = async () => {
    if (!ovUsable()) return refuseOv();
    if (!st.cl || !st.cr) return toast('左右に文書を読み込んでください');
    // 合わせている間にページやファイルが替わったら、古いページの結果を今の組に入れない（Gemini のコードレビュー No.13）
    const pk = pairKey(), fk = fileKeys();
    const [dx, dy, ang] = await withBusy('位置を合わせています…', async () => autoAlign(st.cl, st.cr));
    if (pk !== pairKey() || fk !== fileKeys()) return;
    const sg = offSign();
    $('#ovDx').value = sg * dx || 0; $('#ovDy').value = sg * dy || 0; $('#ovRot').value = sg * ang || 0; setOff();
    toast(`${moveL() ? '左' : '右'}の位置を補正しました（横 ${sg * dx || 0}px・縦 ${sg * dy || 0}px${ang ? `・傾き ${sg * ang}°` : ''}）`);
  };
  $('#ovRegPrev').onclick = () => gotoRegion(-1); $('#ovRegNext').onclick = () => gotoRegion(1);
  $('#ovScan').onclick = scan;
  $('#ovAutoScan').checked = Settings.get('ovAutoScan') !== false;
  $('#ovAutoScan').onchange = () => { Settings.set('ovAutoScan', $('#ovAutoScan').checked); if ($('#ovAutoScan').checked) { planned = null; declinedAt = null; if (App.tab === 'overlay' && !$('#ovScanRes').textContent.trim()) planScan(); } };
  const resSel = $('#ovRes'); resSel.value = Settings.get('ovRes');
  resSel.onchange = () => Settings.set('ovRes', resSel.value);
  /* 検査範囲：テキスト比較の「比較条件」の「ヘッダー・フッター」と同じ設定。
     「上下の幅で外す」の mm もここで入れられるようにする（比較条件にしかなく、見つからないと言われた。2026-12-19） */
  const hfSel = $('#ovHf');
  const syncHf = () => {
    hfSel.value = Settings.get('hfSkip'); $('#ovHfMm').hidden = hfSel.value !== 'mm'; $('#ovHfShadeRow').hidden = hfSel.value === 'off';
    $('#ovHfTop').value = Settings.get('hfTop'); $('#ovHfBottom').value = Settings.get('hfBottom');
    $('#ovHfLeft').value = Settings.get('hfLeft'); $('#ovHfRight').value = Settings.get('hfRight');
  };
  syncHf();
  hfSel.onchange = () => Settings.set('hfSkip', hfSel.value);
  for (const [id, k] of [['#ovHfTop', 'hfTop'], ['#ovHfBottom', 'hfBottom'], ['#ovHfLeft', 'hfLeft'], ['#ovHfRight', 'hfRight']])
    $(id).addEventListener('change', () => Settings.set(k, Math.max(0, Math.min(100, +$(id).value || 0))));
  Settings.on(k => {
    /* 検査範囲（ヘッダー・フッター）が変わったら、差分を求め直す。
       位置合わせ量は変わらないので、そのまま残す（覚えた描画と枠だけ捨てる） */
    if (k === 'hfSkip' || k === 'hfTop' || k === 'hfBottom' || k === 'hfLeft' || k === 'hfRight') {
      syncHf();
      st.cache.clear(); rcache.clear(); staleScan(); st.dirty = true;
      if (App.tab === 'overlay') update();
      return;
    }
    if (k !== 'ovRes') return;
    resSel.value = Settings.get('ovRes');
    // 解像度が変わると画素単位の位置合わせ量も変わるので、描画と位置合わせをやり直す。
    // 実行中の描画・位置合わせは世代番号を進めて捨てる（古い解像度の位置合わせ量を保存しないように）
    st.gen++; st.scanning = false;
    st.cache.clear(); st.align.clear(); rcache.clear(); $('#ovScanRes').innerHTML = ''; st.dirty = true;
    if (App.tab === 'overlay') update();
  });
  const zs = $('#ovZoom');
  zs.onchange = () => { if (zs.value !== 'custom') rezoom(zs.value); };
  // ＋／－は今の倍率から 1.25 倍ずつ（幅・縦に合わせているときも、その倍率から）
  $('#ovZIn').onclick = () => zoomBy(1.25);
  $('#ovZOut').onclick = () => zoomBy(1 / 1.25);
  // 表示領域の大きさが変わったら（ウィンドウ、ファイル欄の開閉、タブの切り替え直後、全画面など）、
  // 「幅に合わせる」「縦に合わせる」の大きさを合わせ直す。描き直さず、大きさだけを変える
  let lastVW = 0, lastVH = 0, rt = 0;
  const refit = () => {
    const w = view.clientWidth, h = view.clientHeight;
    if (!w || (w === lastVW && h === lastVH)) return;
    lastVW = w; lastVH = h;
    if (st.zoom === 'fit' || st.zoom === 'fith') sized().forEach(c => placeCanvas(c, c.dataset.half === '1'));
  };
  new ResizeObserver(() => { cancelAnimationFrame(rt); rt = requestAnimationFrame(refit); }).observe(view);

  showPanelFor(st.mode);
  st.scroll = !!Settings.get('ovScroll');
  $$('#ovViewSw button').forEach(b => setOn(b, (b.dataset.v === 'scroll') === st.scroll));
  // ページの対応付けを（必要なら裏で）調べ、終わったら、連動中なら右のページを左に対応するページへ合わせ直す
  function refreshMatch(...a) { return Pending.run(refreshMatch_, this, a); } // 処理中の数を数える（自動テスト用）
  async function refreshMatch_() {
    const before = PageMatch.ready(), gen = st.gen;
    const pairs = await ensureMatch();
    if (pairs && !before && App.tab === 'overlay' && st.scroll) { update(); return; }
    // 計算が終わったら、今の組を確かめ直す（計算中に表示を描き直していても、左のページに対応する右のページへ直す）
    if (pairs && !before && $('#ovLink').checked && App.tab === 'overlay' && !waiting) {
      const p = st.l >= 0 ? pairs.find(q => q.l === st.l) : pairs.find(q => q.r === st.r);
      if (p && (p.r !== st.r || p.l !== st.l)) { st.l = p.l; st.r = p.r; update(); }
    }
  }
  function activate(...a) { return Pending.run(activate_, this, a); } // 処理中の数を数える（自動テスト用）
  async function activate_() {
    if (st.dirty) update();
    refreshMatch();
    syncMap();
  }
  function deactivate() { stopBlink(); }
  Notes.on(() => { if (mapOn && App.tab === 'overlay') pmap.refreshNotes(); });
  st.gen0 = 0;
  function invalidate() {
    closePairs(); thumbs.clear();
    dropSlots(); st.cur = null; st.gen0++; rcache.clear();
    // ファイルが変わったら、前の組の結果（件数・一覧）は出さない（新しい組の結果が出るまで「比較しています」）
    $('#ovStats').innerHTML = '<span class="muted">比較しています…</span>'; $('#ovNotes').innerHTML = '';
    st.gen++; st.scanning = false; // 実行中の描画・位置合わせ・一括チェックは捨てる（前のファイルの結果を残さないように）
    st.l = 0; st.r = 0; st.cache.clear(); st.dirty = true; $('#ovScanRes').innerHTML = '';
    // ファイルが変わったら位置合わせ量を必ず0に戻す
    st.align.clear(); st.dx = 0; st.dy = 0; st.ang = 0; st.notPaper.clear(); st.pageChk.clear(); st.tolUser = false; showOffset();
    // 「1px程度のずれを無視」はスキャン画像のときだけ既定でON（CADやWordから作ったPDFでは小さな変更を見落とさないようOFF）
    $('#ovTolPx').value = scanMode() ? 2 : 0; $('#ovTolVal').textContent = $('#ovTolPx').value;
    // 紙のスキャン（文字のないPDF）は、紙の地色や印刷のムラを拾わないよう色の比較を既定でオフ。画像・文字のあるPDFはオン
    /* 色の検出の既定：紙を取り込んだスキャン PDF（地色のムラを拾いやすい）だけオフ。
       画像ファイルは、写真の色味・版下の特色・朱書きなど、色の違いこそ見たい場面が多いのでオン
       （4回目のレビューで R12・R15 が「色だけの変更を見つけられない」と報告） */
    $('#ovColor').checked = ![0, 1].some(i => S[i] && S[i].noTextLayer && S[i].paperScan);
    $('#ovMatchInfo').innerHTML = ''; // 前のファイルの対応付けの結果を残さない
    if (App.tab === 'overlay') { update(); refreshMatch(); }
  }
  function onKey(e) {
    const typing = e.target.matches('textarea,input[type=text],input[type=number],input[type=search]');
    // PageUp／PageDown は、ページ番号の選択欄やスライダーにフォーカスがあってもページ送りにする
    if (!typing && e.key === 'PageDown') { step(0, 1); return true; }
    if (!typing && e.key === 'PageUp') { step(0, -1); return true; }
    if (e.target.matches('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'ArrowRight') { step(0, 1); return true; }
    if (e.key === 'ArrowLeft') { step(0, -1); return true; }
    if (e.key === 'n') { gotoRegion(1); return true; }
    if (e.key === 'h' || e.key === 'H') { setHand(!st.hand); return true; }
    if (e.key === ' ' && st.mode === 'blink' && st.blinkFrame) { st.blinkFrame(); return true; }
    return false;
  }
  return { activate, deactivate, invalidate, onKey, st, regionsFor, usable: ovUsable, setPages: (l, r) => { st.l = l; st.r = r; },
    _slotPx: () => st.slots ? st.slots.filter(x => x.v).reduce((n, x) => n + slotPx(x), 0) : 0, _trim: trimSlots, _keep: v => { KEEP_PX = v; } };
})();
