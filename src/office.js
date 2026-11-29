/* Office (docx/xlsx/pptx) テキスト抽出。ZIPは自前で読み、展開はブラウザ標準の DecompressionStream を使用 */
const Zip = (() => {
  // 展開後の大きさの上限（ZIP爆弾対策）。ヘッダの値は偽装できるので、実際に展開したバイト数で判定する
  const LIMIT = { entry: 100 * 1024 * 1024, total: 300 * 1024 * 1024, ratio: 200, ratioFrom: 16 * 1024 * 1024 };
  const TOO_BIG = () => new Error('展開後のサイズが大きすぎるため読み込みを中止しました（ZIPの内容が異常に大きいか、細工されたファイルの可能性があります）');
  async function inflateRaw(data, budget) {
    if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザはZIP展開に対応していません');
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = []; let n = 0;
    for (; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > LIMIT.entry || n > budget.left || (n > LIMIT.ratioFrom && n > data.length * LIMIT.ratio)) {
        try { await reader.cancel(); } catch (e) { }
        throw TOO_BIG();
      }
      chunks.push(value);
    }
    budget.left -= n;
    const out = new Uint8Array(n); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
  function open(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP形式ではありません');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    const td = new TextDecoder('utf-8');
    const BROKEN = () => new Error('ZIPの構造が壊れています');
    for (let n = 0; n < count; n++) {
      // 中央ディレクトリ（項目の一覧）が途中で切れている・別のデータになっているときは、読めた分だけで進めずに、壊れているとする
      if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) throw BROKEN();
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), cmtLen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      if (p + 46 + nameLen > bytes.length) throw BROKEN();
      const name = td.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      entries.set(name, { method, csize, usize, lho });
      p += 46 + nameLen + extraLen + cmtLen;
    }
    const budget = { left: LIMIT.total };
    return {
      names: () => Array.from(entries.keys()),
      has: n => entries.has(n),
      async read(name) {
        const e = entries.get(name); if (!e) return null;
        if (e.usize > LIMIT.entry || e.usize > budget.left) throw TOO_BIG();
        const l = e.lho;
        if (l + 30 > bytes.length || dv.getUint32(l, true) !== 0x04034b50) throw BROKEN();
        // 項目の一覧（中央ディレクトリ）と、項目の先頭（ローカルヘッダー）で、圧縮方式が食い違っていないこと
        if (dv.getUint16(l + 8, true) !== e.method) throw BROKEN();
        const nl = dv.getUint16(l + 26, true), xl = dv.getUint16(l + 28, true);
        const start = l + 30 + nl + xl;
        // データがファイルの終わりを越えていないこと（越えていると、subarray は黙って短いデータを返す）
        if (start + e.csize > bytes.length) throw BROKEN();
        const data = bytes.subarray(start, start + e.csize);
        if (e.method === 0) {
          // 無圧縮の項目も、圧縮した項目と同じく「実際のデータの大きさ」で上限を確かめる（一覧の値は偽装できる）。
          // 無圧縮なら、一覧の「圧縮後」と「展開後」の大きさは同じはず
          if (e.csize !== e.usize) throw BROKEN();
          if (data.length > LIMIT.entry || data.length > budget.left) throw TOO_BIG();
          budget.left -= data.length; return data;
        }
        if (e.method === 8) return inflateRaw(data, budget);
        throw new Error('未対応の圧縮形式: ' + e.method);
      },
      async text(name) { const d = await this.read(name); return d ? new TextDecoder('utf-8').decode(d) : null; }
    };
  }
  return { open };
})();

