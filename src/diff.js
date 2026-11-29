/* 差分アルゴリズム（Myers + patience分割） */
const Diff = (() => {
  /* Myers O(ND). a,b: array-like of comparable values. returns array of 'e'|'d'|'i' or null if D > maxD */
  function myers(a, b, maxD, maxWork = Infinity) {
    const N = a.length, M = b.length, MAX = N + M; let work = 0;
    if (MAX === 0) return [];
    const off = MAX + 1;
    const V = new Int32Array(2 * MAX + 3);
    const trace = [];
    for (let d = 0; d <= MAX; d++) {
      if (d > maxD || (work += d) > maxWork) return null;
      trace.push(V.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x;
        if (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) x = V[off + k + 1];
        else x = V[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; work++; }
        V[off + k] = x;
        if (x >= N && y >= M) return backtrack(trace, d, N, M);
      }
    }
    return null;
  }
  function backtrack(trace, D, N, M) {
    const ops = []; let x = N, y = M;
    for (let d = D; d > 0; d--) {
      const V = trace[d], get = k => V[k + d + 1];
      const k = x - y;
      const prevK = (k === -d || (k !== d && get(k - 1) < get(k + 1))) ? k + 1 : k - 1;
      const prevX = get(prevK), prevY = prevX - prevK;
      while (x > prevX && y > prevY) { ops.push('e'); x--; y--; }
      if (x === prevX) { ops.push('i'); y--; } else { ops.push('d'); x--; }
    }
    while (x > 0 && y > 0) { ops.push('e'); x--; y--; }
    return ops.reverse();
  }

  /* unique common elements -> longest increasing subsequence (patience) */
  function anchors(a, a0, a1, b, b0, b1) {
    const cnt = new Map();
    for (let i = a0; i < a1; i++) { const v = a[i]; const c = cnt.get(v); if (c) { c.ca++; } else cnt.set(v, { ca: 1, cb: 0, ai: i, bi: -1 }); }
    for (let j = b0; j < b1; j++) { const c = cnt.get(b[j]); if (c) { c.cb++; c.bi = j; } }
    const cand = [];
    for (let i = a0; i < a1; i++) { const c = cnt.get(a[i]); if (c && c.ca === 1 && c.cb === 1) cand.push([i, c.bi]); }
    if (!cand.length) return [];
    // LIS on bi
    const tails = [], prev = new Int32Array(cand.length).fill(-1), tailIdx = [];
    for (let i = 0; i < cand.length; i++) {
      const v = cand[i][1];
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < v) lo = mid + 1; else hi = mid; }
      tails[lo] = v; tailIdx[lo] = i; prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
    }
    const res = []; let p = tailIdx[tails.length - 1];
    while (p >= 0) { res.push(cand[p]); p = prev[p]; }
    return res.reverse();
  }

  /* full sequence diff with prefix/suffix trimming and patience splitting */
  // Myers を先に試す上限（左右の行数の合計）と、その手間の上限
  const MYERS_MAX = 60000, MYERS_WORK = 4e6;
  function seq(a, b) {
    const ops = [];
    const push = (c, n) => { for (let i = 0; i < n; i++) ops.push(c); };
    function solve(a0, a1, b0, b1, depth) {
      let pre = 0; while (a0 + pre < a1 && b0 + pre < b1 && a[a0 + pre] === b[b0 + pre]) pre++;
      let suf = 0; while (a1 - suf > a0 + pre && b1 - suf > b0 + pre && a[a1 - suf - 1] === b[b1 - suf - 1]) suf++;
      push('e', pre);
      const x0 = a0 + pre, x1 = a1 - suf, y0 = b0 + pre, y1 = b1 - suf;
      if (x0 === x1) push('i', y1 - y0);
      else if (y0 === y1) push('d', x1 - x0);
      else {
        let done = false;
        const n2 = (x1 - x0) + (y1 - y0);
        /* まず Myers（最小の差分）を試す。手間がかかりすぎたときだけ、目印（どちらにも1回だけ
           出てくる行）で分割する。
           v1.5.16 までは合計 1,500 行を超えると必ず目印で分割していたため、条例の新旧対照表で
           ページのフッター（…法制課 6 / 10）だけが目印になり、ページの区切りが動いて隣のページへ
           流れた 37 行が境界の内側に閉じ込められ、同じ本文が「左のみ 261 行・右のみ 267 行」として
           二重に出ていた（5回目のレビューで R12 が報告。Myers なら 3 行の挿入・削除で済む）。
           MYERS_WORK：手間の上限。超えたら目印での分割に回す（50万行の CSV などを待たせないため）。
           切り出し（slice）は必要になってからにする：50万行の区間をいちいち複写すると、
           目印で分割する側に回す場合でも1秒ほど余計にかかる */
        let r = n2 <= MYERS_MAX ? myers(a.slice(x0, x1), b.slice(y0, y1), 2500, n2 > 1500 ? MYERS_WORK : Infinity) : null;
        if (!r && depth < 200) {
          const an = anchors(a, x0, x1, b, y0, y1);
          if (an.length) {
            let pa = x0, pb = y0;
            for (const [ai, bi] of an) { solve(pa, ai, pb, bi, depth + 1); ops.push('e'); pa = ai + 1; pb = bi + 1; }
            solve(pa, x1, pb, y1, depth + 1);
            done = true;
          }
        }
        if (!done) {
          if (!r) r = myers(a.slice(x0, x1), b.slice(y0, y1), 2500);
          if (r) for (const o of r) ops.push(o);
          else { push('d', x1 - x0); push('i', y1 - y0); }
        }
      }
      push('e', suf);
    }
    solve(0, a.length, 0, b.length, 0);
    return ops;
  }

  /* --- similarity for aligning lines inside a change block --- */
  function bigrams(s) {
    s = s.replace(/\s+/g, ' ').trim().slice(0, 400);
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) { const g = s.substr(i, 2); m.set(g, (m.get(g) || 0) + 1); }
    if (s.length === 1) m.set(s, 1);
    return m;
  }
  function dice(ma, mb) {
    let na = 0, nb = 0, inter = 0;
    for (const v of ma.values()) na += v;
    for (const v of mb.values()) nb += v;
    if (!na || !nb) return 0;
    for (const [g, v] of ma) { const w = mb.get(g); if (w) inter += Math.min(v, w); }
    return 2 * inter / (na + nb);
  }
  /* 変更のまとまりの中で、似た行どうしを組にする（順序は保つ）。返り値：[左の番号|-1, 右の番号|-1] の並び（dl・il の中の番号）。
     - 似ている度合いは 2文字の組（bigram）の重なり（Dice 係数）。SIM_MIN 未満は組にしない
     - 長い行ほど重く数える：短い見出しや空行がたまたま一致するより、長い本文が「ほぼ同じ」であることを優先する
     - 似ている度合いは2乗して数える：「ほぼ同じ」行どうしの組を、「そこそこ似た」行どうしの組より大きく優先する
       （番号だけが違う同じ規則の行が並ぶ設定ファイルで、1行削って番号を詰めたとき、同じ番号の別の規則と組にしないため）
       （請求項を1つ削って番号を繰り上げた文書で、【請求項２】どうしではなく、旧３の本文と新２の本文を組にするため）
     - 大きなまとまり（25万セル超）は、対角線の近く（帯）だけを調べる。さらに大きいものは上から順に
     same(i, j)：比較条件の上で同じ行かどうか（省略時は文字が同じかどうか） */
  /* WORK_MAX：似ている度合いを調べる手間の上限。
     似ている度合い（2文字の組の重なり）を1組求めるのに、行の長さに比例した手間がかかる。
     「調べるます目の数 × 行の長さ」がこれを超えるときは、上から順に対応させる（安い方法）に切り替える。
     4回目のレビューで、違う行が多いファイル（3万行のログで 25,490 行が変更）だと、
     ここだけで 16 秒ブラウザが止まっていた（R08・R10 が報告） */
  const SIM_MIN = 0.3, FULL_CELLS = 250000, BAND = 80, ALIGN_MAX = 20000, WORK_MAX = 2e7;
  /* 1回の比較の中で、似ている度合いを調べるのに使ってよい手間の合計。
     小さな変更のまとまりでも、数が多いと積み上がる（3万行のログで 360 個のまとまり＝16 秒かかっていた）。
     使い切ったあとのまとまりは、上から順に対応させる（表示は少し粗くなるが、画面が止まるよりよい） */
  let alignBudget = WORK_MAX;
  function align(dl, il, A, B, same) {
    const n = dl.length, m = il.length;
    const idx = () => { const r = []; for (let i = 0; i < Math.max(n, m); i++) r.push([i < n ? i : -1, i < m ? i : -1]); return r; };
    if (!n || !m) return idx();
    if (n === 1 && m === 1) return [[0, 0]]; // 1行の置き換えは、似ていなくても左右に並べる
    if (n + m > ALIGN_MAX) return idx();
    const la = dl.map(i => A[i].trim().length), lb = il.map(j => B[j].trim().length);
    // 調べる手間の見積もり。多すぎるときは、似ている度合いを使わず、上から順に対応させる
    const band0 = n * m > FULL_CELLS ? Math.max(BAND, Math.abs(n - m) + BAND) : Infinity;
    const cellsUsed = band0 === Infinity ? n * m : n * Math.min(m, 2 * band0 + 1);
    const avgLen = ((la.reduce((x, y) => x + Math.min(y, 400), 0) + lb.reduce((x, y) => x + Math.min(y, 400), 0)) / (n + m)) || 1;
    const work = cellsUsed * avgLen;
    if (work > alignBudget) { alignBudget = Math.min(0, alignBudget); return idx(); }
    alignBudget -= work;
    const ga = dl.map(i => bigrams(A[i])), gb = il.map(j => bigrams(B[j]));
    const sim = (i, j) => (same ? same(dl[i], il[j]) : A[dl[i]] === B[il[j]]) || (!la[i] && !lb[j]) ? 1 : dice(ga[i], gb[j]);
    const wt = (i, j) => 1 + Math.sqrt(Math.min(la[i], lb[j], 400));
    const band = band0;
    const lo = new Int32Array(n + 1), hi = new Int32Array(n + 1), S = [];
    for (let i = 0; i <= n; i++) {
      const c = band === Infinity ? 0 : Math.round(i * m / n);
      lo[i] = band === Infinity ? 0 : Math.max(0, c - band); hi[i] = band === Infinity ? m : Math.min(m, c + band);
      S.push(new Float64Array(hi[i] - lo[i] + 1));
    }
    const NEG = -1e9, get = (i, j) => (j < lo[i] || j > hi[i]) ? NEG : S[i][j - lo[i]];
    for (let i = 1; i <= n; i++) for (let j = Math.max(1, lo[i]); j <= hi[i]; j++) {
      const s = sim(i - 1, j - 1), d = get(i - 1, j - 1);
      S[i][j - lo[i]] = Math.max(get(i - 1, j), get(i, j - 1), s >= SIM_MIN && d > NEG ? d + s * s * wt(i - 1, j - 1) : NEG);
    }
    const res = []; let i = n, j = m, matched = 0;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0) {
        const s = sim(i - 1, j - 1), d = get(i - 1, j - 1);
        if (s >= SIM_MIN && d > NEG && Math.abs(get(i, j) - (d + s * s * wt(i - 1, j - 1))) < 1e-9) { res.push([i - 1, j - 1]); i--; j--; matched++; continue; }
      }
      if (i > 0 && (j === 0 || get(i, j) === get(i - 1, j) || get(i, j - 1) <= NEG)) { res.push([i - 1, -1]); i--; }
      else { res.push([-1, j - 1]); j--; }
    }
    // 似た組が1つもなく行数が同じなら、まるごとの書き換え：上から順に左右へ並べる
    if (!matched && n === m) return idx();
    res.reverse();
    // 組にならなかった行の連なり（組と組の間）：左右の行数が同じなら、上から順に左右へ並べる（1行ずつの書き換え）。
    // 違うなら、左のみ → 右のみ の順に出す（どの行がどの行に変わったとは言えない）
    const out = [];
    for (let k = 0; k < res.length;) {
      if (res[k][0] >= 0 && res[k][1] >= 0) { out.push(res[k++]); continue; }
      const L = [], R = [];
      while (k < res.length && (res[k][0] < 0 || res[k][1] < 0)) { if (res[k][0] >= 0) L.push(res[k][0]); else R.push(res[k][1]); k++; }
      if (L.length === R.length) for (let q = 0; q < L.length; q++) out.push([L[q], R[q]]);
      else { for (const x of L) out.push([x, -1]); for (const y of R) out.push([-1, y]); }
    }
    return out;
  }

  /*
   * rows: {a: lineIdx|-1, b: lineIdx|-1, t: 'e'|'c'|'d'|'i'|'w', blk: blockIdx|-1}
   * blocks: {r0, r1 (row range), a0, a1, b0, b1 (line ranges)}
   * opts.same(i, j)：比較条件の上で A[i] と B[j] が同じ行かどうか（省略時は文字が同じかどうか）
   *
   * 変更のまとまりが、弱い同一行（空行や短い見出しなど。合計 WEAK_CHARS 文字以下・WEAK_LINES 行以下）だけをはさんで続くときは、
   * それらを1つの領域として、似た行どうしで対応付けし直す。行の並びの比較（LCS）は「まったく同じ行」を優先して固定するので、
   * 段落を1つ足した・項目を1つ削って番号を繰り上げた、という文書では、空行や見出しだけが一致し、本文が1つずれた相手と組になるため
   */
  const WEAK_CHARS = 16, WEAK_LINES = 3;
  function buildRows(ops, A, B, opts = {}) {
    alignBudget = WORK_MAX;   // 1回の比較ごとに、使える手間を戻す
    const rows = [], blocks = [];
    const same = opts.same || ((i, j) => A[i] === B[j]);
    let ai = 0, bi = 0, k = 0;
    const isBlank = s => /^\s*$/.test(s);
    while (k < ops.length) {
      if (ops[k] === 'e') { rows.push({ a: ai++, b: bi++, t: 'e', blk: -1 }); k++; continue; }
      const dl = [], il = [];
      let merged = false;
      for (;;) {
        while (k < ops.length && ops[k] !== 'e') { if (ops[k] === 'd') dl.push(ai++); else il.push(bi++); k++; }
        // この先が「弱い同一行 → また変更」なら、同じ領域に入れる
        let e = k, cnt = 0, chars = 0;
        while (e < ops.length && ops[e] === 'e' && cnt <= WEAK_LINES) { chars += A[ai + cnt].trim().length; cnt++; e++; }
        if (cnt >= 1 && cnt <= WEAK_LINES && chars <= WEAK_CHARS && e < ops.length && ops[e] !== 'e' && dl.length + il.length + cnt < ALIGN_MAX) {
          for (let q = 0; q < cnt; q++) { dl.push(ai++); il.push(bi++); }
          k = e; merged = true; continue;
        }
        break;
      }
      const ignorable = !merged && opts.ignoreBlank && dl.every(i => isBlank(A[i])) && il.every(j => isBlank(B[j]));
      if (ignorable) {
        for (let i = 0; i < Math.max(dl.length, il.length); i++) rows.push({ a: i < dl.length ? dl[i] : -1, b: i < il.length ? il[i] : -1, t: 'w', blk: -1 });
        continue;
      }
      // 領域の中を対応付ける。同じ行どうしの組は「同じ」（まとまりの外）、それ以外をまとまりにする
      let cur = null, ca = dl.length ? dl[0] : ai, cb = il.length ? il[0] : bi;
      const close = () => { if (cur) { cur.r1 = rows.length; cur.a1 = ca; cur.b1 = cb; blocks.push(cur); cur = null; } };
      for (const [x, y] of align(dl, il, A, B, same)) {
        const a = x >= 0 ? dl[x] : -1, b = y >= 0 ? il[y] : -1;
        if (a >= 0 && b >= 0 && same(a, b)) { close(); rows.push({ a, b, t: 'e', blk: -1 }); }
        else {
          if (!cur) cur = { r0: rows.length, r1: 0, a0: ca, a1: 0, b0: cb, b1: 0 };
          rows.push({ a, b, t: a >= 0 && b >= 0 ? 'c' : a >= 0 ? 'd' : 'i', blk: blocks.length });
        }
        if (a >= 0) ca = a + 1; if (b >= 0) cb = b + 1;
      }
      close();
    }
    return { rows, blocks: splitBig(rows, blocks) };
  }

  /* character-level diff between two strings -> {a:[[s,e]], b:[[s,e]]} in code point indices */
  /* --- 行内（文字・単語）の差分 --- */
  // 単語の区切り：英数字のまとまり／ひらがな／カタカナ／漢字／全角英数／空白／その他1文字
  const TOKEN_RE = /[A-Za-z0-9_]+|[ぁ-ゟ]+|[゠-ヿㇰ-ㇿｦ-ﾟ]+|[一-鿿㐀-䶿豈-﫿々〆ヶ]+|[０-９Ａ-Ｚａ-ｚ]+|[ \t　]+|[\s\S]/gu;
  function tokenize(cps) { // cps: 文字（コードポイント）の配列 → {tok:[], len:[]}
    const tok = [], len = [];
    for (const m of cps.join('').matchAll(TOKEN_RE)) { tok.push(m[0]); len.push(Array.from(m[0]).length); }
    return { tok, len };
  }
  const wordish = s => { let a = 0, n = 0; for (const c of s) { if (c > ' ') n++; if (/[A-Za-z0-9_]/.test(c)) a++; } return n > 0 && a / n > 0.6; };
  /* 区切りのない英数字が長く続く行（Intel HEX・S レコード・Base64・ハッシュ値）は、「単語単位」にすると
     行まるごとが1語になり、どの桁が変わったのか分からなくなる。いちばん長いひと続きが AUTO_RUN を超える行は、
     「自動」でも文字単位で比べる（4回目のレビューで R09 が報告） */
  const AUTO_RUN = 24;
  const longRun = s => { let m = 0, c = 0; for (const ch of s) { if (/[A-Za-z0-9_]/.test(ch)) { if (++c > m) m = c; } else c = 0; } return m; };
  const DIG = /[0-9０-９]/;
  // 数字のまとまり（3桁区切りのカンマは、後ろがちょうど3桁のときだけ数字の一部とみなす。CSVの区切りと区別するため）
  // 符号は、直前が英数字でないときだけ数字の一部とみなす（2026-11-26 や ABC-123 のハイフンを負号と誤認しない）
  // △ ▲ ▽ ▼ は、会計・金融の書類で負の数を表す（△1,000 ＝ −1,000）ので、符号として読む
  const SIGN = '(?:(?<![0-9０-９A-Za-zＡ-Ｚａ-ｚ])[-+−]|[△▲▽▼])?';
  const NUM_RE = new RegExp(SIGN + '(?:[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+(?![0-9０-９])|[0-9０-９]+)(?:[.．][0-9０-９]+)?', 'gu');
  // CSV では、カンマは区切りなので3桁区切りとみなさない（S12,300,156 を 12,300,156 と読まない）。
  // ただし引用符の中は1つの項目なので、そこだけは3桁区切りとして読む（"1,137,400" を 1,137 と 400 に割らない）
  const NUM_RE_CSV = new RegExp(SIGN + '[0-9０-９]+(?:[.．][0-9０-９]+)?', 'gu');
  /* CSV の行を、引用符の外と中の区間に分ける。返り値：[{ from, to, quoted }]（文字の位置は UTF-16 の添字） */
  function csvParts(s) {
    const out = []; let st = 0, q = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '"') continue;
      if (q && s[i + 1] === '"') { i++; continue; }   // "" は項目の中の引用符
      out.push({ from: st, to: i + (q ? 1 : 0), quoted: q }); st = i + (q ? 1 : 0); q = !q;
    }
    out.push({ from: st, to: s.length, quoted: q });
    return out.filter(p => p.to > p.from);
  }
  function numberSpans(arr, csv) {
    const s = arr.join(''), out = [];
    /* UTF-16 の添字 → コードポイントの添字（絵文字などで2つ分になる文字があるため）。
       対応表を1回だけ作る。数字1つごとに先頭から数え直すと、1行が数十万文字で数字が数万個あるファイルで
       37 秒かかっていた（長さが同じなら、代わる文字はないので添字もそのまま） */
    const plain = s.length === arr.length;
    let map = null;
    if (!plain) {
      map = new Int32Array(s.length + 1);
      let u = 0;
      for (let k = 0; k < arr.length; k++) { const w = arr[k].length; for (let j = 0; j < w; j++) map[u + j] = k; u += w; }
      map[s.length] = arr.length;
    }
    const cpAt = i => plain ? i : map[i];
    const scan = (from, to, re) => {
      for (const m of s.slice(from, to).matchAll(re)) {
        const st = cpAt(from + m.index);
        out.push({ st, en: st + Array.from(m[0]).length, text: m[0] });
      }
    };
    if (csv) for (const p of csvParts(s)) scan(p.from, p.to, p.quoted ? NUM_RE : NUM_RE_CSV);
    else scan(0, s.length, NUM_RE);
    out.sort((x, y) => x.st - y.st);
    return out;
  }
  // 変わった範囲が数字にかかっていたら、数字全体（1,200 など）まで広げる
  /* 変更の範囲を「数字全体」へ広げるのは、桁数がこれ以下のときだけ。
     固定長テキスト（区切りのない数字の列）や 13 桁の JAN コードでは、広げると変わった桁が分からなくなる
     （4回目のレビューで R04 が報告） */
  const EXPAND_MAX = 12;
  function expandNumbers(arr, ranges, points, csv, numPts) {
    const nums = numberSpans(arr, csv).filter(n => n.en - n.st <= EXPAND_MAX), out = [];
    for (const [s0, e0] of ranges) {
      // 数字と数字の間に、数字でない文字（見えない文字など）が入った：両側の数字までを1つの変更として示す
      const mid = e0 > s0 && DIG.test(arr[s0 - 1] || '') && DIG.test(arr[e0] || ''), s = mid ? s0 - 1 : s0, e = mid ? e0 + 1 : e0;
      let a = s0, b = e0;
      for (const n of nums) if (n.st < e && n.en > s) { a = Math.min(a, n.st); b = Math.max(b, n.en); }
      out.push([a, b]);
    }
    const pts = [];
    for (const q of points) { // 数字の中や端で文字が消えた／増えた → その数字全体を変更扱いに
      // 数字の途中なら常に、数字の端なら、反対側で増えた／消えた文字が数字のとき（1,200→11,200 など）だけ、数字全体を変更扱いにする。
      // 数字のあとに「X」や見えない文字が足されただけなら、位置の印だけにする（左の数字全体に取り消し線を引くと、数字が消されたように見える）
      const n = nums.find(n => q >= n.st && q <= n.en && ((q > n.st && q < n.en) || (!numPts ? DIG.test(arr[q - 1] || '') || DIG.test(arr[q] || '') : (q === n.en && numPts.tail.has(q)) || (q === n.st && numPts.head.has(q)))));
      if (n) out.push([n.st, n.en]); else pts.push(q);
    }
    out.sort((x, y) => x[0] - y[0]);
    const merged = []; for (const r of out) addR(merged, r[0], r[1]);
    return { ranges: merged, points: pts.filter(q => !merged.some(([s, e]) => q > s && q < e)) };
  }
  /*
   * s1, s2 の違いを返す。unit: 'char' | 'word' | 'auto'
   * 戻り値 {a, b: 変わった範囲[[開始,終了]]（文字＝コードポイント単位）, pa, pb: 反対側で挿入・削除が起きた位置, A, B: 文字配列}
   */
  /* fold：比較条件（全角半角・大文字小文字・空白を無視）に合わせて比べるための関数。文字の配列を受け取り、
     { k: 比べるときの形の配列, idx: それぞれの元の位置（始まり）, end: 元の位置（終わり） } を返す。結果の範囲は、元の文字の位置に直して返す */
  function chars(s1, s2, unit = 'char', csv = false, fold = null) {
    const A0 = Array.from(s1), B0 = Array.from(s2);
    const fa = fold ? fold(A0) : null, fb = fold ? fold(B0) : null;
    const A = fa ? fa.k : A0, B = fb ? fb.k : B0;
    const backR = (ranges, f) => f ? ranges.map(([x, y]) => [f.idx[x], f.end[y - 1]]) : ranges;
    const backQ = (q, f, n) => !f ? q : q < f.idx.length ? f.idx[q] : f.end.length ? f.end[f.end.length - 1] : n;
    const backN = (np, f, n) => !f ? np : { head: new Set([...np.head].map(q => backQ(q, f, n))), tail: new Set([...np.tail].map(q => backQ(q, f, n))) };
    const u = unit === 'auto' ? (wordish(s1 + s2) && longRun(s1) <= AUTO_RUN && longRun(s2) <= AUTO_RUN ? 'word' : 'char') : unit;
    // 先頭・末尾の共通部分を先に除く（長い行でも違う部分だけを示せるように）
    let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++;
    let s = 0; while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
    if (u === 'word') { // 単語の途中で切れないよう、共通部分の端を単語の境界まで戻す
      const isW = c => c && /[A-Za-z0-9_]/.test(c);
      while (p > 0 && isW(A[p - 1]) && (isW(A[p]) || isW(B[p]))) p--;
      while (s > 0 && isW(A[A.length - s]) && (isW(A[A.length - s - 1]) || isW(B[B.length - s - 1]))) s--;
    }
    const ma = A.length - s - p, mb = B.length - s - p;
    const whole = () => ({ a: backR(ma ? [[p, A.length - s]] : [], fa), b: backR(mb ? [[p, B.length - s]] : [], fb), pa: (ma ? [] : [p]).map(q => backQ(q, fa, A0.length)), pb: (mb ? [] : [p]).map(q => backQ(q, fb, B0.length)), A: A0, B: B0, csv });
    const MA = A.slice(p, A.length - s), MB = B.slice(p, B.length - s);
    // 比較単位の列（1文字ずつ、または単語ずつ）とその長さ
    let ua, ub, la, lb;
    if (u === 'word') { const ta = tokenize(MA), tb = tokenize(MB); ua = ta.tok; la = ta.len; ub = tb.tok; lb = tb.len; }
    else { ua = MA; ub = MB; la = null; lb = null; }
    // 長い行（1行だけの JSON・minify したコードなど）でも、違いが少なければ変わった所だけを示す。
    // 違いが多すぎて手間がかかりすぎるときは、最初の違いから最後の違いまでをまとめて示す
    const big = ma > 6000 || mb > 6000;
    let ops = myers(ua, ub, 1500, big ? 2e7 : Infinity);
    if (!ops) { if (big) return whole(); ops = []; for (let i = 0; i < ua.length; i++) ops.push('d'); for (let j = 0; j < ub.length; j++) ops.push('i'); }
    // 連続する同じ種類の操作をまとめる（長さは文字数で数える）
    const runs = []; let ka = 0, kb = 0;
    for (const o of ops) {
      const l = runs[runs.length - 1];
      if (o === 'e') { const n = la ? la[ka] : 1; ka++; kb++; if (l && l.t === 'e') l.n += n; else runs.push({ t: 'e', n }); }
      else { let x = l; if (!x || x.t !== 'x') { x = { t: 'x', d: 0, i: 0 }; runs.push(x); } if (o === 'd') { x.d += la ? la[ka] : 1; ka++; } else { x.i += lb ? lb[kb] : 1; kb++; } }
    }
    // 反対側で増えた／消えた文字が、数字に続く形かどうか（tail：数字や小数点・桁区切りで始まる＝数字の後ろに続く。head：数字や符号で終わる＝数字の前に付く）
    const npa = { head: new Set(), tail: new Set() }, npb = { head: new Set(), tail: new Set() }, ra = [], rb = [], pa = [], pb = [];
    const isW = c => /[A-Za-z0-9_]/.test(c);
    const mark = (np, q, arr, x, y) => { if (/[0-9０-９.．,，]/.test(arr[x] || '')) np.tail.add(q); if (/[0-9０-９+\-−]/.test(arr[y - 1] || '')) np.head.add(q); };
    let ia = p, ib = p;
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      if (run.t === 'e') {
        // 変更にはさまれた1文字だけの一致は、変更に含めて読みやすくする
        if (r > 0 && r < runs.length - 1 && run.n <= 1) { addR(ra, ia, ia + run.n); addR(rb, ib, ib + run.n); }
        ia += run.n; ib += run.n;
      } else {
        let x = ia, y = ib, d = run.d, n = run.i;
        if (u === 'word' && d && n) {
          // 語の単位で比べたときの置き換え：日本語は「管理者」と「管理者及」のように漢字の連なりが1語になるので、
          // 先頭・末尾の同じ文字を除いて、変わった文字だけを示す（英数字の語は、語の途中では切らない）
          while (d && n && A[x] === B[y] && !isW(A[x])) { x++; y++; d--; n--; }
          while (d && n && A[x + d - 1] === B[y + n - 1] && !isW(A[x + d - 1])) { d--; n--; }
        }
        if (d) addR(ra, x, x + d); else if (n) { pa.push(x); mark(npa, x, B, y, y + n); } // 左には何もない → 右で挿入された位置
        if (n) addR(rb, y, y + n); else if (d) { pb.push(y); mark(npb, y, A, x, x + d); } // 右には何もない → 左で削除された位置
        ia += run.d; ib += run.i;
      }
    }
    const xa = expandNumbers(A0, backR(ra, fa), pa.map(q => backQ(q, fa, A0.length)), csv, backN(npa, fa, A0.length));
    const xb = expandNumbers(B0, backR(rb, fb), pb.map(q => backQ(q, fb, B0.length)), csv, backN(npb, fb, B0.length));
    return { a: xa.ranges, b: xb.ranges, pa: xa.points, pb: xb.points, A: A0, B: B0, csv };
  }

  /* 数字の変化（差額・増減率）。変わった範囲にかかる数字どうしを順に対応付ける */
  // 量ではない数字（日付・時刻・番号）には差を付けない。％の値は「ポイント」で示す
  const DATE_NEAR = /[年月日時分秒曜\/:：／]/;
  /* その数字が、Excel から取り出した数式（「値 ‹=数式›」の形）の中にあるか。
     数式の中の数字（=ROUNDDOWN(G67*0.05,0) の 0.05 や、=SUMIF(A$2:A$492,…) の 492）に増減を出すと、
     式そのものが書き換わったように見える（4回目のレビューで R04・R06・R09 が報告） */
  function inFormula(arr, n) {
    for (let i = n.st - 1; i >= 0; i--) { if (arr[i] === '›') return false; if (arr[i] === '‹') return true; }
    return false;
  }
  function kindOf(arr, n) {
    if (arr[0] === '=' && arr.slice(0, 5).join('') === '=====') return 'skip';           // 「===== ページ 3 =====」などの区切り
    if (inFormula(arr, n)) return 'skip';                                                 // 数式の中（‹=…›）
    /* 桁の多い数で、3桁区切りのないもの：JAN コード（13桁）・口座番号・伝票番号・MARC の更新日時など、量ではない番号。
       11 桁からとするのは、区切りなしで書かれた金額（1234567 など、10桁まで＝100億未満）には差を出したいため
       （4回目のレビューで R04 が、13 桁の JAN コードどうしの引き算で「−445,926,680,960」と出たと報告）。
       小数点があっても整数部の桁数で見る（MARC の 005「20261125143000.0」に札が付いていた。5回目で R15 が報告） */
    if (/^[-+−]?[0-9０-９]{11,}(?:[.．][0-9０-９]*)?$/.test(n.text)) return 'skip';
    // 区切りのない8桁の日付（20261124）。要件 FR-TX-05 の「日付には差を付けない」に当たる
    // （4回目は7桁以上をまとめて除いていたため隠れていた。5回目で R07 が「Δ+293」と報告）
    if (/^(19|20)[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])$/.test(n.text)) return 'skip';
    // 行頭の「4.8」「5.」：節番号・手順番号（前に文字がなく、後ろが空白か「.」のとき）
    if (/^[\s　]*$/.test(arr.slice(0, n.st).join('')) && (/^[\s　]/.test(arr.slice(n.en).join('')) || /^[.．][\s　]/.test(arr.slice(n.en).join('')))) return 'skip';
    const b = arr[n.st - 1] || '', b2 = arr[n.st - 2] || '', a = arr[n.en] || '', a2 = arr[n.en + 1] || '';
    // 「年1.475％」のように後ろが ％ なら、前に「年」があっても日付ではなく割合
    if (/[%％]/.test(a) && !/[\/:：／]/.test(b)) return 'pct';
    if (DATE_NEAR.test(b) || DATE_NEAR.test(a)) return 'skip';                          // 2026/11/27、4月1日、12:30
    // 量ではない番号には差を付けない（「+1 / +33.3%」と出しても意味がなく、読み違える）
    const pre = arr.slice(Math.max(0, n.st - 12), n.st).join(''), post = arr.slice(n.en, n.en + 6).join('');
    if (/[第【［\[]\s*$/.test(pre) || /^\s*[】］\]]/.test(post) || /(請求項|別表|様式|Rev\.?|Ver\.?|ver\.?|版)\s*$/.test(pre)) return 'skip';   // 第3条・第4版・【０００６】・請求項１・Rev.2
    if (/^\s*(条|項(?!目)|号|章|節|編|版)/.test(post)) return 'skip';                                         // 3条、2項、5号、4版（条文・版の番号）
    if ((b === '-' || b === '‐' || b === '－') && /[A-Za-zＡ-Ｚａ-ｚ]/.test(b2)) return 'skip';                // TW-21、IT-000123（型式・管理番号）
    if (b === '.' && /[A-Za-z]/.test(b2)) return 'skip';                                                      // Rev.2、v.3
    if ((b === '.' && /[0-9]/.test(b2) && /\./.test(n.text)) || (a === '.' && /[0-9]/.test(a2)) || /[0-9０-９]+[.．][0-9０-９]+[.．]$/.test(pre)) return 'skip';  // 2.4.0・10.10.200.41・2026.11.20（版番号・IP アドレス・日付）
    if (/^[A-Za-z]+[0-9]/.test(post)) return 'skip';                                                           // 24H2（数字・英字・数字と続く名前）
    /* 「12'30"」のような分・秒の組み（放送尺・経過時間）。分だけ・秒だけを引き算すると、
       全体では 40 秒短くなっているのに「+20 / +66.7%」と増えたように読める
       （5回目のレビューで R08 が 12'30" → 11'50" で報告） */
    if (/^['’′][0-9０-９]{1,2}["”″]/.test(post)) return 'skip';                                                  // 分の側（12'30" の 12）
    if (/[0-9０-９]['’′]$/.test(pre)) return 'skip';                                                            // 秒の側（12'30" の 30）
    if (/^(19|20)[0-9]{2}[.．](0[1-9]|1[0-2])$/.test(n.text)) return 'skip';                                    // 2024.06（年.月）
    if (/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*$/.test(pre)) return 'skip';             // Nov 14
    if (/^\s*[\/／]\s*[0-9０-９]/.test(post) || /[0-9０-９]\s*[\/／]\s*$/.test(pre)) return 'skip';              // 7 / 10（ページ番号・分数）
    if (/^\s*[-－–]\s*$/.test(post) && /^\s*[-－–]\s*$/.test(arr.slice(0, n.st).join(''))) return 'skip';      // - 3 -（ページ番号だけの行）
    { let q = n.st - 1, url = false; for (let c = 0; q >= 0 && c < 300 && !/\s/.test(arr[q]); q--, c++) if (arr[q] === '/' && arr[q - 1] === '/' && arr[q - 2] === ':') { url = true; break; } if (url) return 'skip'; } // URL の中
    if ((b === '-' || b === '－') && /[0-9０-９]/.test(b2)) return 'skip';               // 2026-11-27 の 11・27
    if ((a === '-' || a === '－') && /[0-9０-９]/.test(a2)) return 'skip';
    if (/[A-Za-zＡ-Ｚａ-ｚ_#№]/.test(b) || /^No\.?$/i.test(arr.slice(Math.max(0, n.st - 3), n.st).join('').trim())) return 'skip'; // S12、G4、v3、#12、No.5（記号・番号）
    // 指数表記（1.5E-5 など）の仮数・指数は、それだけでは量にならないので差を付けない（1E-5→2E-5 を「+1」と出さない）
    // （e のあとに、符号と数字が続き、そのあとが英字でないもの。「20E-mail」のような並びは指数表記としない）
    if (/^[eEｅＥ][+\-−]?[0-9０-９]+(?![A-Za-zＡ-Ｚａ-ｚ])/.test(arr.slice(n.en, n.en + 8).join(''))) return 'skip';
    if (/[0-9０-９][eEｅＥ][+\-−]?$/.test(arr.slice(Math.max(0, n.st - 3), n.st).join(''))) return 'skip';               // 指数部（1.0e+22 の 22）
    if (/[%％]/.test(a)) return 'pct';
    return 'num';
  }
  function numbersIn(arr, ranges, csv) { return numbersWhere(arr, csv, n => ranges.some(([a, b]) => a < n.en && b > n.st)); }
  function numbersWhere(arr, csv, keep) {
    return numberSpans(arr, csv).filter(keep).map(n => {
      const t = n.text.normalize('NFKC').replace(/[,，]/g, '').replace('−', '-').replace(/^[△▲▽▼]/, '-');
      return { st: n.st, en: n.en, v: parseFloat(t), t, dec: (t.split('.')[1] || '').length, kind: kindOf(arr, n) };
    }).filter(n => isFinite(n.v));
  }
  // 数の文字列（-1234.5）を、小数 dec 桁にそろえた整数（BigInt）にする。差を正確に出すため：
  // parseFloat は 15〜16 桁を超えると丸めるので、桁の多い数（9,007,199,254,740,993 など）の差がずれる
  function scaled(t, dec) {
    const neg = t[0] === '-', [i, f = ''] = t.replace(/^[+-]/, '').split('.');
    const b = BigInt((i || '0') + f.padEnd(dec, '0'));
    return neg ? -b : b;
  }
  function fmtScaled(b, dec) { // 絶対値を、3桁区切り・小数 dec 桁で
    const s = (b < 0n ? -b : b).toString().padStart(dec + 1, '0'), i = s.slice(0, s.length - dec);
    return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec ? '.' + s.slice(-dec) : '');
  }
  /* 左右の数字を組にする。
     表の行（タブ区切り。Excel・TSV）で、左右のセルの数が同じときは「同じセルの中の、同じ順番の数字」どうしを組にする。
     そうしないと、旧の税込と新の税抜がたまたま同じ値だったときに列が1つずれて組まれ、
     別の列どうしを引き算した札が出る（4回目のレビューで R16 が報告。R15 の XML の属性の並べ替えも同じ）。
     タブのない行は、これまでどおり出てきた順に組にする */
  // 行をタブで区切ったセルの範囲 [from, to) の一覧
  function cellSpans(arr) {
    const out = []; let st = 0;
    for (let i = 0; i < arr.length; i++) if (arr[i] === '\t') { out.push([st, i]); st = i + 1; }
    out.push([st, arr.length]);
    return out;
  }
  /* 表の行（タブ区切り。Excel・TSV）で、左右のセルの数が同じときは、**セルごとに**数字を組にする。
     行全体で「出てきた順」に組にすると、旧の税込と新の税抜がたまたま同じ値だったときに列が1つずれて組まれ、
     別の列どうしを引き算した札が出る（4回目のレビューで R16 が報告。R15 の XML の属性の並べ替えも同じ）。
     CSV・TSV の行も、同じようにカンマ（引用符の外）とタブで区切って、項目ごとに組にする。
     v1.5.16 までは「タブのある行」だけが対象で、CSV は行全体で出てきた順に組んでいた。
     そのため、備考に日付（「数量変更（11/26）」）が入ると左右で数字の個数が変わり、
     「個数が違えば札を出さない」規則に当たって、その行の札が1つ残らず消えていた
     （5回目のレビューで R10 が、発注 CSV で数字の札が1つも出ないと報告）。
     項目ごとなら、日付の入った備考の項目だけが外れ、数量・単価の札は残る。
     返り値：[[左の数, 右の数], …]。組にできないときは null */
  function csvCellSpans(arr) {
    const out = []; let st = 0, q = false;
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i];
      if (c === '"') { if (q && arr[i + 1] === '"') { i++; continue; } q = !q; continue; }
      if (!q && (c === ',' || c === '\t')) { out.push([st, i]); st = i + 1; }
    }
    out.push([st, arr.length]);
    return out;
  }
  /* 行の先頭にある「品番・コード」。左右で違っていれば、その2行は別の品目なので、
     数字どうしを引き算した札（値上げ率など）を出してはいけない
     （5回目のレビューで R18 が、廃番の FZ-1097 と新規の FZ-1105 が1つの「変更」に並べられ
      「Δ+600 / +46.9%円」と出た、炭酸水500ml と 麦茶600ml が突き合わされたと報告。R08 B4 も同じ根）。
     英字で始まり数字が続くもの（FZ-1105・ME02・DR-5068）だけを見る。
     数字だけの先頭（行番号・連番）は品番と区別できないので対象にしない */
  const CODE_RE = /^[A-Za-zＡ-Ｚａ-ｚ]{1,6}[-‐－_]?[0-9０-９]{2,}[A-Za-z0-9０-９-]*$/;
  // CODE_MAX：先頭の区切りを探す範囲。長い1行（300万文字の JSON など）で行全体をつなぎ直さないための上限
  const CODE_MAX = 40;
  const headCode = arr => {
    let i = 0;
    while (i < arr.length && i <= CODE_MAX && arr[i] !== '\t' && arr[i] !== ' ' && arr[i] !== '\u3000') i++;
    if (i > CODE_MAX) return null;
    const t = arr.slice(0, i).join('');
    return CODE_RE.test(t) ? t : null;
  };
  function pairByCell(A, B, csv) {
    const cells = x => csv ? csvCellSpans(x) : (x.includes('\t') ? cellSpans(x) : null);
    const sa = cells(A), sb = cells(B);
    if (!sa || !sb || sa.length < 2 || sa.length !== sb.length) return null;
    const out = [];
    for (let i = 0; i < sa.length; i++) {
      const [a0, a1] = sa[i], [b0, b1] = sb[i];
      const ta = A.slice(a0, a1).join(''), tb = B.slice(b0, b1).join('');
      if (ta === tb) continue;   // 変わっていないセル
      /* 品番・コードの項目が左右で違う → その2行は別の記録なので、この行には札を1つも出さない。
         「行のずれを合わせない」で、原料コード RM-1001 の行と RM-1085 の行が同じ行番号で並び、
         配合量 12.0 と 75.0 から「Δ+63.0 / +525.0%」と出ていた（5回目のレビューで R02 が報告）。
         行頭のコードを見る規則（headCode）では、コードが3列目にある表を拾えなかった */
      if (ta.length <= CODE_MAX && tb.length <= CODE_MAX && CODE_RE.test(ta.trim()) && CODE_RE.test(tb.trim())) return [];
      const na = numbersWhere(A, csv, n => n.st >= a0 && n.en <= a1), nb = numbersWhere(B, csv, n => n.st >= b0 && n.en <= b1);
      if (na.length !== nb.length) continue;                                  // 数字の個数が違うセルは組にしない
      na.forEach((o, k) => out.push([o, nb[k]]));
    }
    return out;
  }
  // 数字のすぐ後ろの文字（単位）。「1か月」→「2週間」のように単位が変わったものは、差を出しても意味がない
  const unitAfter = (arr, n) => arr.slice(n.en, n.en + 3).join('').replace(/[\s　].*$/, '').replace(/[)）,，。、].*$/, '');
  /* 片方が「数字だけの行」、もう片方が文章の行。「行のずれを合わせない」で同じ行番号どうしを
     並べると起こる（字幕ファイルの通し番号「100」と、本文「海の 0.1 度の変化が…」が並び、
     「Δ+99.9 / +99900.0%」と出ていた。5回目のレビューの R08 の確認中に見つけた）。
     別のものを突き合わせているので、差を出しても意味がない */
  const NUMONLY_RE = /^[-+−]?[0-9０-９][0-9０-９,，.．]*$/;
  // 長さで先に切る（300万文字の1行をつなぎ直さないため）。数字だけの行がこれより長いことはない
  const numOnly = arr => arr.length <= CODE_MAX && NUMONLY_RE.test(arr.join('').trim());
  function numberDeltas(cd) {
    { const ca = headCode(cd.A), cb = headCode(cd.B); if (ca && cb && ca !== cb) return []; }
    if (numOnly(cd.A) !== numOnly(cd.B)) return [];
    let pairs = pairByCell(cd.A, cd.B, cd.csv);
    if (!pairs) {
      const na = numbersIn(cd.A, cd.a, cd.csv), nb = numbersIn(cd.B, cd.b, cd.csv);
      if (na.length !== nb.length) return [];
      pairs = na.map((o, i) => [o, nb[i]]);
    }
    // 1行に数字の変更が多すぎるとき（1行だけのデータなど）は付けない：札で右だけ行が長くなり、左右の同じ場所が並ばなくなる
    if (!pairs.length || pairs.length > 60) return [];
    const res = [];
    pairs.forEach(([o, n]) => {
      if (n.kind === 'skip' || o.kind === 'skip') return;
      if (unitAfter(cd.A, o) !== unitAfter(cd.B, n)) return;   // 単位が変わった（1か月 → 2週間）
      /* 左右とも西暦4桁で、差が小さいもの（2026 → 2027）は年号。年に増減率を出しても意味がない
         （5回目のレビューで R18 が、カタログのフッターに全10ページ「Δ+1 / +0.1%未満」が付くと報告。
          「年」「月」が添えてあるものは DATE_NEAR で除いているが、「2026 秋冬号」のように
          添え字のない年号は残っていた）。桁区切りのある 2,026 は年号としない。
          すぐ後ろに単位が付くもの（2026個 → 2030個）は数量なので、そのまま札を出す */
      if (!unitAfter(cd.A, o) && /^(19|20)[0-9]{2}$/.test(o.t) && /^(19|20)[0-9]{2}$/.test(n.t) && Math.abs(n.v - o.v) <= 20) return;
      const dec = Math.max(n.dec, o.dec), d = scaled(n.t, dec) - scaled(o.t, dec); if (d === 0n) return;
      const up = d > 0n;
      /* 小数の桁が多い値（Excel の改定率 0.07407407407407418 など）の差をそのまま出すと
         17 桁の札になり、1つで画面の半分を食う（5回目のレビューで R18 が報告）。6桁までに丸め、
         丸めたことが分かるよう「約」を付ける。丸めて 0 になるものは「0.000001未満」とする */
      const DMAX = 6;
      let t = (up ? '+' : '−');
      if (dec > DMAX) {
        const sc = 10n ** BigInt(dec - DMAX), ab = d < 0n ? -d : d, r = (ab + sc / 2n) / sc;
        t += r === 0n ? '0.000001未満' : '約' + fmtScaled(r, DMAX).replace(/(\.[0-9]*[1-9])0+$/, '$1').replace(/\.0+$/, '');
      } else t += fmtScaled(d, dec);
      if (n.kind === 'pct' && o.kind === 'pct') t += 'ポイント';
      // 増減率は、元の値が正のときだけ出す。元が 0 のときは計算できず、元が負のとき（−100 → 100 など）は
      // 「+200%」のような、増えたのか減ったのか読み違える数字になるので、差だけを出す
      else if (o.v > 0) {
        // 0.05% に満たない変化を「0.0%」と出すと、変わっていないように読めるので「0.1%未満」とする
        const r = Math.abs((n.v - o.v) / o.v * 100);
        t += ` / ${up ? '+' : '−'}${r < 0.05 ? '0.1%未満' : r.toFixed(1) + '%'}`;
      }
      res.push({ at: n.en, text: t });
    });
    return res;
  }
  /* 1つのまとまりが大きすぎると、［次の差分へ］でも変更点の一覧でもレポートでも中を動けない
     （列が1つ増えた TSV で、4,160 行が「差分 1 箇所」になった。4回目のレビューで R04 が報告）。
     BLK_MAX 行ごとに区切って、移動できる単位にする。
     200 行では足りなかった：Excel の基準日が1つ動いて全行の数式が変わる、累計列のある帳票、
     列が1つ増えた CSV などで「差分 1 / 1 箇所・変更 120 行」となり、［次の差分へ］でも読み上げでも
     中の1行ずつに辿り着けなかった（5回目のレビューで R08・R11・R17 の3人が報告）。50 行にする */
  const BLK_MAX = 50;
  function splitBig(rows, blocks) {
    if (!blocks.some(b => b.r1 - b.r0 > BLK_MAX)) return blocks;
    const out = [];
    for (const b of blocks) {
      const n = b.r1 - b.r0;
      if (n <= BLK_MAX) { out.push(b); continue; }
      const parts = Math.ceil(n / BLK_MAX), step = Math.ceil(n / parts);
      let pa = b.a0, pb = b.b0;
      for (let s = b.r0; s < b.r1; s += step) {
        const e = Math.min(b.r1, s + step);
        let a1 = pa, b1 = pb;
        for (let i = s; i < e; i++) { const r = rows[i]; if (r.a >= 0) a1 = r.a + 1; if (r.b >= 0) b1 = r.b + 1; }
        out.push({ r0: s, r1: e, a0: pa, a1, b0: pb, b1 });
        pa = a1; pb = b1;
      }
    }
    for (let k = 0; k < out.length; k++) for (let i = out[k].r0; i < out[k].r1; i++) rows[i].blk = k;
    return out;
  }
  function addR(arr, s, e) {
    if (e <= s) return;
    const last = arr[arr.length - 1];
    if (last && last[1] >= s) last[1] = Math.max(last[1], e); else arr.push([s, e]);
  }

  return { myers, seq, buildRows, chars, numberDeltas, splitBig };
})();
