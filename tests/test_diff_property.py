"""差分の手順（Diff.seq）の性質を、乱数で作った 2,000 組で確かめる（TC-C02）
・出てきた手順（e＝同じ・d＝左だけ・i＝右だけ）を左に当てはめると、右と完全に一致する（行を落としたり作ったりしない）
・「同じ」とした行は、左右で本当に同じ
・同じ行が何度も出る（対応付けが難しい）列でも、変更の数が実際に加えた編集の数を大きく超えない
（Gemini のテストケースレビュー 2026-12-19 No.1：資料の案は存在しない Diff.lines を呼んでいた）"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O

JS = """(() => {
  const rnd = seed => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const r = rnd(1); let badApply = 0, badEq = 0, tooMany = 0, worst = 0, first = null;
  for (let k = 0; k < 2000; k++) {
    const A = Array.from({ length: 5 + (r() * 60 | 0) }, () => 'L' + (r() * 12 | 0));
    const B = A.slice(); let edits = 0;
    for (let e = 0; e < 1 + (r() * 20 | 0); e++) {
      const i = r() * (B.length + 1) | 0, op = r(); edits++;
      if (op < .4) B.splice(i, 0, 'N' + k + '_' + e); else if (op < .7) B.splice(i, 1); else B[i] = 'C' + k + '_' + e;
    }
    const ops = Diff.seq(A, B); let ai = 0, bi = 0; const out = [];
    for (const o of ops) {
      if (o === 'e') { if (A[ai] !== B[bi]) badEq++; out.push(A[ai++]); bi++; }
      else if (o === 'd') ai++;
      else out.push(B[bi++]);
    }
    const ok = ai === A.length && bi === B.length && out.length === B.length && out.every((x, j) => x === B[j]);
    if (!ok) { badApply++; if (!first) first = { A, B, ops: ops.join('') }; }
    // 置き換え 1 回は「左だけ 1 行＋右だけ 1 行」なので、編集 1 回あたり 2 行まで
    const changed = ops.filter(o => o !== 'e').length; worst = Math.max(worst, changed / (2 * edits));
    if (changed > 2 * edits) tooMany++;
  }
  return { badApply, badEq, tooMany, worst: +worst.toFixed(2), first };
})()"""


async def main():
    async with Tool(O, 1000, 700) as t:
        ck = t.check
        r = await t.js(JS)
        ck('手順を左に当てはめると右と一致する（2,000 組）', r['badApply'] == 0, r)
        ck('「同じ」とした行は左右で本当に同じ', r['badEq'] == 0, r['badEq'])
        ck('変更の行数が、加えた編集の数の 2 倍を超えない（余計な変更を作らない）', r['tooMany'] == 0, r)
        # 端の場合：空・片方だけ空・すべて同じ・すべて違う
        e = await t.js("""[[[], []], [[], ['a']], [['a'], []], [['a','b'], ['a','b']], [['a','b'], ['c','d']]].map(([a, b]) => Diff.seq(a, b).join(''))""")
        ck('端の場合（空・片方だけ空・同じ・すべて違う）', e[0] == '' and e[1] == 'i' and e[2] == 'd' and e[3] == 'ee'
           and sorted(e[4]) == ['d', 'd', 'i', 'i'], e)
        t.finish()


if __name__ == "__main__": asyncio.run(main())