const Office = (() => {
  // XML として読めないとき、DOMParser は例外を出さずに <parsererror> の入った文書を返す。そのまま進むと、
  // 中身が空・途中までの文書を「読めた」ことにしてしまうので、エラーにする（name：ZIP の中のファイル名）
  const parseXml = (s, name = 'XML') => {
    const d = new DOMParser().parseFromString(s == null ? '' : s, 'application/xml');
    if (d.getElementsByTagNameNS('*', 'parsererror').length) throw new Error(`Office文書の中身（${name}）が壊れています`);
    return d;
  };
  // ZIP の中の XML を読む。その項目がなければ null
  const xmlOf = async (zip, name) => { const s = await zip.text(name); return s == null ? null : parseXml(s, name); };
  const kids = (el, ln) => Array.from(el.children).filter(c => c.localName === ln);
  const all = (el, ln) => Array.from(el.getElementsByTagNameNS('*', ln));

  // 関連付け（.rels）を読む。その項目がなければ空
  async function relsMap(zip, name) {
    const m = new Map(), d = await xmlOf(zip, name); if (!d) return m;
    for (const r of all(d, 'Relationship')) m.set(r.getAttribute('Id'), r.getAttribute('Target'));
    return m;
  }
  function resolve(base, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/'); parts.pop();
    for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
    return parts.join('/');
  }

  /* ---- Word ---- */
  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  // 自動で変わるフィールド（ヘッダー・フッターで使う）。保存時の値（1、保存した日の日付など）ではなく、印で出す。
  // 値のまま出すと、本文が同じ2つの版でも、保存した日やファイル名が違うだけで毎回差分になる（作成日 CREATEDATE は変わらないので値のまま）
  const PAGE_FIELD = { PAGE: '‹ページ番号›', NUMPAGES: '‹総ページ数›', SECTIONPAGES: '‹総ページ数›',
    DATE: '‹日付›', TIME: '‹日付›', SAVEDATE: '‹日付›', PRINTDATE: '‹日付›', FILENAME: '‹ファイル名›' };
  const pageField = instr => PAGE_FIELD[((/^\s*([A-Za-z]+)/.exec(instr || '') || [])[1] || '').toUpperCase()] || '';
  // opt.pageFields：ページ番号・日付・ファイル名のフィールドを印に置き換える（ヘッダー・フッター用）
  function wParaText(p, opt = {}) {
    let s = '', fld = null; // fld：読んでいる途中のフィールド { instr, mark, result }
    const walk = el => {
      for (const c of el.children) {
        const ln = c.localName;
        if (opt.pageFields) {
          if (ln === 'fldChar') {
            const t = c.getAttributeNS(W_NS, 'fldCharType') || c.getAttribute('w:fldCharType');
            if (t === 'begin') fld = { instr: '', mark: '', result: false };
            else if (t === 'separate' && fld) { fld.mark = pageField(fld.instr); fld.result = true; s += fld.mark; }
            else if (t === 'end') { if (fld && !fld.result) s += pageField(fld.instr); fld = null; }
            continue;
          }
          if (ln === 'instrText') { if (fld) fld.instr += c.textContent; continue; }
          if (ln === 'fldSimple') {
            const mark = pageField(c.getAttributeNS(W_NS, 'instr') || c.getAttribute('w:instr'));
            if (mark) { s += mark; continue; }
          }
          if (fld && fld.result && fld.mark && ln === 't') continue; // ページ番号の保存時の値は出さない
        }
        if (ln === 't') s += c.textContent;
        else if (ln === 'tab') s += '\t';
        else if (ln === 'br' || ln === 'cr') s += '\n';
        // 変更履歴は「すべて承諾した状態」にする：削除（del）と、移動する前の場所（moveFrom）は読まない
        else if (ln === 'delText' || ln === 'instrText' || ln === 'del' || ln === 'moveFrom' || ln === 'rPr' || ln === 'pPr') continue;
        else if (ln === 'noBreakHyphen') s += '-';
        else walk(c);
      }
    };
    walk(p);
    return s;
  }
  function wListPrefix(p) {
    const ppr = kids(p, 'pPr')[0]; if (!ppr) return '';
    const num = kids(ppr, 'numPr')[0]; if (!num) return '';
    const lvl = kids(num, 'ilvl')[0];
    const n = lvl ? parseInt(lvl.getAttribute('w:val') || lvl.getAttributeNS(lvl.namespaceURI, 'val') || '0', 10) : 0;
    return '  '.repeat(n) + '・';
  }
  function wBlock(el, out, opt) {
    for (const c of el.children) {
      if (c.localName === 'p') {
        /* 段落記号そのものが削除されている（w:pPr/w:rPr/w:del）＝その段落ごと消す変更。
           Word で「すべて承諾」すると段落は消えるので、中身が空になるなら行を出さない。
           これまでは中身だけ消して空行が残り、実体のない差分が出ていた
           （4回目のレビューで R01・R05 が報告。条の移動 w:moveFrom でも同じことが起きる） */
        const ppr = kids(c, 'pPr')[0], prpr = ppr && kids(ppr, 'rPr')[0];
        const markDeleted = !!(prpr && (kids(prpr, 'del')[0] || kids(prpr, 'moveFrom')[0]));
        const txt = wListPrefix(c) + wParaText(c, opt);
        if (markDeleted && !txt.trim()) continue;
        for (const x of txt.split('\n')) out.push(x);
      }
      else if (c.localName === 'tbl') {
        out.push('┌─ 表 ─');
        for (const tr of kids(c, 'tr')) {
          const cells = kids(tr, 'tc').map(tc => { const o = []; wBlock(tc, o, opt); return o.join(' / ').trim(); });
          out.push('│ ' + cells.join(' │ '));
        }
        out.push('└─');
      } else if (c.localName === 'sdt') { const ct = kids(c, 'sdtContent')[0]; if (ct) wBlock(ct, out, opt); }
      else if (c.localName === 'customXml' || c.localName === 'ins' || c.localName === 'moveTo' || c.localName === 'smartTag') wBlock(c, out, opt);
    }
  }
  async function docx(zip, info) {
    const out = [];
    const doc = await xmlOf(zip, 'word/document.xml');
    if (!doc) throw new Error('word/document.xml が見つかりません');
    const body = all(doc, 'body')[0];
    if (body) wBlock(body, out);
    // 変更履歴（挿入・削除・移動）の数。比較は承諾した状態の文字で行うので、残っていることを読み込んだ側で知らせる
    const tracked = { ins: 0, del: 0 };
    const count = d => { tracked.ins += all(d, 'ins').length + all(d, 'moveTo').length; tracked.del += all(d, 'del').length + all(d, 'moveFrom').length; };
    count(doc);
    // ヘッダー・フッター（版数・文書番号・機密区分などが書かれることが多い）。本文の節（sectPr）が参照していて、
    // 実際に使われるものだけを、参照している順に読む（文書に出ない文字を、比較に入れない）：
    //   ・先頭ページ用（type="first"）は、その節に「先頭ページのみ別指定」（w:titlePg）があるときだけ
    //   ・偶数ページ用（type="even"）は、文書の設定に「奇数・偶数ページ別指定」（w:evenAndOddHeaders）があるときだけ
    //   ・どこからも参照されていない header*.xml・footer*.xml（テンプレートの残りなど）は読まない
    // 同じ内容のものは1回だけ出す
    const rels = await relsMap(zip, 'word/_rels/document.xml.rels');
    const wAttr = (e, name) => e.getAttributeNS(W_NS, name) || e.getAttribute('w:' + name);
    const flagOn = e => { const v = wAttr(e, 'val'); return v == null || v === '' || !/^(0|false|off)$/i.test(v); };
    const settings = await xmlOf(zip, 'word/settings.xml');
    const evenOdd = !!settings && all(settings, 'evenAndOddHeaders').some(flagOn);
    for (const [ref, label] of [['headerReference', 'ヘッダー'], ['footerReference', 'フッター']]) {
      const used = [];
      for (const sp of all(doc, 'sectPr')) {
        const titlePg = kids(sp, 'titlePg').some(flagOn);
        for (const e of kids(sp, ref)) {
          const type = wAttr(e, 'type') || 'default';
          if ((type === 'first' && !titlePg) || (type === 'even' && !evenOdd)) continue;
          const t = rels.get(e.getAttributeNS(R_NS, 'id') || e.getAttribute('r:id'));
          if (t) used.push(resolve('word/document.xml', t));
        }
      }
      const lines = [], seen = new Set();
      for (const name of new Set(used)) {
        const d = await xmlOf(zip, name); if (!d) continue;
        const ls = []; count(d);
        wBlock(d.documentElement, ls, { pageFields: true });
        const t = ls.filter(l => l.trim()), key = t.join('\n');
        if (!t.length || seen.has(key)) continue;
        seen.add(key); for (const x of t) lines.push(x);   // 行数が多いシートでも、引数の数の上限に当たらないように
      }
      if (lines.length) { out.push('', `===== ${label} =====`); for (const x of lines) out.push(x); }
    }
    for (const extra of [['word/footnotes.xml', '脚注'], ['word/endnotes.xml', '文末脚注'], ['word/comments.xml', 'コメント']]) {
      const d = await xmlOf(zip, extra[0]); if (!d) continue;
      if (extra[1] !== 'コメント') count(d);
      const lines = []; for (const p of all(d, 'p')) { const t = wParaText(p); if (t.trim()) lines.push(t); }
      if (lines.length) { out.push('', `===== ${extra[1]} =====`, ...lines); }
    }
    if (info && (tracked.ins || tracked.del)) info.tracked = tracked;
    return out.join('\n');
  }

  /* ---- Excel ---- */
  function colIdx(ref) { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n - 1; }
  function colName(i) { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }
  // セル番地（A1・$B$2）→ 0 始まりの行・列
  function cellPos(ref) { const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(ref || ''); return m ? { r: +m[2] - 1, c: colIdx(m[1]) } : null; }
  /* 共有数式：Excel は、下や右へコピーした数式を、先頭のセルにだけ本文を書き、残りのセルは <f t="shared" si="番号"/>（本文なし）で保存する。
     先頭のセルの数式の相対参照を、セルの位置の差（dr 行・dc 列）だけずらして、そのセルの数式を作り直す（Excel の数式バーに出るものと同じ）。
     $ の付いた行・列、文字列（"…"）、シート名（'…'）、構造化参照（[…]）、関数名・名前はそのままにする */
  const MAX_COL = 16384, MAX_ROW = 1048576, REF_END = '(?![A-Za-z0-9_.(!])';
  const RE_CELL = new RegExp('(\\$?)([A-Z]{1,3})(\\$?)([0-9]{1,7})' + REF_END, 'y');
  const RE_COLS = new RegExp('(\\$?)([A-Z]{1,3}):(\\$?)([A-Z]{1,3})' + REF_END, 'y');
  const RE_ROWS = new RegExp('(\\$?)([0-9]{1,7}):(\\$?)([0-9]{1,7})' + REF_END, 'y');
  function shiftFormula(f, dr, dc) {
    if (!dr && !dc) return f;
    const wrap = (v, max) => ((v % max) + max) % max; // 端を越えたら反対側へ回る（Excel と同じ）
    return mapRefs(f, (abs, name) => abs + (abs ? name : colName(wrap(colIdx(name) + dc, MAX_COL))), (abs, n) => abs + (abs ? n : String(wrap(+n - 1 + dr, MAX_ROW) + 1)));
  }
  /* 数式を、そのセルから見た相対位置の形にする（=C5+D5-E5 が 6 行目・F 列にあれば =C[-3]R[0]+C[-2]R[0]-C[-1]R[0]）。比較にだけ使う。
     行を1行足すと、その下の数式は参照の番号が1つずつずれる（=C5+D5-E5 → =C6+D6-E6）が、相対位置の形にすると同じになるので、
     「番号がずれただけ」の数式を違いにしないで済む。範囲を広げ忘れた SUM などは、相対位置が変わるので違いとして残る */
  function relFormula(f, r, c) {
    return mapRefs(f, (abs, name) => abs ? '$' + name : 'C[' + (colIdx(name) - c) + ']', (abs, n) => abs ? '$' + n : 'R[' + (+n - 1 - r) + ']');
  }
  // 数式の中のセル参照（A1・$B$2・A:C・3:5）を、col(絶対の印, 列名)・row(絶対の印, 行番号) の結果で置き換える
  function mapRefs(f, col, row) {
    const okCol = name => colIdx(name) < MAX_COL, okRow = n => +n >= 1 && +n <= MAX_ROW;
    const n = f.length; let out = '', i = 0;
    const quoted = q => { // 引用符で囲まれた部分（中の引用符は2つ重ねて書かれる）
      let j = i + 1;
      while (j < n) { if (f[j] === q) { if (f[j + 1] === q) { j += 2; continue; } break; } j++; }
      out += f.slice(i, j + 1); i = j + 1;
    };
    while (i < n) {
      const ch = f[i];
      if (ch === '"' || ch === "'") { quoted(ch); continue; }
      if (ch === '[') { let d = 0, j = i; do { if (f[j] === '[') d++; else if (f[j] === ']') d--; j++; } while (j < n && d > 0); out += f.slice(i, j); i = j; continue; }
      // 参照は、名前や数の途中（英数字・_・.・$ の直後）からは始まらない
      if (!(i && /[A-Za-z0-9_.$]/.test(f[i - 1]))) {
        let m;
        RE_CELL.lastIndex = RE_COLS.lastIndex = RE_ROWS.lastIndex = i;
        if ((m = RE_CELL.exec(f)) && okCol(m[2]) && okRow(m[4])) { out += col(m[1], m[2]) + row(m[3], m[4]); i += m[0].length; continue; }
        if ((m = RE_COLS.exec(f)) && okCol(m[2]) && okCol(m[4])) { out += col(m[1], m[2]) + ':' + col(m[3], m[4]); i += m[0].length; continue; }
        if ((m = RE_ROWS.exec(f)) && okRow(m[2]) && okRow(m[4])) { out += row(m[1], m[2]) + ':' + row(m[3], m[4]); i += m[0].length; continue; }
      }
      out += ch; i++;
    }
    return out;
  }
  async function xlsx(zip, info) {
    const ss = [], keys = []; let keyed = false; // keys：比較用の行（数式を相対位置の形にしたもの。out と同じ並び）
    const ssd = await xmlOf(zip, 'xl/sharedStrings.xml');
    if (ssd) for (const si of all(ssd, 'si')) ss.push(all(si, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join(''));
    // 日付の表示形式のセルを判定する（日付は内部では通し番号で保存されている）
    const dateStyle = [];
    const sd = await xmlOf(zip, 'xl/styles.xml');
    if (sd) {
      const custom = new Map();
      for (const nf of all(sd, 'numFmt')) custom.set(+nf.getAttribute('numFmtId'), nf.getAttribute('formatCode') || '');
      /* セルの書式の種類を見分ける。''＝日付ではない / 'd'＝日付（時刻を含むことがある）/
         't'＝時:分 / 't:s'＝時:分:秒 / 'd:s'＝日付＋時:分:秒 / 'm:s'＝分:秒 /
         'e:h' 'e:H' 'e:M' 'e:m' 'e:s'＝経過時間（[h]:mm:ss / [h]:mm / [mm] / [mm]:ss / [ss]）
         v1.5.16 までは時刻をすべて 't'（時:分）として出していたため、mm:ss 書式の
         「44分50秒」が「00:44」になり、秒だけ違う行（142秒と160秒＝どちらも「00:02」）が
         差分に出ないまま消えていた（5回目のレビューで R08 が報告）。刻みを書式どおりに出す */
      const TIME_IDS = { 18: 't', 19: 't:s', 20: 't', 21: 't:s', 32: 't', 33: 't:s', 45: 'm:s', 46: 'e:h', 47: 'm:s' };
      const dateFmt = id => {
        if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return TIME_IDS[id] || 'd';
        const code = custom.get(id); if (!code) return '';
        const c = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
        if (!(/[ymdhs]/i.test(c) && !/^[#0.,%E+\-\s]*$/i.test(c))) return '';
        const sec = /s/i.test(c);
        // 経過時間（[h] [mm] [ss]）は 24 時間を超えることがあり、日付では表せない
        const el = /\[(h+|m+|s+)\]/i.exec(code);
        if (el) { const u = el[1][0].toLowerCase(); return u === 'h' ? (sec ? 'e:h' : 'e:H') : u === 's' ? 'e:s' : sec ? 'e:m' : 'e:M'; }
        if (/[ydge]/i.test(c)) return sec ? 'd:s' : 'd';
        if (/h/i.test(c)) return sec ? 't:s' : 't';
        // 時がなく秒があれば「分:秒」。m だけなら月なので日付
        return sec ? 'm:s' : 'd';
      };
      const xfs = all(sd, 'cellXfs')[0];
      if (xfs) kids(xfs, 'xf').forEach((xf, i) => { dateStyle[i] = dateFmt(+xf.getAttribute('numFmtId')); });
    }
    const serialToDate = (v, kind) => {
      const n = parseFloat(v); if (!isFinite(n)) return v;
      const p = x => String(x).padStart(2, '0');
      // 経過時間（[h]:mm:ss など）。24時間を超える量や負の値もあるので、日付にはせず総量で出す
      if (kind[0] === 'e') {
        const sgn = n < 0 ? '-' : '', t = Math.round(Math.abs(n) * 86400);
        if (kind === 'e:s') return sgn + t;
        if (kind === 'e:M') return sgn + Math.floor(t / 60);
        if (kind === 'e:m') return `${sgn}${Math.floor(t / 60)}:${p(t % 60)}`;
        // [h]:mm は分まで、[h]:mm:ss は秒まで。時は2桁にそろえる（h:mm と並べたときに読みやすいため）
        if (kind === 'e:H') return `${sgn}${p(Math.floor(t / 3600))}:${p(Math.floor(t / 60) % 60)}`;
        return `${sgn}${p(Math.floor(t / 3600))}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}`;
      }
      // 分:秒（mm:ss）。1日未満なら「時:分」に丸めず、分と秒で出す（秒の違いを消さないため）
      if (kind === 'm:s' && Math.abs(n) < 1) {
        const sgn = n < 0 ? '-' : '', t = Math.round(Math.abs(n) * 86400);
        return `${sgn}${p(Math.floor(t / 60))}:${p(t % 60)}`;
      }
      const ms = Math.round((n - 25569) * 86400000), d = new Date(ms);
      const date = `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}`;
      /* 秒を出すかどうか。書式が秒を求めているとき、または書式が秒を隠すのに
         値に秒が残っているときは出す（出さないと、秒だけ違う2つが同じ文字になって差分から消える） */
      const withSec = /:s$/.test(kind) || d.getUTCSeconds() !== 0;
      const time = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` + (withSec ? `:${p(d.getUTCSeconds())}` : '');
      // 時刻だけの書式で1日未満の値は、0（0:00）でも時刻として出す（日付にすると 1899/12/30 になってしまう）
      if (kind[0] === 't' && n >= 0 && n < 1) return time;
      const frac = n - Math.floor(n);
      return frac > 1e-6 ? `${n >= 1 ? date + ' ' : ''}${time}` : date;
    };
    const wb = await xmlOf(zip, 'xl/workbook.xml');
    if (!wb) throw new Error('xl/workbook.xml が見つかりません');
    const rels = await relsMap(zip, 'xl/_rels/workbook.xml.rels');
    const out = [];
    for (const sh of all(wb, 'sheet')) {
      const name = sh.getAttribute('name');
      const rid = sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sh.getAttribute('r:id');
      const target = rels.get(rid); if (!target) continue;
      const path = resolve('xl/workbook.xml', target);
      const doc = await xmlOf(zip, path); if (!doc) continue;
      // 非表示のシートも比較の対象にする。見えていないシートの内容だと分かるよう、見出しに書く
      const hidden = /hidden/i.test(sh.getAttribute('state') || '');
      out.push(`===== シート: ${name}${hidden ? '（非表示）' : ''} =====`); keys.push(out[out.length - 1]);
      // 共有数式の先頭のセル（本文のあるもの）を先に集める
      const shared = new Map();
      for (const f of all(doc, 'f')) {
        if (f.getAttribute('t') !== 'shared' || !f.textContent) continue;
        const pos = cellPos(f.parentNode.getAttribute('r'));
        if (pos) shared.set(f.getAttribute('si'), { text: f.textContent, r: pos.r, c: pos.c });
      }
      for (const row of all(doc, 'row')) {
        const cells = [], kcells = [];
        for (const c of kids(row, 'c')) {
          const r = c.getAttribute('r'); const ci = r ? colIdx(r) : cells.length;
          const t = c.getAttribute('t'); const v = kids(c, 'v')[0];
          let val = '';
          if (t === 's') val = v ? (ss[parseInt(v.textContent, 10)] ?? '') : '';
          else if (t === 'inlineStr') val = all(c, 't').map(x => x.textContent).join('');
          else if (t === 'b') val = v ? (v.textContent === '1' ? 'TRUE' : 'FALSE') : '';
          else if (t === 'str' || t === 'e') val = v ? v.textContent : '';
          else { const dk = dateStyle[+(c.getAttribute('s') || 0)]; val = v ? (dk ? serialToDate(v.textContent, dk) : v.textContent) : ''; }
          // 数式は「値 ‹=数式›」の形で比較対象に含める（数式だけの変更も見落とさないように）
          const f = kids(c, 'f')[0];
          let ftext = f ? f.textContent : '';
          if (f && !ftext && f.getAttribute('t') === 'shared') {
            // 共有数式の2つ目以降のセル：先頭のセルの数式を、位置の差だけずらして作る
            const mst = shared.get(f.getAttribute('si')), pos = cellPos(r);
            if (mst && pos) ftext = shiftFormula(mst.text, pos.r - mst.r, pos.c - mst.c);
          }
          let kval = val;
          if (ftext) {
            const pos = cellPos(r), rel = pos ? relFormula(ftext, pos.r, pos.c) : ftext;
            // ROW()・COLUMN() だけで決まる数式（通し番号の =ROW()-3 など）は、行を足すと値も変わる。位置で決まる値なので、比較では値を見ない
            const byPos = /\b(ROW|COLUMN)\s*\(\s*\)/i.test(ftext) && rel === ftext;
            kval = (byPos || val === '' ? '' : val + ' ') + '‹=' + rel + '›';
            val = (val === '' ? '' : val + ' ') + '‹=' + ftext + '›';
            if (kval !== val) keyed = true;
          }
          while (cells.length < ci) { cells.push(''); kcells.push(''); }
          cells[ci] = val.replace(/\r?\n/g, '↵'); kcells[ci] = kval.replace(/\r?\n/g, '↵');
        }
        while (cells.length && cells[cells.length - 1] === '') { cells.pop(); kcells.pop(); }
        if (cells.length) { out.push(cells.join('\t')); keys.push(kcells.join('\t')); }
      }
      out.push(''); keys.push('');
    }
    if (info && keyed) info.keys = keys;
    return out.join('\n');
  }

  /* ---- PowerPoint ---- */
  async function pptx(zip) {
    const pres = await xmlOf(zip, 'ppt/presentation.xml');
    if (!pres) throw new Error('ppt/presentation.xml が見つかりません');
    const rels = await relsMap(zip, 'ppt/_rels/presentation.xml.rels');
    let slides = all(pres, 'sldId').map(s => {
      const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id');
      return rels.get(rid) ? resolve('ppt/presentation.xml', rels.get(rid)) : null;
    }).filter(Boolean);
    if (!slides.length) slides = zip.names().filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
    const out = [];
    let n = 0;
    for (const path of slides) {
      n++;
      out.push(`===== スライド ${n} =====`);
      const sd = await xmlOf(zip, path); if (!sd) continue;
      for (const p of all(sd, 'p')) {
        if (p.namespaceURI && !/drawingml/.test(p.namespaceURI)) continue;
        const t = all(p, 't').map(e => e.textContent).join('');
        if (t.trim()) out.push(t);
      }
      const nrels = await relsMap(zip, path.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels'));
      for (const tgt of nrels.values()) {
        if (!/notesSlide/.test(tgt)) continue;
        const nd = await xmlOf(zip, resolve(path, tgt)); if (!nd) continue;
        const lines = all(nd, 'p').map(p => all(p, 't').map(e => e.textContent).join('')).filter(s => s.trim() && !/^\d+$/.test(s.trim()));
        if (lines.length) out.push('〔ノート〕', ...lines);
      }
      out.push('');
    }
    return out.join('\n');
  }

  // info を渡すと、読み込んだ文書について知らせること（Word の変更履歴の数 info.tracked）を入れて返す
  async function extract(kind, bytes, info) {
    const zip = Zip.open(bytes);
    if (kind === 'docx') return docx(zip, info);
    if (kind === 'xlsx') return xlsx(zip, info);
    if (kind === 'pptx') return pptx(zip);
    throw new Error('unknown office kind');
  }
  function kindOf(name, bytes) {
    const e = extOf(name);
    if (/^(docx|docm|dotx)$/.test(e)) return 'docx';
    if (/^(xlsx|xlsm|xltx)$/.test(e)) return 'xlsx';
    if (/^(pptx|pptm|potx)$/.test(e)) return 'pptx';
    try {
      const z = Zip.open(bytes);
      if (z.has('word/document.xml')) return 'docx';
      if (z.has('xl/workbook.xml')) return 'xlsx';
      if (z.has('ppt/presentation.xml')) return 'pptx';
    } catch (e) { }
    return null;
  }
  return { extract, kindOf, shiftFormula, relFormula };
})();
