/* アプリ本体：ファイル読み込み・ファイル欄・タブ・ドラッグ&ドロップ・キーボード */
let S = [null, null];

const App = (() => {
  const app = { tab: 'text', mode: 'file' };
  const slots = $$('#slots .slot');

  function sniff(b) {
    const h = n => b.length > n ? b[n] : -1;
    if (h(0) === 0x25 && h(1) === 0x50 && h(2) === 0x44 && h(3) === 0x46) return 'pdf';
    if (h(0) === 0x89 && h(1) === 0x50 && h(2) === 0x4E && h(3) === 0x47) return 'image/png';
    if (h(0) === 0xFF && h(1) === 0xD8 && h(2) === 0xFF) return 'image/jpeg';
    if (h(0) === 0x47 && h(1) === 0x49 && h(2) === 0x46 && h(3) === 0x38) return 'image/gif';
    if (h(0) === 0x42 && h(1) === 0x4D && b.length > 26) return 'image/bmp';
    if (h(0) === 0x52 && h(1) === 0x49 && h(2) === 0x46 && h(3) === 0x46 && h(8) === 0x57 && h(9) === 0x45 && h(10) === 0x42 && h(11) === 0x50) return 'image/webp';
    if ((h(0) === 0x49 && h(1) === 0x49 && h(2) === 0x2A) || (h(0) === 0x4D && h(1) === 0x4D && h(3) === 0x2A)) return 'tiff';
    if (h(0) === 0x50 && h(1) === 0x4B && h(2) === 3 && h(3) === 4) return 'zip';
    if (h(0) === 0xD0 && h(1) === 0xCF && h(2) === 0x11 && h(3) === 0xE0) return 'ole';
    return null;
  }

  /* ファイルについての案内（形式・空・動く画像など）は、いったん溜めてから1つの通知にまとめて出す。
     v1.5.16 までは prepare() の中から直接 toast() を呼んでいたため、左右をまとめて読み込むと
     2つ目の読み込みの冒頭の toast('') が1つ目の案内を消し、autoTab() の「切り替えました」でも消えていた
     （5回目のレビューで R20 が「0バイトの PDF・Word・Excel・画像に案内が出ない」と報告。
      0バイトの .txt だけ出ていたのは、たまたま最後の案内だったため） */
  let notices = [];
  // side：その案内が「左のファイル」「右のファイル」どちらについてのものか（null＝組について）
  const notice = (msg, isErr = false, ms = 0, side = null) => { notices.push({ msg, isErr, ms, side }); };
  // 片方を読み込み直したときは、その側と組についての案内だけを捨て、反対側の案内は残す
  const dropNotices = side => { notices = notices.filter(n => side == null ? false : (n.side != null && n.side !== side)); };
  function flushNotices() {
    if (!notices.length) return toast('');
    const q = notices;   // 出したあとも残しておく（反対側を読み込んだときに、もう一度まとめて出すため）
    const isErr = q.some(n => n.isErr);
    const ms = Math.max(...q.map(n => n.ms || 0), isErr ? 12000 : 5000, 2600 + 2200 * (q.length - 1));
    toast(q.map(n => n.msg).join('　／　'), isErr, ms);
  }

  function setText(s, text) {
    const sp = Enc.splitLines(text);
    s.lines = sp.lines; s.eol = sp.eol; s.mixed = sp.mixed; s.finalNL = sp.finalNL;
  }

  async function prepare(s, side = null) {
    const b = s.bytes, ext = extOf(s.name), sn = sniff(b);
    s._pages = null;
    const n0 = notices.length;   // このファイルについて案内を出したかどうかの目印（16進の案内を重ねないため）
    const say = (msg, isErr = false, ms = 0) => notice(msg, isErr, ms, side);
    if (sn === 'pdf') {
      s.kind = 'pdf';
      s.pdf = await PDF.open(b, undefined, s.name);
      s.pageCount = s.pdf.numPages;
      const pinfo = { geo: [] };
      setText(s, await PDF.text(s.pdf, (i, n) => { $('#busyMsg').textContent = `PDFのテキストを抽出中… ${i} / ${n}`; }, pinfo));
      // 行ごとの位置（ヘッダー・フッターを比較から外すのに使う）。行数とそろっているときだけ持つ
      if (pinfo.geo.length === s.lines.length) s.geo = pinfo.geo;
      // 文字情報がない PDF か。そのうち「紙を取り込んだスキャン」なのか「アウトライン化した版下・図面」なのかも分ける
      s.noTextLayer = !s.lines.some(l => l.trim() && !/^===== ページ \d+ =====$/.test(l));
      if (s.noTextLayer) {
        s.paperScan = await PDF.isScan(s.pdf);
        if (!s.paperScan) say(`「${s.name}」は文字の情報がない PDF です（文字をアウトライン化した版下・図面のようです）。文字では比較できないため、「重ね合わせ」で見た目を比べてください`, true, 9000);
      }
      s.getPages = async () => (s._pages || (s._pages = await PDF.pages(s.pdf)));
      return;
    }
    if (sn && sn.startsWith('image/')) {
      s.kind = 'image'; s.noText = true; s.mime = sn;
      s.frames = animFrames(b, sn);
      if (s.frames > 1) say(`「${s.name}」は動く画像（${s.frames} コマ）です。比べるのは1コマ目だけです（2コマ目以降の違いは分かりません）`, true, 9000);
      s.lines = []; s.eol = '\r\n';
      s.getPages = async () => (s._pages || (s._pages = await Pages.fromImage(b, sn)));
      await s.getPages();
      /* 劣化のない形式（PNG・BMP・GIF・WebP）は、画面の取り込み・版下・書き出した図とみなし、ずれを許さずに比べる。
         JPEG は、写真と紙の取り込みで使われる形式なので、ずれを 2px まで許す側にする。
         （中身から見分けることも試したが、スキャンと書き出した図を安定して分けられなかった。
           JPEG で書き出した図を厳しく比べたいときは、ずれの許容を 0 にする。その案内を重ね合わせの結果に出す） */
      /* WebP には劣化のない形式（VP8L）と、JPEG と同じく劣化のある形式（VP8）がある。劣化のある WebP は
         JPEG と同じ側に入れる（v1.6.0 までは WebP をすべて劣化なしとみなし、圧縮のノイズまで
         ずれを許さずに拾っていた。AI で手直ししたイラストの比較で分かった。利用者の報告 2026-12-05） */
      s.lossy = /jpeg/.test(sn) || (/webp/.test(sn) && webpLossy(b));
      s.paperScan = s.lossy;
      return;
    }
    if (sn === 'zip') {
      const k = Office.kindOf(s.name, b);
      if (k) {
        const info = {};
        s.kind = k; setText(s, await Office.extract(k, b, info));
        s.getPages = async () => (s._pages || (s._pages = Pages.fromText(s.lines, s.name)));
        // Word の変更履歴が残っている：比較は「すべて承諾した状態」の文字で行うので、削除された文字は比較に出ない。
        // 見落とさないよう、読み込みが終わったら知らせ（noticeTracked）、ファイル欄とテキスト比較の状態表示にも出す
        if (info.tracked) s.tracked = info.tracked;
        // Excel：数式を相対位置の形にした比較用の行（番号がずれただけの数式を違いにしないため。テキスト比較で使う）
        // （抽出した文字の最後の空行は、行に分けるときに落ちるので、その分は切りそろえる）
        if (info.keys && info.keys.length >= s.lines.length && info.keys.length <= s.lines.length + 1) s.cmpKeys = info.keys.slice(0, s.lines.length);
        // 行ごとの「どのシートの何行目か」。変更箇所にセル番地を添えるのに使う
        if (info.pos && info.pos.length >= s.lines.length) s.cellPos = info.pos.slice(0, s.lines.length);
        return;
      }
    }
    if (sn === 'tiff') say('TIFF画像はブラウザで表示できないため、バイナリとして比較します。PNG/JPEG/PDFに変換すると重ね合わせ比較ができます', true);
    else if (/^(zip|7z|lzh|rar|tar|gz|tgz|bz2|xz|cab)$/.test(ext)) say(`「${s.name}」は圧縮ファイル（.${ext}）です。中身は比べられません。展開してから、中のファイルやフォルダを渡してください（いまは、バイナリとして表示しています）`, true, 9000);
    else if (/^(xdw|xbd)$/.test(ext)) say('DocuWorks文書(.xdw)は直接読めないため、バイナリとして比較します。DocuWorksでPDFに変換してから読み込んでください', true);
    else if (sn === 'ole' && /^(doc|xls|ppt)$/.test(ext)) say(`旧形式の .${ext} はテキストを取り出せないため、バイナリとして比較します。.${ext}x 形式で保存し直すと中身を比較できます`, true);
    // OLE なのに .docx・.xlsx・.pptx：Office がパスワードで保護した文書は、中身を暗号化して OLE の入れ物に入れる
    else if (sn === 'ole' && /^(docx|xlsx|pptx|docm|xlsm|pptm)$/.test(ext)) say(`「${s.name}」はパスワードで保護されている可能性があります（中身が暗号化されていて読めません）。Office で開いてパスワードを外し、保存し直してから読み込んでください（いまは、バイナリとして表示しています）`, true);
    else if (ext === 'jtd' || ext === 'jtdc') say('一太郎文書(.jtd)は直接読めないため、バイナリとして比較します。一太郎でPDFまたはWord形式に変換してから読み込んでください', true);
    else if (sn === 'ole') say(`「${s.name}」は古い Office 形式の入れ物（OLE）です。テキストを取り出せないため、バイナリとして比較します`, true);
    else if (!b.length) say(`「${s.name}」は空のファイル（0バイト）です${ext ? `（拡張子は .${ext} ですが、中身が1バイトもありません）` : ''}。中身がないため、反対側の全体が「右のみ（または左のみ）」として出ます`, true);
    s.kind = 'text';
    s.enc = Enc.detect(b);
    s.asciiOnly = s.enc === 'utf-8' && b.every(x => x < 0x80);
    if (s.enc === 'binary') {
      s.kind = 'binary';
      // ここまでに形式ごとの案内を出していなければ、16進で比べることを知らせる
      // （parquet・データベースなど、中身を読めない形式を「比較できた」と誤解させないため）
      if (notices.length === n0) say(`「${s.name}」は中身を読み取れない形式のため、バイナリ（16進）として比較します。中身を比べるには、テキスト・CSV・PDF などに変換してください`, true);
    }
    setText(s, Enc.decode(b, s.enc));
    s.getPages = async () => (s._pages || (s._pages = Pages.fromText(s.lines, s.name)));
  }

  /* 動く画像のコマ数（GIF・APNG・動く WebP）。動かない画像・分からないものは 1。ブラウザは1コマ目だけを描くので、
     2コマ目以降だけが違う画像は「差異なし」になる。そのことを知らせるために数える */
  /* WebP が劣化のある形式か：RIFF の中に「VP8 」（劣化あり）のかたまりがあるか。「VP8L」は劣化なし。
     VP8X（拡張形式）は中にどちらかを持つので、かたまりを順にたどる */
  function webpLossy(b) {
    const tag = i => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
    if (b.length < 20 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return false;
    for (let i = 12; i + 8 <= b.length;) {
      const t = tag(i), n = b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24);
      if (t === 'VP8 ') return true;
      if (t === 'VP8L') return false;
      if (n < 0) return false;
      i += 8 + n + (n & 1);
    }
    return false;
  }
  function animFrames(b, mime) {
    try {
      if (/gif/.test(mime)) {
        let p = 13 + ((b[10] & 0x80) ? 3 * (1 << ((b[10] & 7) + 1)) : 0), n = 0;
        while (p < b.length) {
          const c = b[p];
          if (c === 0x2C) { n++; p += 9; if (b[p] & 0x80) p += 3 * (1 << ((b[p] & 7) + 1)); p += 2; while (p < b.length && b[p]) p += b[p] + 1; p++; }
          else if (c === 0x21) { p += 2; while (p < b.length && b[p]) p += b[p] + 1; p++; }
          else break;
          if (n > 9999) break;
        }
        return Math.max(1, n);
      }
      if (/png/.test(mime)) {
        for (let p = 8; p + 12 <= b.length;) {
          const len = (b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]) >>> 0, t = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
          if (t === 'acTL') return Math.max(1, (b[p + 8] << 24 | b[p + 9] << 16 | b[p + 10] << 8 | b[p + 11]) >>> 0);
          if (t === 'IDAT' || t === 'IEND') break;
          p += 12 + len;
        }
      }
      if (/webp/.test(mime) && b.length > 30 && String.fromCharCode(b[12], b[13], b[14], b[15]) === 'VP8X' && (b[20] & 2)) return 2; // 動く WebP（コマ数は数えない）
    } catch (e) { }
    return 1;
  }
  function errMsg(e) {
    const n = e && e.name, m = (e && e.message) || String(e);
    if (n === 'InvalidPDFException' || /Invalid PDF/i.test(m)) return 'PDFファイルが壊れているか、PDF形式ではありません。';
    if (n === 'PasswordException') return 'パスワードが入力されませんでした。';
    if (/ZIPの構造|ZIP形式/.test(m)) return 'Office文書が壊れている可能性があります。Word・Excel などで開いて保存し直すと、読めることがあります。';
    return m;
  }
  function disposeSide(s) { if (s && s.pdf) { try { s.pdf.destroy(); } catch (e) { } } }
  /* 読み込みの世代（左・右）。重いファイルを読んでいる間に、別のファイルを落とす・閉じる・入れ替えると、
     後から読み終えた古いファイルが画面を上書きしていた（Gemini のコードレビュー No.6）。
     読み終えたときに世代が変わっていたら、その結果は捨てる */
  const loadGen = [0, 0];
  const bumpGen = (...sides) => sides.forEach(i => loadGen[i]++);
  // 変更履歴の残る Word 文書を読み込んだときの通知。左右をまとめて読み込んだときは、1つの通知にまとめる（あとの通知で前の通知が消えないように）
  function noticeTracked(sides) {
    const t = sides.filter(i => S[i] && S[i].tracked).map(i => `${i ? '右' : '左'}の「${S[i].name}」（挿入 ${S[i].tracked.ins}・削除 ${S[i].tracked.del}）`);
    if (t.length) notice(`${t.join('と')}には変更履歴が残っています。変更をすべて承諾した状態の文字で比較します（削除された文字は比較に出ません）`, false, 8000);
  }

  function loadFile(...a) { return Pending.run(loadFile_, this, a); } // 処理中の数を数える（自動テスト用）
  async function loadFile_(side, file) {
    if (!await confirmForget([side], '別のファイルを読み込む', false)) return;
    dropNotices(side);  // その側の前のファイルについての案内だけを捨てる（反対側の案内は残す）
    const g = ++loadGen[side];
    try {
      const done = await withBusy(`${file.name} を読み込み中…`, async () => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const s = { name: file.name, size: file.size, mtime: file.lastModified, bytes, key: `${file.name}|${file.size}|${file.lastModified}`, file };
        await prepare(s, side);
        if (g !== loadGen[side]) { disposeSide(s); return false; }
        disposeSide(S[side]);
        S[side] = s;
        return true;
      });
      if (!done) return;
      changed([side]);
      noticeTracked([side]);
    } catch (e) {
      console.error(e);
      notice(`「${file.name}」を読み込めませんでした。${errMsg(e)}${S[side] ? '（前のファイルはそのまま残っています。画面の結果は前のファイルのものです）' : ''}`, true, 12000, side);
    }
    flushNotices();
  }
  // rel：フォルダ比較の一覧から開いたときの、フォルダからの相対パス（ファイル欄の説明と、パッチの見出しに使う）
  function loadPair(...a) { return Pending.run(loadPair_, this, a); } // 処理中の数を数える（自動テスト用）
  async function loadPair_(files, rel) {
    if (!await confirmForget([0, 1], '別のファイルを読み込む', false)) return false;
    dropNotices();  // 左右とも読み込み直すので、前の案内はすべて捨てる
    const g = [0, 1].map(i => ++loadGen[i]);
    let failed = false; // 読み込めなかったものがあれば、その通知を残す（変更履歴の通知で上書きしない）
    for (let i = 0; i < 2; i++) {
      if (!files[i]) continue;
      try {
        await withBusy(`${files[i].name} を読み込み中…`, async () => {
          const f = files[i], bytes = new Uint8Array(await f.arrayBuffer());
          const s = { name: f.name, size: f.size, mtime: f.lastModified, bytes, key: `${f.name}|${f.size}|${f.lastModified}`, file: f };
          if (rel && rel !== f.name) s.rel = rel;
          await prepare(s, i);
          if (g[i] !== loadGen[i]) { disposeSide(s); return; }
          disposeSide(S[i]); S[i] = s;
        });
      } catch (e) { failed = true; notice(`「${files[i].name}」を読み込めませんでした。${errMsg(e)}`, true, 12000, i); }
    }
    if (g.some((x, i) => x !== loadGen[i])) { flushNotices(); return false; } // 読んでいる間に、別の操作で左右が替わった
    for (let i = 0; i < 2; i++) if (!files[i]) { disposeSide(S[i]); S[i] = null; }
    // 先に各画面へ「文書が変わった」ことを知らせてから表示を切り替える（逆だと、古い比較結果を新しい文書で描こうとして失敗する）
    const fromFolder = app.mode === 'folder';
    if (fromFolder) app.tab = 'text';
    changed([0, 1]);
    if (fromFolder) { setMode('file'); $('#btnBackFolder').hidden = false; }
    if (!failed) noticeTracked([0, 1].filter(i => files[i]));
    flushNotices();
    requestAnimationFrame(fitHdrNames); // ヘッダのボタンが増減すると名前の欄の幅が変わる
    return true;
  }

  function changed(sides) {
    sides.forEach(updateSlot);
    TV.invalidate();
    PageMatch.invalidate();
    sides.forEach(s => PV.invalidate(s));
    OV.invalidate();
    autoTab();
  }
  /* ---------- ヘッダー・フッター（ページの端にあって毎ページ繰り返される行） ----------
     5回目までの利用者レビューで、のべ6人（電力・損保・監査・製薬・自治体・大学）から
     「版名とページ番号ばかりが差分に出る」（86箇所中40箇所）と要望された。実測でも、
     19ページの要領で差のある行の 35%、31ページの治験実施計画書で 29% がこれに当たる。

     見つけ方は形式ごとに違う：
     - Word：取り出しの時点で「===== ヘッダー =====」「===== フッター =====」の節に分かれているので、その節の行
     - PDF：行ごとの位置（s.geo）を使う。
         'mm'  ：上端・下端から指定した mm に入る行
         'auto'：ページの端（上下 15% か、端の3行）にあり、**数字を伏せた形が7割以上のページに出る**行。
                 ページ番号・版名・部署名のように毎ページ繰り返されるものだけを拾い、
                 たまたま端に来た本文は残す
     - Excel・CSV・テキスト：ヘッダー・フッターという概念がないので対象外
     結果は Uint8Array（1＝外す）。設定の組み合わせごとに覚える */
  const HF_SEC_RE = /^===== (ヘッダー|フッター) =====$/;
  const SEC_RE = /^===== .+ =====$/;
  const hfKey = () => `${Settings.get('hfSkip')}|${Settings.get('hfTop')}|${Settings.get('hfBottom')}|${Settings.get('hfLeft')}|${Settings.get('hfRight')}`;
  let cur_hf_override = null;   // 「もし自動で外したら」を数えるときだけ 'auto' にする
  function hfCompute(s) {
    const mode = cur_hf_override || Settings.get('hfSkip');
    const out = new Uint8Array(s.lines.length);
    if (mode === 'off' || !s.lines.length) return out;
    // Word：ヘッダー・フッターの節（次の「===== … =====」まで）
    if (s.kind === 'docx') {
      let on = false;
      for (let i = 0; i < s.lines.length; i++) {
        const l = s.lines[i];
        if (SEC_RE.test(l)) { on = HF_SEC_RE.test(l); out[i] = on ? 1 : 0; continue; }
        if (on) out[i] = 1;
      }
      return out;
    }
    if (!s.geo) return out;   // PDF で位置が取れていない（抽出の行数と合わない）ときは何もしない
    const g = s.geo;
    if (mode === 'mm') {
      const mm = 72 / 25.4, top = Math.max(0, +Settings.get('hfTop') || 0) * mm, bot = Math.max(0, +Settings.get('hfBottom') || 0) * mm;
      // 左端・右端：回したページ（横向きの図面など）では、ヘッダー・フッターが左右の端に縦に来る（利用者の指示 2026-12-19）
      const lft = Math.max(0, +Settings.get('hfLeft') || 0) * mm, rgt = Math.max(0, +Settings.get('hfRight') || 0) * mm;
      for (let i = 0; i < g.length; i++) {
        const q = g[i]; if (!q || q.y == null) continue;
        if (q.y >= q.ph - top || q.y <= bot) out[i] = 1;   // y は紙の下端からの高さ
        // 左右は、行がまるごと帯に入っているときだけ外す（本文の行頭がかかっただけの行は残す）
        else if (q.x0 != null && q.pw && ((lft > 0 && q.x1 <= lft) || (rgt > 0 && q.x0 >= q.pw - rgt))) out[i] = 1;
      }
      return out;
    }
    /* 'auto'：ページごとに「本文から離れている端の行」を集め、数字を伏せた形が繰り返されるものを外す。
       上下○% の帯で切ると、ページの上の方に来た本文まで拾ってしまう（条番号だけが違う行は、
       数字を伏せると毎ページ同じ形になるため、繰り返しの判定も通ってしまう）。
       ヘッダー・フッターは本文との間に空きがあるので、**行間の空き**で見分ける：
       上から順に、次の行との間隔が「ふつうの行間の1.6倍」より広ければヘッダー、下からも同じにフッター（各3行まで） */
    const pages = new Map();
    for (let i = 0; i < g.length; i++) { const q = g[i]; if (!q) continue; if (!pages.has(q.p)) pages.set(q.p, []); pages.get(q.p).push(i); }
    if (pages.size < 3) return out;                        // 2ページ以下では「繰り返し」を判断できない
    const skel = x => x.replace(/[0-9０-９]+/g, '#').replace(/\s+/g, ' ').trim();
    const edge = [];                                        // 端の行の添字（ページごと）
    for (const [, idx0] of pages) {
      const idx = idx0.slice().sort((a, b) => g[b].y - g[a].y);   // 紙の上から下へ
      if (idx.length < 3) { edge.push(idx0.slice()); continue; }
      const gaps = [];
      for (let k = 1; k < idx.length; k++) gaps.push(g[idx[k - 1]].y - g[idx[k]].y);
      const srt = gaps.slice().sort((a, b) => a - b), med = srt[srt.length >> 1] || 10;
      const lh = g[idx[0]].h || 10, need = Math.max(med * 1.6, lh * 1.2);
      /* 上から順に行をためていき、「次の行との間が広い」ところで区切る。その手前までがヘッダー。
         3行見ても広い空きが出てこなければ、そのページにヘッダーはない（ためた分は捨てる）。
         ――以前は「空きが狭ければ即やめる」と書いていたため、題名と文書番号のように
            2行続くヘッダー（この機能がまさに頼まれた形）では1行も見つからなかった */
      const e = new Set(), lim = Math.min(3, idx.length - 1);
      const run = pick => {
        const cand = [];
        for (let k = 0; k < lim; k++) {
          const [i, gap] = pick(k);
          cand.push(i);
          if (gap > need) { for (const x of cand) e.add(x); return; }   // ここで本文と離れている
        }
      };
      run(k => [idx[k], gaps[k]]);                                      // ヘッダー（上から）
      run(k => { const j = idx.length - 1 - k; return [idx[j], gaps[j - 1]]; });   // フッター（下から）
      edge.push([...e].sort((a, b) => a - b));
    }
    const seenOn = new Map();                               // 形 → その形が出たページの数
    edge.forEach((idx, pi) => {
      for (const k of new Set(idx.map(i => skel(s.lines[i])))) {
        if (!k) continue; const v = seenOn.get(k) || new Set(); v.add(pi); seenOn.set(k, v);
      }
    });
    const need = Math.ceil(pages.size * 0.7), keep = new Set();
    for (const [k, v] of seenOn) if (v.size >= need) keep.add(k);
    if (!keep.size) return out;
    for (const idx of edge) for (const i of idx) if (keep.has(skel(s.lines[i]))) out[i] = 1;
    return out;
  }
  /* 設定が「比較する」のときでも、自動で見つけたらどれだけあるかを数えておく（案内のため）。
     6人の利用者から要望された機能なので、既定（比較する）のままでも気づけるようにする */
  function hfWould(side) {
    const s = S[side]; if (!s || !s.lines.length) return null;
    if (s.kind !== 'docx' && !s.geo) return null;
    if (s._hfW && s._hfW.n === s.lines.length) return s._hfW.v;
    let v = null;
    try { cur_hf_override = 'auto'; v = hfCompute(s); } finally { cur_hf_override = null; }
    s._hfW = { n: s.lines.length, v };
    return v;
  }
  /* その側の「比較から外す行」。Settings が変わったら作り直す */
  function hfLines(side) {
    const s = S[side]; if (!s) return null;
    if (Settings.get('hfSkip') === 'off') return null;
    const k = hfKey();
    if (s._hf && s._hf.k === k && s._hf.n === s.lines.length) return s._hf.v;
    const v = hfCompute(s);
    s._hf = { k, n: s.lines.length, v };
    return v;
  }
  /* 'auto' で見つけたヘッダー・フッターが占める上下の幅（pt）。重ね合わせの検査範囲に使う。
     返り値：{ top, bottom }（紙の上端・下端からの pt）。見つからなければ 0 */
  function hfBand(side) {
    const s = S[side], mode = Settings.get('hfSkip');
    if (!s || mode === 'off') return { top: 0, bottom: 0, left: 0, right: 0 };
    const mm = 72 / 25.4;
    if (mode === 'mm') return { top: Math.max(0, +Settings.get('hfTop') || 0) * mm, bottom: Math.max(0, +Settings.get('hfBottom') || 0) * mm,
      left: Math.max(0, +Settings.get('hfLeft') || 0) * mm, right: Math.max(0, +Settings.get('hfRight') || 0) * mm };
    const v = hfLines(side), g = s.geo;
    if (!v || !g) return { top: 0, bottom: 0, left: 0, right: 0 };
    let top = 0, bottom = 0;
    for (let i = 0; i < g.length; i++) {
      if (!v[i]) continue;
      const q = g[i]; if (!q || q.y == null) continue;
      const ph = q.ph || 842, h = q.h || 10;
      if (q.y > ph / 2) top = Math.max(top, ph - (q.y - h * 0.4));
      else bottom = Math.max(bottom, q.y + h * 1.4);
    }
    return { top, bottom, left: 0, right: 0 };
  }
  /* ---------- 重ね合わせの変更箇所の「手がかり」 ----------
     枠の位置（紙の pt。y は下端から）に重なる行の文字を返す。
     4回目・5回目の利用者レビューで、のべ8人（人事・自動車部品・設備保全・薬事・食品・
     ゼネコン・アパレル・税理士）から「ページ3の2箇所」だけでは報告に使えないので
     「どの行のどの欄か」「近くの文字」を添えてほしいと要望された。
     文字のある PDF だけで使える（画像・スキャンには文字がないので null を返す） */
  /* ページごとの行の索引。枠1つごとに全ページ分（10万行規模）を走査すると、
     100ページの重ね合わせレポートで止まったように見える */
  function geoByPage(s) {
    if (s._geoPg && s._geoPg.n === s.geo.length) return s._geoPg.m;
    const m = new Map();
    for (let i = 0; i < s.geo.length; i++) {
      const q = s.geo[i]; if (!q || q.y == null || q.x0 == null) continue;
      let v = m.get(q.p); if (!v) m.set(q.p, v = []); v.push(i);
    }
    s._geoPg = { n: s.geo.length, m };
    return m;
  }
  function pdfLineAt(side, page, box) {
    const s = S[side];
    if (!s || !s.geo || s.kind !== 'pdf' || s.noTextLayer) return null;
    let best = null, bestOv = -1;
    for (const i of geoByPage(s).get(page) || []) {
      const q = s.geo[i];
      const h = q.h || 10;
      // 行の高さの範囲（ベースラインの上に文字の高さ、下に少し）が、枠の縦の範囲にかかるか
      if (q.y + h < box.y0 || q.y - h * 0.3 > box.y1) continue;
      const ov = Math.min(q.x1, box.x1) - Math.max(q.x0, box.x0);   // 横の重なり（負なら離れている）
      if (ov > bestOv) { bestOv = ov; best = i; }
    }
    return best == null ? null : { i: best, text: s.lines[best] };
  }
  const visualOnly = s => !!(s && (s.kind === 'image' || s.noTextLayer));
  /* 「紙を取り込んだもの」か（重ね合わせで、ずれの許容と2段階のしきい値を使うかどうかの判断に使う）。
     画面の取り込み・版下・ベクターの図面は、画素がぴったり合うので許容を入れてはいけない（要件 FR-OV-06） */
  const paperScan = s => !!(s && s.paperScan);
  /* 文字情報のない画像・スキャンPDFが含まれていたら、重ね合わせ比較へ自動で切り替える */
  function autoTab() {
    if (!S[0] || !S[1] || app.tab !== 'text') return;
    if (!(visualOnly(S[0]) || visualOnly(S[1]))) return;
    if (!S.every(s => s.kind === 'pdf' || s.kind === 'image')) return;
    setTab('overlay');
    notice(`${S.some(s => s && s.kind === 'pdf' && visualOnly(s)) ? '文字情報のない画像（スキャン）' : '画像ファイル'}が含まれるため、「重ね合わせ比較」に切り替えました`, false, 4500);
  }


  /* ---------- ヘッダのファイル名：左右の違う部分が見えるように縮める ---------- */
  // 1) 左右の名前の共通の先頭が長ければ「…」にして、違う部分から出す（例：…v3.pptx ／ …v4_提出版.pptx）
  // 2) それでも入らなければ、真ん中を「…」にする（先頭と、拡張子の前の版番号などの末尾を残す）
  const cps = t => Array.from(t);
  function hdrLabel(name, other) {
    if (!other || name === other) return null;
    const a = cps(name), b = cps(other); let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    if (p < 6) return null;
    while (p > 0 && /[0-9A-Za-z]/.test(a[p - 1])) p--; // v3 と v4 なら「v」から、12 と 13 なら数字の頭から出す
    return a.slice(p).join('');
  }
  let measureCtx = null;
  function textWidth(t, el) { measureCtx = measureCtx || document.createElement('canvas').getContext('2d'); measureCtx.font = getComputedStyle(el).font; return measureCtx.measureText(t).width; }
  // 先頭 head 文字 ＋「…」＋末尾 tail 文字で、幅 w に入る最長のもの
  function squeeze(a, w, el, pre, tailMin) {
    let lo = 1, hi = a.length - 1, best = null;
    while (lo <= hi) {
      const n = (lo + hi) >> 1, tail = Math.max(tailMin, Math.ceil(n * 0.4)), head = n - tail;
      if (head < 0) { hi = n - 1; continue; }
      const c = pre + a.slice(0, head).join('') + '…' + a.slice(a.length - tail).join('');
      if (textWidth(c, el) <= w) { best = c; lo = n + 1; } else hi = n - 1;
    }
    return best || pre + '…' + a.slice(-tailMin).join('');
  }
  function fitName(name, other, el, w) {
    if (textWidth(name, el) <= w) return name;
    const diff = hdrLabel(name, other);
    const ext = (/\.[^.]{1,6}$/.exec(name) || [''])[0], extN = cps(ext).length;
    if (diff != null) {
      // 共通の先頭は「…」にして、違う部分から出す。入らなければ、違う部分の頭と拡張子を残す
      if (textWidth('…' + diff, el) <= w) return '…' + diff;
      const d = cps(diff), body = d.length - extN;
      // 違う部分の頭を2文字以上出せるなら拡張子も残す。出せないほど狭ければ拡張子は省き、違う部分の頭を出す
      for (let k = body; k >= 2; k--) { const c = '…' + d.slice(0, k).join('') + '…' + ext; if (textWidth(c, el) <= w) return c; }
      for (let k = body; k >= 1; k--) { const c = '…' + d.slice(0, k).join('') + '…'; if (textWidth(c, el) <= w) return c; }
      return '…' + d[0];
    }
    return squeeze(cps(name), w, el, '', Math.max(extN + 3, 4));
  }
  function fitHdrNames() {
    // 1) 左右とも全体を入れて、それぞれに割り当てられた幅を測る 2) その幅に収めた名前を入れる（片側ずつだと、もう片側の幅が変わるため）
    const items = [0, 1].map(side => {
      const hf = $(`#hdrFiles .hf[data-side="${side}"]`), nm = $('.nm', hf), s = S[side];
      if (s) nm.innerHTML = esc(s.name); else nm.textContent = 'ファイルを選択';
      return { side, nm, s };
    });
    for (const it of items) { if (it.s) { it.over = it.nm.scrollWidth > it.nm.clientWidth + 1; it.w = it.nm.clientWidth; } }
    for (const it of items) if (it.s && it.over) it.nm.innerHTML = esc(fitName(it.s.name, S[1 - it.side] && S[1 - it.side].name, it.nm, it.w - 2));
  }
  /* ファイル欄の名前も、入らないときは「違う部分」から出す。
     末尾を「…」で切るだけだと、長い名前で左右の区別がつかなかった
     （720×450 で左右とも同じ表示に。4回目のレビューで R18 が報告） */
  function fitSlotNames() {
    const items = [0, 1].map(side => {
      const fn = $('.fname', slots[side]), s = S[side];
      if (s) fn.innerHTML = esc(s.name);
      return { side, fn, s };
    });
    for (const it of items) if (it.s) { it.over = it.fn.scrollWidth > it.fn.clientWidth + 1; it.w = it.fn.clientWidth; }
    for (const it of items) if (it.s && it.over) it.fn.innerHTML = esc(fitName(it.s.name, S[1 - it.side] && S[1 - it.side].name, it.fn, it.w - 2));
  }
  let hdrT = 0;
  window.addEventListener('resize', () => { clearTimeout(hdrT); hdrT = setTimeout(() => { fitHdrNames(); fitSlotNames(); }, 120); });

  /* ---------- file slot UI ---------- */
  const KIND = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', image: '画像', binary: 'バイナリ', text: 'テキスト' };
  function updateSlot(side) {
    const el = slots[side], s = S[side];
    // ヘッダのファイル名（1行表示）
    const hf = $(`#hdrFiles .hf[data-side="${side}"]`);
    hf.classList.toggle('empty', !s);
    hf.title = s ? `${side ? '右' : '左'}：${s.rel || s.name}（クリックでファイル欄を開く／たたむ）` : `${side ? '右' : '左'}のファイルを選択`;
    autoSlots(); fitHdrNames();
    requestAnimationFrame(fitSlotNames);
    el.classList.toggle('loaded', !!s);
    $('.fname', el).innerHTML = s ? esc(s.name) : PICK_HINT;
    $('.fname', el).title = s ? s.rel || s.name : '';
    const info = $('.slot-info', el);
    if (!s) { info.innerHTML = '<span class="meta"></span>'; return; }
    let meta = `${KIND[s.kind] || s.kind}`;
    // フォルダの中の場所は文字で前に付ける（以前は HTML の <span> を入れたまま esc していて、タグが文字のまま見えていた。Gemini のコードレビュー No.14）
    if (s.rel && s.rel.includes('/')) meta = s.rel.slice(0, s.rel.lastIndexOf('/') + 1) + '・' + meta;
    if (s.size) meta += `・${fmtSize(s.size)}`;
    if (s.mtime && s.bytes) meta += `・${fmtDate(s.mtime)}`;
    if (s.kind === 'pdf') meta += `・${s.pageCount}ページ`;
    let html = '';
    if (s.asciiOnly) meta += '・英数字のみ';
    if (s.tracked) meta += '・変更履歴あり';
    if (!s.lines.length || (s.lines.length === 1 && s.finalNL === false)) meta += '・改行なし';
    if (s.kind === 'text' || s.kind === 'binary') {
      html += `<select data-act="enc" title="文字コード（変更すると、この文字コードとして読み直します）">${Enc.LIST.map(e => `<option value="${e}"${e === s.enc ? ' selected' : ''}>${Enc.NAMES[e]}</option>`).join('')}</select>`;
    }
    html += `<span class="meta" title="${esc((s.rel ? 'フォルダの中の場所：' + s.rel + '\n' : '') + meta)}">${esc(meta)}</span><span class="grow"></span>`;
    html += `<button data-act="close" title="閉じる"><i data-i="x"></i></button>`;
    info.innerHTML = html;
  }
  // 最初の画面の「ファイルを選ぶ」（指の画面）：左の欄の選ぶ画面を開く。2つまとめて選べば左右に入る
  $('#hintPick').onclick = () => $('input[type=file]', slots[0]).click();
  slots.forEach((el, side) => {
    const inp = $('input[type=file]', el);
    el.addEventListener('click', e => {
      if (e.target.closest('button,select,input')) return;
      inp.click();
    });
    el.addEventListener('keydown', e => {
      if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault(); inp.click();
    });
    $('.fname', el).textContent = PICK_HINT;
    // 2つまとめて選んだら左右に入れる（スマートフォンでは、ドロップの代わりにこれで左右を一度に読み込む）
    inp.onchange = () => {
      const fs = Array.from(inp.files); inp.value = '';
      if (fs.length >= 2) {
        if (fs.length > 2) toast(`比べられるのは2つまでです。先頭の2つ（${fs[0].name}・${fs[1].name}）を読み込みました`, false, 7000);
        loadPair([fs[0], fs[1]]);
      } else if (fs[0]) loadFile(side, fs[0]);
    };
    el.addEventListener('change', e => {
      const act = e.target.dataset.act, s = S[side]; if (!s) return;
      if (act === 'enc') {
        const enc = e.target.value;
        if (!s.bytes) { s.enc = enc; return; }
        s.enc = enc; s.kind = enc === 'binary' ? 'binary' : 'text';
        const eol = s.eol; setText(s, Enc.decode(s.bytes, enc)); if (s.bytes.length === 0) s.eol = eol;
        s._pages = null; changed([side]);
        // ここでの切り替えは「この文字コードとして読み直す」こと。合わない文字コードを選ぶと文字化けして
        // 比較の結果が当てにならないので、読めない文字（U+FFFD）があれば知らせる
        const bad = enc === 'binary' ? 0 : s.lines.reduce((n, l) => n + (l.split('\uFFFD').length - 1), 0);
        if (bad) toast(`${Enc.NAMES[enc]} で読み直しましたが、文字化けが ${fmtNum(bad)} か所あり、正しく比較できません。別の文字コードを選び直してください`, true, 9000);
        else if (enc !== 'binary') toast(`${Enc.NAMES[enc]} として読み直しました`);
      }
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const act = b.dataset.act;
      if (act === 'close') closeSide(side);
    });
  });

  /* 注釈・コメントをブラウザに保存しない設定（既定）のとき、閉じたファイルに付けたものは消す（共用の PC に、人の書き込みを残さない）。
     まだファイルに保存していない（レポート・印刷にも出していない）ものがあれば、消す前に確かめる。
     別のファイルに替えただけのときは消さない（同じファイルを開き直すと戻る。フォルダ比較で順に見ていくときのため） */
  /* 保存していない注釈・コメントがある側を手放す前に確かめる。
     forget が true（閉じるとき）は、確認のあとメモリからも消す。
     false（別のファイルを読み込むとき）は、画面から消えるだけで、同じファイルを開き直せば戻るので消さない */
  async function confirmForget(sides, title, forget = true) {
    if (Settings.get('persist') === true) return true;
    const keys = sides.filter(i => S[i]).map(i => S[i].key);
    const n = PV.annCountOf(keys) + Notes.countOf(keys);
    if (n && Unsaved.on) {
      const ok = await modal({ title, html: `書き込み・コメント ${n} 件が、まだファイルに保存されていません。${forget ? 'このまま閉じると消えます。' : '別のファイルを開くと画面から消えます（同じファイルを開き直すと戻ります）。'}<br><span class="muted">残す場合はキャンセルし、「注釈を保存」でファイルに保存してください。</span>`, buttons: [{ label: 'キャンセル', value: false }, { label: '閉じる', primary: true, value: true }] });
      if (!ok) return false;
    }
    if (forget) { PV.forget(keys); Notes.forget(keys); }
    return true;
  }
  async function closeSide(side) {
    const s = S[side]; if (!s) return;
    if (!await confirmForget([side], '閉じる')) return;
    bumpGen(side); dropNotices(side); flushNotices(); disposeSide(s); S[side] = null; changed([side]);
  }

  /* ---------- tabs ---------- */
  /* ---------- ファイル比較／フォルダ比較の切り替え ---------- */
  function setMode(m) {
    if (m === app.mode) return;
    app.mode = m; document.body.dataset.mode = m;
    $$('#modeSw button').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    if (m === 'folder') {
      if (app.tab === 'overlay') OV.deactivate();
      $$('.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-folder')); placeExitFull();
      $('#btnBackFolder').hidden = true;
    } else { setTab(app.tab); requestAnimationFrame(fitHdrNames); }
  }
  $$('#modeSw button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $('#btnBackFolder').onclick = () => { setMode('folder'); FD.focusList(); }; // 一覧に戻ったら、選んでいた行にフォーカスを戻す（続けて矢印キーで選べる）

  /* ---------- ファイル欄の開閉（左右とも読み込んだら自動でたたむ。どちらかが空なら開く） ---------- */
  let bothBefore = false;
  function showSlots(open) {
    document.body.classList.toggle('slots-closed', !open);
    $('#btnSlots').setAttribute('aria-expanded', open);
  }
  /* 狭い画面（スマートフォン）：文書を下へ読み進めると、上のヘッダ・ファイル欄・ツールバーと下の状態表示を隠し、
     上へ戻すと出す（ブラウザのアドレスバーと同じ動き）。文書を広く見せるため。
     帯が消える・出るときは、見ていた所が画面の上で動かないように、スクロールの位置を同じだけずらす */
  const narrowMq = matchMedia('(max-width: 760px), (max-height: 500px) and (pointer: coarse)'); // スマートフォンの横持ちも
  let barsLock = 0, barsEl = null, barsY = 0, barsAcc = 0;
  function setBars(hidden, el) {
    if (document.body.classList.contains('bars-hidden') === hidden) return;
    const top0 = el ? el.getBoundingClientRect().top : 0;
    document.body.classList.toggle('bars-hidden', hidden);
    barsLock = performance.now() + 400;
    if (el) { const d = el.getBoundingClientRect().top - top0; el.scrollTop += d; barsY = el.scrollTop; }
  }
  function showBars() { barsAcc = 0; setBars(false); }
  document.addEventListener('scroll', e => {
    const el = e.target;
    if (!narrowMq.matches || !(el instanceof Element) || !el.closest('main')) return;
    const y = el.scrollTop;
    if (el !== barsEl) { barsEl = el; barsY = y; barsAcc = 0; return; }
    const dy = y - barsY; barsY = y;
    if (performance.now() < barsLock || !dy) return;
    if (y <= 2) { barsAcc = 0; setBars(false, el); return; }
    barsAcc = (barsAcc > 0) === (dy > 0) ? barsAcc + dy : dy;
    if (barsAcc > 48) { barsAcc = 0; setBars(true, el); }
    else if (barsAcc < -48) { barsAcc = 0; setBars(false, el); }
  }, true);
  narrowMq.addEventListener('change', () => { if (!narrowMq.matches) showBars(); });
  function autoSlots() {
    const both = !!(S[0] && S[1]);
    if (both && !bothBefore) showSlots(false);
    if (!both) showSlots(true);
    bothBefore = both;
  }
  $('#btnSlots').onclick = () => showSlots(document.body.classList.contains('slots-closed'));
  $$('#hdrFiles .hf').forEach(b => b.onclick = () => {
    const side = +b.dataset.side;
    if (!S[side]) $('input[type=file]', slots[side]).click();
    else showSlots(document.body.classList.contains('slots-closed'));
  });

  /* ---------- 全画面表示（ヘッダとファイル欄を隠し、ブラウザも全画面にする） ---------- */
  // 「全画面を終える」は、今見ているタブ（フォルダ比較ではフォルダ比較）のツールバーの右端に入れる。
  // 画面の右上に浮かせると、ツールバーの右端のボタン（レポートなど）に重なって押せなくなるため
  function placeExitFull() {
    const btn = $('#btnExitFull');
    if (!document.body.classList.contains('fullview')) return;
    const sec = $('.tab.on'), bar = sec && $('.toolbar', sec);
    if (bar && btn.parentElement !== bar) bar.appendChild(btn);
  }
  function setFull(on) {
    document.body.classList.toggle('fullview', on);
    $('#btnExitFull').hidden = !on;
    placeExitFull();
    try {
      if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => { });
      if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => { });
    } catch (e) { }
    window.dispatchEvent(new Event('resize'));
  }
  $('#btnFull').onclick = () => setFull(true);
  $('#btnExitFull').onclick = () => setFull(false);
  // ブラウザの全画面を Esc で抜けたら、ヘッダも戻す
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fullview')) setFull(false); });

  function setTab(t) {
    if (t === 'folder') return setMode('folder'); // 以前の呼び方との互換
    if (app.mode !== 'file') { app.tab = t; return setMode('file'); }
    if (app.tab === 'overlay' && t !== 'overlay') OV.deactivate();
    app.tab = t;
    $$('#tabs button').forEach(b => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
    $$('.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + t)); placeExitFull();
    showBars();
    if (t === 'text') TV.activate();
    else if (t === 'page') PV.activate();
    else if (t === 'overlay') OV.activate();
  }
  $$('#tabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));
  /* タブは矢印キーで切り替え。
     ここで止めないと、同じ ←→ が下の画面にも届き、重ね合わせのページまで1つ送られてしまう
     （キーボードだけで重ね合わせを開くと、必ず2ページ目から始まっていた。5回目のレビューで R17 が報告） */
  $('#tabs').addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const bs = $$('#tabs button'), i = bs.findIndex(b => b.dataset.tab === app.tab);
    const n = bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length];
    e.preventDefault(); e.stopPropagation(); setTab(n.dataset.tab); n.focus();
  });
  $('#btnSettings').onclick = () => Settings.open();
  // 狭い画面（760px 未満）ではツールバーが横スクロールになる。続きがある側の端に目印（ぼかしと矢印）を出す。
  // スクロールバーは出していないので、目印がないと右に隠れたボタン（レポート・印刷など）に気づけない
  $$('.toolbar').forEach(bar => {
    const sync = () => {
      const max = bar.scrollWidth - bar.clientWidth;
      bar.classList.toggle('more-l', bar.scrollLeft > 2); bar.classList.toggle('more-r', max - bar.scrollLeft > 2);
    };
    bar.addEventListener('scroll', () => { sync(); $$('details.pop[open]', bar).forEach(d => { d.open = false; }); }, { passive: true });
    // 端の目印（‹ ›）の所を押したら、その下に半分隠れているボタンを押すのではなく、ツールバーを送る（キーボードで押したときは e.detail が 0）
    const edgeOf = e => { const r = bar.getBoundingClientRect(); return bar.classList.contains('more-r') && e.clientX > r.right - 30 ? 1 : bar.classList.contains('more-l') && e.clientX < r.left + 30 ? -1 : 0; };
    bar.addEventListener('click', e => {
      const dir = e.detail ? edgeOf(e) : 0; if (!dir) return;
      e.preventDefault(); e.stopPropagation();
      bar.scrollBy({ left: dir * Math.max(120, bar.clientWidth * 0.7), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }, true);
    // 横に送れるときは、縦のホイールでも送る（スクロールバーを出していないため）
    bar.addEventListener('wheel', e => {
      if (bar.scrollWidth - bar.clientWidth <= 2 || e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.target.closest('details.pop[open] .pop-body')) return;
      bar.scrollLeft += e.deltaY; e.preventDefault();
    }, { passive: false });
    new ResizeObserver(sync).observe(bar);
    // キーボードで送ったとき、フォーカスした部品が画面の外にいると見えない（4回目のレビューで R17 が報告）
    bar.addEventListener('focusin', e => { if (e.target.scrollIntoView) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
  });
  // 記号だけのボタン（文字のないボタン）に、読み上げ用の名前を付ける。文字のあるボタンには付けない：
  // 見えている文字がそのまま名前になる。title の長い説明で上書きすると、見えている名前と読み上げの名前が食い違う（WCAG 2.5.3）
  $$('button[title]').forEach(b => { if (!b.hasAttribute('aria-label') && !b.textContent.trim()) b.setAttribute('aria-label', b.title.replace(/\s*\(.*\)$/, '')); });

  $('#btnSwap').onclick = () => {
    // 変更点のコメントは左右の組（左のキー||右のキー）に付く。入れ替えると別の組になり、付けたコメントは表示されなくなるので知らせる
    // （消えてはいない。もう一度入れ替えると戻る）
    const had = S[0] && S[1] ? Object.keys(Notes.all()).length : 0;
    bumpGen(0, 1); S = [S[1], S[0]]; updateSlot(0); updateSlot(1);
    $('#busyLive').textContent = `左右を入れ替えました（左 ${S[0] ? S[0].name : 'なし'} ／ 右 ${S[1] ? S[1].name : 'なし'}）`;
    TV.invalidate(); PageMatch.invalidate(); PV.invalidate(0); PV.invalidate(1); OV.invalidate();
    if (had) toast(`左右を入れ替えました（コメント ${had} 件は、元の左右に戻すと再び表示されます）`, false, 7000);
  };
  $('#btnClear').onclick = async () => {
    if (!await confirmForget([0, 1], 'すべて閉じる')) return;
    bumpGen(0, 1); dropNotices(); toast(''); S.forEach(disposeSide); S = [null, null]; changed([0, 1]);
  };

  /* ---------- global drag & drop ---------- */
  // 画面の左半分・右半分を、それぞれ左・右の読み込み先として示す（2つ以上なら「左右に読み込む」）
  let dragDepth = 0, dropSide = 0;
  const dov = $('#dropOverlay');
  const isFileDrag = e => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
  function hotZone(e) {
    const many = e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length >= 2;
    dov.classList.toggle('both', !!many);
    dropSide = e.clientX < window.innerWidth / 2 ? 0 : 1;
    $$('.dz[data-side]', dov).forEach(z => z.classList.toggle('hot', +z.dataset.side === dropSide));
    $('.dz-both', dov).classList.toggle('hot', !!many);
  }
  window.addEventListener('dragenter', e => { if (isFileDrag(e)) { dragDepth++; dov.classList.add('on'); hotZone(e); } });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dov.classList.remove('on'); } });
  window.addEventListener('dragover', e => { e.preventDefault(); if (isFileDrag(e)) hotZone(e); });
  window.addEventListener('drop', async e => {
    e.preventDefault(); dragDepth = 0; dov.classList.remove('on');
    // 確認のダイアログが開いている間は受け付けない。裏でファイルが差し替わると、
    // 「キャンセル」を押しても戻らず、確認の意味がなくなるため
    if ($('#modal').classList.contains('on')) return toast('画面の確認を閉じてから、ファイルを入れてください');
    const dt = e.dataTransfer; if (!dt) return;
    const side = e.clientX < window.innerWidth / 2 ? 0 : 1;
    const ents = Array.from(dt.items || []).map(it => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
    if (ents.length && ents.every(en => en.isDirectory)) { setMode('folder'); return FD.dropFolders(dt, side); }
    const fs = Array.from(dt.files).filter((f, i) => !ents[i] || ents[i].isFile);
    if (!fs.length) return;
    if (fs.length >= 2) { if (fs.length > 2) toast(`比べられるのは2つまでです。先頭の2つ（${fs[0].name}・${fs[1].name}）を読み込みました`, false, 7000); return loadPair([fs[0], fs[1]]); }
    if (app.mode === 'folder') { setMode('file'); }
    loadFile(side, fs[0]);
  });

  /* ---------- keyboard ---------- */
  document.addEventListener('keydown', e => {
    if ($('#modal').classList.contains('on')) return;
    const inField = e.target.matches('input,select,textarea');
    // 全画面表示は Esc で終える（ブラウザの全画面が使えなかったとき用）
    if (e.target.closest && e.target.closest('#tabs')) return;   // タブの帯の矢印キーは、タブの切り替えだけに使う
    if (e.key === 'Escape' && document.body.classList.contains('fullview')) { e.preventDefault(); setFull(false); return; }
    if (app.mode === 'folder') return;
    if (app.tab === 'text') {
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); TV.next(); }
      else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); TV.prev(); }
      else if (e.key === 'F5') { e.preventDefault(); TV.compare(true); toast('再比較しました'); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#searchBox').focus(); $('#searchBox').select(); }
      else if (e.key === 'F3') { e.preventDefault(); TV.find(); }
      else if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'n' || e.key === 'j')) TV.next();
      else if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'p' || e.key === 'k')) TV.prev();
    } else if (app.tab === 'page') {
      if (!inField && PV.onKey(e)) e.preventDefault();
    } else if (app.tab === 'overlay') {
      if (OV.onKey(e)) e.preventDefault();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); $('input[type=file]', slots[!S[0] ? 0 : !S[1] ? 1 : 0]).click(); }
  });
  // ファイルにもブラウザにも保存していない注釈・コメントがあるときは、ページを離れる前に確かめる
  // ブラウザの印刷（Ctrl+P）は、［ページ・注釈］の「印刷 / PDF」で用意した内容だけを刷る。用意していないときは白紙になるので、
  // どうすれば印刷できるかを紙面に出す
  window.addEventListener('beforeprint', () => {
    const area = $('#printArea'); if (area.children.length) return;
    area.innerHTML = '<div class="print-note"><b>ShibaDiff</b><br>この画面は、ブラウザの印刷（Ctrl+P）ではそのまま印刷できません。<br>・テキスト比較：［レポート］で HTML を出力し、それをブラウザで開いて印刷してください<br>・ページ・注釈：［印刷 / PDF］を押してください（注釈入りで印刷できます）<br>・重ね合わせ・フォルダ比較：［レポート］で HTML を出力してください</div>';
    window.addEventListener('afterprint', () => { const n = $('.print-note', area); if (n) n.remove(); }, { once: true });
  });
  window.addEventListener('beforeunload', e => { if (Unsaved.on && (PV.annCount() || Notes.count())) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- help ----------
     はじめての人が最初の画面だけで使い始められるよう、短く書く（利用者の要望 2026-12-16「ヘルプが長ったらしくて誰も読まない。もっとわかりやすく」）。
     ・最初に「使い方は3ステップ」、次に3つの見方、操作（スマホ用の画面ならスマホの操作、PC ならキー操作）、困ったとき（よくつまずく順）
     ・詳しい説明は見出しごとに折りたたみ、箇条書きにする
     ・文章は外部の AI（Gemini）の添削（2026-12-16）を取り入れた。言葉は「変更」「違い」にそろえる */
  function helpHtml(m) {
    // スマホ用の画面とPCで、操作の場所の言い方だけを変える
    const at = (pc, mob) => (m ? mob : pc);
    const key = k => (m ? '' : k);
    const ops = m ? `
<h4>スマホでの操作</h4>
<ul class="hp-list">
<li><b>下のタブ</b>で「テキスト」「ページ」「重ね合わせ」を切り替えます</li>
<li><b>右下の丸いボタン</b>で、前・次の変更やページ送り（重ね合わせでは見方と「一覧」も）</li>
<li>そのほかの操作は、すべて<b>「メニュー」</b>の中にあります</li>
<li><b>上のファイル名</b>を押すと、選び直す・閉じる・左右の入れ替え</li>
<li>ページは<b>2本指</b>で拡大・縮小できます</li>
</ul>` : `
<h4>よく使うキー</h4>
<table class="hp-keys">
<tr><td><kbd>Alt</kbd>+<kbd>↓</kbd> ／ <kbd>Alt</kbd>+<kbd>↑</kbd></td><td>次 ／ 前の変更へ（<kbd>N</kbd> ／ <kbd>P</kbd> でも移動できます）</td></tr>
<tr><td><kbd>Ctrl</kbd>+<kbd>F</kbd></td><td>文字を検索</td></tr>
<tr><td><kbd>Ctrl</kbd>+<kbd>O</kbd></td><td>ファイルを開く</td></tr>
<tr><td><kbd>PageUp</kbd> ／ <kbd>PageDown</kbd></td><td>前 ／ 次のページ（ページ・重ね合わせ）</td></tr>
<tr><td><kbd>Ctrl</kbd>+ホイール</td><td>拡大・縮小</td></tr>
</table>`;
    const det = (t, html) => `<details class="hp-more"><summary>${t}</summary><div>${html}</div></details>`;
    return `
<h4 style="margin-top:0">使い方は3ステップ</h4>
<ol class="hp-steps">
<li><b>比べたいファイルを2つ入れる</b><br><span class="muted">${m
  ? '上の「左」「右」をタップして選びます（<b>左に古い方・右に新しい方</b>。2つまとめて選ぶと左右に入ります）'
  : '画面にドラッグ＆ドロップします（<b>左半分＝古い方、右半分＝新しい方</b>。2つまとめても可）。上の「左」「右」をクリックして選ぶこともできます'}</span></li>
<li><b>見方を選ぶ</b><br><span class="muted">${at('上のタブから「テキスト」「ページ・注釈」「重ね合わせ」', '下のタブから「テキスト」「ページ」「重ね合わせ」')}を選びます</span></li>
<li><b>変更を順に見る</b><br><span class="muted">${at('「次」ボタン（または <kbd>Alt</kbd>+<kbd>↓</kbd>）', '右下の「次」')}で次の変更へ進みます。<b style="color:#b3261e">赤＝消えた・変更前</b>、<b style="color:#0550ae">青＝増えた・変更後</b>です</span></li>
</ol>
<h4>3つの見方</h4>
<table class="hp-views">
<tr><td>テキスト</td><td>文字の違いを行ごとに比べます。Word・Excel・PDF・テキストなど、どのファイルでも使えます</td></tr>
<tr><td>${at('ページ・注釈', 'ページ')}</td><td>ページの見た目で並べて見ます。ペン・マーカー・付箋で書き込めます</td></tr>
<tr><td>重ね合わせ</td><td>2つのページを重ねて、図や配置の違いを色で見つけます（左右とも PDF か画像のときだけ）</td></tr>
</table>
${ops}
<h4>困ったとき</h4>
<table class="hp-faq">
<tr><td>違いが多すぎる</td><td>${at('ツールバー', 'メニュー')}の<b>「比較条件」</b>で、空白・全角半角・ページ番号（ヘッダー・フッター）などを無視できます</td></tr>
<tr><td>重ね合わせが使えない</td><td>左右とも <b>PDF か画像</b>のときだけ使えます。Word や Excel は、一度 PDF に保存してから読み込んでください</td></tr>
<tr><td>スキャンが少しずれて違いだらけ</td><td>${at('「表示の設定」パネル', 'メニューの「表示の設定」')}で<b>「ずれの許容」</b>を上げるか、<b>「自動位置合わせ」</b>を押してください</td></tr>
<tr><td>読めない形式がある</td><td>DocuWorks（.xdw）・古い Office（.doc / .xls / .ppt）・TIFF はそのまま読めません。PDF や新しい形式（.docx / .xlsx など）にしてから読み込んでください</td></tr>
<tr><td>左右を逆に入れた</td><td>${at('上のファイル名の右の <i data-i="chevron-right"></i>（たたんだファイル欄を開くボタン）でファイル欄を開き、⇄ で入れ替えます', '上のファイル名を押して「左右を入れ替え」を押します')}</td></tr>
<tr><td>動作が重い</td><td>重ね合わせでは${at('「表示の設定」パネル', 'メニューの「表示の設定」')}の<b>「解像度」</b>を「軽量」にしてください</td></tr>
<tr><td>文字化けしている</td><td>${at('ファイル欄', '上のファイル名を押した画面')}の<b>「文字コード」</b>を選び直してください</td></tr>
<tr><td>書き込みを残したい</td><td>ペンや付箋の書き込みは、閉じると消えます。${at('', 'メニューの')}<b>「注釈を保存」</b>でファイルに残すか、<b>「レポート」</b>・<b>「印刷 / PDF」</b>で出力してください</td></tr>
</table>
<p class="muted" style="margin:10px 0 0">ファイルはこのブラウザの中だけで処理し、外部には送りません。読み込んだファイルが書き換わることもありません。</p>
<h4>詳しい説明</h4>
<div class="hp-detail">
${det('ファイルの読み込み・対応形式', `<ul>
<li><b>PC</b>：画面の左半分にドロップすると左、右半分にドロップすると右に入ります（2つまとめてドロップも可）。上のファイル名をクリックして選ぶこともでき、選ぶ画面で2つまとめて選ぶと左右に入ります</li>
<li><b>スマホ・タブレット</b>：上の「左」「右」をタップして選びます（2つまとめて選べます）。ページと重ね合わせは2本指で拡大・縮小できます。フォルダ比較は PC だけで使えます</li>
${m ? '' : '<li><b>画面を広く使う</b>：左右とも読み込むと、ファイル欄は自動でたたまれます（ファイル名の右の <i data-i="chevron-right"></i> で開く）。「全画面」でヘッダも隠せます（<kbd>Esc</kbd> で戻る）</li>'}
<li><b>対応形式</b>：PDF、Word（.docx）、Excel（.xlsx）、PowerPoint（.pptx）、画像（PNG / JPEG / GIF / BMP / WebP）、テキスト・CSV・ソースコードなど（文字コードは自動で判定：Shift_JIS / EUC-JP / JIS / UTF-8 / UTF-16）</li>
<li><b>読めない形式</b>：DocuWorks（.xdw）・古い Office（.doc / .xls / .ppt）・TIFF。PDF や新しい形式にしてから読み込んでください</li>
<li><b>Word</b>：ヘッダー・フッター・脚注・コメントも比べます。変更履歴が残っているときは知らせて、変更をすべて承諾した状態の文字で比べます</li>
<li><b>Excel</b>：数式（コピーした数式を含む）や非表示のシートも比べます。数は表示形式どおり（桁区切り・％・¥・▲など）に出します。比べるときは<b>元の数値と表示の文字の両方</b>を見るので、丸めで隠れた違いも、書式だけの違いも変更として出ます</li>
</ul>`)}
${det('テキスト比較', `<ul>
<li>比較専用のツールです。読み込んだファイルを書き換えることはありません</li>
<li><b>色の見方</b>：赤＝削除・変更前（行頭に −、取り消し線）、青＝追加・変更後（行頭に ＋、下線）、紫の枠＝いま選んでいる変更。縦線の印は、反対側で文字が増減した位置です</li>
${m ? '' : '<li><b>左端の細い帯</b>：文書全体のどこに変更があるかを示す地図です。クリックやドラッグでその位置へ移動できます</li>'}
<li><b>表（Excel・CSV・TSV）</b>：列の数が同じ行では、変更一覧に「3列目「期末現在高」 C4: 599,000 → 1,919,000」のように列名とセル番地を添えます</li>
<li><b>段落の移動</b>：条や段落の場所が移っただけのときは、消えた・増えたとは出さず「⇄ 移動（右 120–135行目へ）」と示します。押すと移動先へ移れます（中身も変わっていれば「中身も変更」）。状態表示には「うち移動 N 組」と出ます</li>
<li><b>数の変化</b>：数字が変わったときは、差と増減率を添えます</li>
<li><b>表示の調整</b>：行の折り返し・空白の記号・違いの単位（文字／単語）・文字の大きさは「設定」で変えられます。文字化けしているときは、文字コードを選び直してください</li>
${m ? '' : '<li><b>キー</b>：<kbd>Alt</kbd>+<kbd>↓</kbd> / <kbd>Alt</kbd>+<kbd>↑</kbd>（<kbd>N</kbd> / <kbd>P</kbd>）で変更の移動、<kbd>Ctrl</kbd>+<kbd>F</kbd> / <kbd>F3</kbd> で検索、<kbd>F5</kbd> で比べ直す、<kbd>Ctrl</kbd>+<kbd>O</kbd> でファイルを開く（ファイル欄を <kbd>Tab</kbd> で選んで <kbd>Enter</kbd> でも）</li>'}
<li><b>パッチ</b>（開発者向け）：git 形式の差分を書き出します。左右が同じ文字コードのテキストどうしなら、git apply / patch -p1 で元のファイルに当てられます</li>
</ul>`)}
${det('比較条件', `<p style="margin:4px 0">どこまでを「違い」とみなすかを決めます。最初の状態から変えている項目があると、ボタンに件数の印が付きます。条件を変えても元のファイルは変わりません。条件は次に開いたときも覚えていて、レポートにも書き出します。</p><ul>
<li><b>空白</b>：「空白も比較」（最初の状態）／「空白の量を無視」（字下げやスペースの数の違いを無視）／「空白を無視」（空白をすべて取り除いて比べる）</li>
<li><b>大文字・小文字を区別しない</b>：英字の大文字と小文字を同じとみなします（型番やコードの突き合わせなど）</li>
<li><b>空行を無視</b>：空の行が増えた・減ったことを違いにしません</li>
<li><b>全角・半角を区別しない</b>：「ABC」と「ＡＢＣ」、「1」と「１」を同じとみなします</li>
<li><b>比較しない列</b>（Excel・CSV・TSV）：「累計残高」のように、1か所の修正で下の行がすべて変わってしまう列を比較から外せます。表示は変わりません。選んだ列は、いま開いている組の間だけ覚えます</li>
<li><b>ヘッダー・フッター</b>（PDF・Word）：毎ページ繰り返される版名やページ番号を比較から外します。外した行は薄く出して <b>H/F</b> の印を付け、件数を状態表示に出します（版名そのものが書き換わったときは違いとして出ます）。「自動で見つけて外す」は、ページの端にあり、数字を除くと7割以上のページに出る行を外します。「端の幅で外す」は、上端・下端・左端・右端から指定した mm の範囲を外します（左右は、回したページで端に縦に来るヘッダー・フッター用）。重ね合わせの「検査範囲」と共通の設定です</li>
<li><b>行のずれを合わせない（同じ行番号どうしを比較）</b>：ふだんは行が増減しても似た行どうしを自動で並べます。オンにすると、左の n 行目と右の n 行目をそのまま比べます。行数が変わらない帳票や固定長のデータ向けです（途中で1行増えると、以降がすべて違いになります）。オンの間は状態表示に注記が出ます</li>
</ul>`)}
${det('変更へのコメント（確認済・要確認・ひとこと）', `<ul>
<li>見つけた変更ごとに、確認の状態（未確認・確認済・要確認）と、ひとこと（理由・指示・確認の結果）を残せます</li>
<li><b>書く場所</b>：テキストは${at('ツールバーの「変更点」', 'メニューの「変更一覧」')}、重ね合わせは${at('「結果」パネルの一覧か画像の枠のクリック', '右下の「一覧」か画像の枠のタップ')}、ページは${at('「変更箇所」', 'メニューの「変更の枠を表示」')}をオンにして枠の番号を${at('クリック', 'タップ')}</li>
<li>一覧ではまとまりの代表の1行を出し、「ほか N 行を出す」で全行を行番号付きで見られます（レポートでも全行を載せるか選べます）</li>
<li>コメントは、各レポート・変更一覧の CSV・「注釈を保存」のファイルに載ります。記入者名は「設定」で入れておけます</li>
</ul>`)}
${det(at('ページ表示・注釈', 'ページ'), `<ul>
<li>左右の文書をページ単位で並べて見ます（スクロール連動）。ペン・蛍光マーカー・四角枠・付箋で書き込めます。描く道具・消去を選んでいる間は、ページの上をなぞっても動かないので、スクロールは「選択」に戻して行います。消去は、押した所の近くの書き込みを消し、なぞると通った書き込みをまとめて消します</li>
<li><b>ページ一覧</b>：ページの縮小画像が並び、変更のあるページに橙色の枠と件数が出ます（押すとそのページへ）</li>
<li><b>変更箇所の枠</b>（PDF・画像どうしのとき）：オンにすると、重ね合わせで見つけた変更に番号付きの枠が出ます（番号を押してコメント）</li>
<li>Word・Excel・PowerPoint・テキストは、取り出した文字を組み直した表示です（元の見た目とは違います）</li>
<li><b>付箋</b>：${at('クリック', 'タップ')}した位置に入力欄が出ます${key('（<kbd>Ctrl</kbd>+<kbd>Enter</kbd> で貼る）')}。1枚貼ると選択の道具に戻ります</li>
${m ? '<li><b>書き込みの道具</b>：メニューで選びます。選んでいる間は右下に道具の名前が出て、押すと「選択」に戻ります（指でなぞると描くため）</li>' : '<li><b>選択の道具</b>：注釈をドラッグで移動、<kbd>Delete</kbd> で削除、付箋はダブルクリックで編集。何もない所をドラッグすると画面を動かせます。<kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> で取り消し・やり直し</li>'}
<li>マーカーは黄、枠は青が最初の色です（道具ごとに色を覚えます）</li>
<li><b>保存について</b>：書き込みとコメントは、最初の設定ではブラウザに保存しません。ファイルやこの画面を閉じると消えます（保存していないものがあれば、消える前に確認が出ます）。残すときは「注釈を保存」でファイルにするか、「設定」で自動保存をオンにしてください。「レポート」（HTML）や「印刷 / PDF」でも出力できます</li>
</ul>`)}
${det('重ね合わせ比較', `<ul>
<li><b>使えるファイル</b>：左右とも PDF か画像のときだけです。Word などは元の見た目と違う表示になるため対象外です。元のアプリで PDF にするか、画像で保存してから読み込んでください</li>
<li><b>色の見方</b>：赤＝左にだけある（変更前）、青＝右にだけある（変更後）、紫＝形は同じで、色・文字の太さ・わずかな位置だけが違う（色の違いは「色の違いも検出」で切り替え。紙のスキャンでは最初はオフ）。変更箇所は橙色の枠と番号で示します。1画素ほどのずれ・太さの違いや、数画素ずれただけの所は、紫で塗るだけで枠を付けず、件数にも数えません</li>
<li><b>変更一覧</b>：文字のある PDF どうしなら、枠に重なる文字を「変更前 → 変更後」で添えます（画像・スキャンでは出ません）。レポートにも載ります</li>
<li><b>見方</b>：違いを色分け・透かし重ね・スワイプ・点滅・並べて表示。1組ずつ見るか、全ページを縦に並べてスクロールで見るかも選べます${m ? '' : '（ツールバーの <i data-i="file"></i> が1組ずつ、<i data-i="gallery-vertical-end"></i> が全ページ）'}</li>
${m ? '' : '<li><b>パネル</b>：左に「結果」（変更一覧・凡例・全ページ一括チェック）、右に「表示の設定」（感度・位置合わせ・ページの対応）。見出しの ⇆ で反対側へ移し、« » でたためます（配置は覚えます）</li>'}
<li><b>スキャン</b>：開いたときに自動で位置と傾きを合わせます（「自動位置合わせ」でやり直し）。細かなずれを違いにしたくないときは「ずれの許容」を上げてください</li>
<li><b>位置合わせ</b>：今のページ（全ページ表示では青い札の付いたページ）の組に効きます。欄の上に「左 n ／ 右 m ページの右を動かします」と出ます。「動かす側」で左・右を選べます</li>
<li><b>検査範囲</b>：ページの端（ページ番号など）を比べないようにできます。「端の幅で外す」を選ぶと、上端・下端・左端・右端の幅を mm で入れられます（回したページで左右の端に来るヘッダー・フッターも外せます）。外した範囲は灰色で示します（「外した範囲を灰色で示す」で切り替え。テキスト比較の「ヘッダー・フッター」と共通）</li>
<li><b>大きな図面</b>：A1・A0 などは「解像度」で軽量／精細を選べます</li>
<li><b>ページの対応</b>：途中でページが増えた・減ったときも、似たページどうしを自動で組にします。スキャンは縮小画像の見た目で比べます。ページ数が多く1分を超えそうなときは、同じページ番号どうしを組にして「見た目で対応を調べ直す」を出します（押すと最後まで調べます）</li>
<li><b>前・次の変更</b>：そのページの最後の変更まで来たら、変更のある次のページへ移ります（変更のないページは飛ばし、追加・削除されたページには止まります）。最後のページの最後の変更で止まります</li>
<li><b>ページを手で合わせる</b>：自動の組がずれているときは、${m ? 'メニューの「ページを手で合わせる」' : '上の「ページを合わせる」'}で左右のページの一覧を出し、ページを反対側の同じ内容のページの行へドラッグします${m ? '（少し長押ししてから動かします）' : ''}。左右を順に押しても合わせられます。挿入されたページの直後を1回合わせれば、後ろのページもまとめて合います。合わせた組は一覧の × で外せます</li>
<li><b>全ページの差分を調べる</b>：変更・追加・削除のあるページを一覧にします。「レポート」で画像付きの HTML に出力できます。開いたときに自動で調べ始め、1分を超えそうなときは続けるかを尋ねます（「開いたら自動で調べる」で切り替え）</li>
${m ? '' : '<li><b>キー・マウス</b>：ホイール＝縦、<kbd>Shift</kbd>+ホイール＝横、<kbd>Ctrl</kbd>+ホイール＝拡大・縮小。「移動」（<kbd>H</kbd>）ではドラッグで動かします。<kbd>PageUp</kbd> / <kbd>PageDown</kbd>（<kbd>←</kbd> <kbd>→</kbd>）でページ送り、<kbd>N</kbd> で次の変更、点滅の手動の切り替えは画像のクリックか <kbd>Space</kbd></li>'}
</ul>`)}
${m ? '' : det('フォルダ比較', `<ul>
<li>ヘッダ左の「フォルダ比較」に切り替えて使います。2つのフォルダを選ぶと、同じ名前のファイルどうしを比べて「同一・相違・左のみ・右のみ」を一覧にします</li>
<li>行をダブルクリック（または <kbd>↑</kbd> <kbd>↓</kbd> で選んで <kbd>Enter</kbd>）で中身の比較へ移り、「← フォルダ一覧」で戻れます。一覧は CSV・HTML レポートに出力できます</li>
</ul>`)}
${det('プライバシー', '<ul><li>すべての処理はこのブラウザの中だけで行い、ファイルを外部へ送ることはありません（インターネットにつながっていなくても動きます）</li></ul>')}
</div>`;
  }
  $('#btnHelp').onclick = () => modal({ title: 'ヘルプ', wide: true, html: helpHtml(typeof Mobile !== 'undefined' && Mobile.on()) });

  Object.assign(app, { resetDrag: () => { dragDepth = 0; }, setMode, showSlots, setFull, loadFile, loadPair, setTab, updateSlot, visualOnly, paperScan, fitName, hfLines, hfBand, hfWould, pdfLineAt });
  return app;
})();

/* init */
(function init() {
  App.updateSlot(0); App.updateSlot(1);
  TV.activate();
  // warm up pdf.js lazily
  setTimeout(() => PDF.lib().catch(() => { }), 500);
})();
