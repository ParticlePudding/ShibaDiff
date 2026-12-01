/* 重ね合わせ比較の左右のパネル（結果／表示の設定）を、統合開発環境のように左右へ移したり、たたんだりする。
   既定は Office に倣って「結果（見つけた変更・ナビゲーション）は左、表示の設定は右」。
   画面を広く使いたい人のために、どちらのパネルも反対側へ移す・端の札にたたむ・同じ側に重ねることができる。
   配置はこのブラウザに保存する（doccmp:<key>）。ユーザー要望 2026-12-01 */
const Dock = (() => {
  function create(wrap, key, defs) {
    const panels = $$('.ov-dock', wrap);
    const col = side => $(`.dk-col[data-side="${side}"]`, wrap);
    const rail = side => $(`.dk-rail[data-side="${side}"]`, wrap);
    const saved = store.get(key, null) || {};
    const st = {};
    for (const p of panels) {
      const id = p.dataset.dock, d = defs[id] || { side: 'right', open: true }, s = saved[id] || {};
      st[id] = { side: s.side === 'left' || s.side === 'right' ? s.side : d.side, open: typeof s.open === 'boolean' ? s.open : d.open };
    }
    const save = () => store.set(key, st);
    const title = p => $('.dk-title', p).textContent;

    function layout() {
      for (const side of ['left', 'right']) {
        const c = col(side), r = rail(side);
        r.innerHTML = '';
        for (const p of panels) {
          const s = st[p.dataset.dock];
          if (s.side !== side) continue;
          c.appendChild(p);   // 同じ側に重ねたときも、並びはいつも同じ（結果が上）にする
          p.hidden = !s.open;
          p.dataset.side = side;
          const fold = $('.dk-fold', p), move = $('.dk-move', p);
          fold.title = `たたむ（${side === 'left' ? '左' : '右'}端の札から開き直せます）`;
          move.title = `${side === 'left' ? '右' : '左'}へ移す`;
          move.setAttribute('aria-label', `${title(p)}のパネルを${side === 'left' ? '右' : '左'}へ移す`);
          if (!s.open) {
            // たたんだパネルは、端の細い帯に縦書きの札として並べる（押すと開く）
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'dk-tab'; b.dataset.dock = p.dataset.dock;
            b.title = `${title(p)}のパネルを開く`; b.setAttribute('aria-expanded', 'false');
            const ic = $('.dk-head > svg', p); if (ic) b.appendChild(ic.cloneNode(true));
            const t = document.createElement('span'); t.textContent = title(p); b.appendChild(t);
            b.onclick = () => { setOpen(p.dataset.dock, true); const f = $('.dk-fold', p); if (f) f.focus(); };
            r.appendChild(b);
          }
        }
        c.hidden = !panels.some(p => st[p.dataset.dock].side === side && st[p.dataset.dock].open);
        r.hidden = !r.children.length;
        // 同じ側に2つ開いているときは上下に分ける
        c.classList.toggle('stack', panels.filter(p => st[p.dataset.dock].side === side && st[p.dataset.dock].open).length > 1);
      }
    }
    function setOpen(id, open) { st[id].open = open; save(); layout(); }
    function setSide(id, side) { st[id].side = side; st[id].open = true; save(); layout(); }

    for (const p of panels) {
      const id = p.dataset.dock;
      $('.dk-fold', p).onclick = () => {
        setOpen(id, false);
        const t = $(`.dk-tab[data-dock="${id}"]`, wrap); if (t) t.focus();
      };
      $('.dk-move', p).onclick = () => { setSide(id, st[id].side === 'left' ? 'right' : 'left'); $('.dk-move', p).focus(); };
    }
    layout();
    return {
      state: () => JSON.parse(JSON.stringify(st)),
      setSide, setOpen,
      /* 保存データをすべて削除したときなどに、既定の配置へ戻す（保存はしない） */
      reset() { for (const id of Object.keys(st)) Object.assign(st[id], defs[id]); layout(); }
    };
  }
  return { create };
})();
