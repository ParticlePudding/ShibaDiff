"""イラスト・写真のように画面全体に模様がある画像の重ね合わせ（利用者の報告 2026-12-05）
AI で手直ししたイラストを比べると、膝の位置が変わって赤・青が出ているのに枠が付かなかった。
・画面中の細かな違い（髪の線の描き直し・雪・圧縮のノイズ）がつながって、画像全体が1つの枠になっていた
  → 大きすぎるまとまりは「濃います目」だけでまとめ直す（写真のような組だけ）
・劣化のある WebP を、劣化のない画像として「ずれを許さず」に比べていた → JPEG と同じ扱いにする"""
import asyncio, sys, os, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Tool, OUT as O

W, H = 900, 1200


def make(path, knee_x, seed, lossless=False):
    from PIL import Image, ImageDraw
    random.seed(1)  # 背景と大まかな線の位置は左右で同じ
    im = Image.new('RGB', (W, H), (28, 36, 64)); d = ImageDraw.Draw(im)
    for y in range(0, H, 6): d.line([0, y, W, y], fill=(28 + y // 40, 36 + y // 50, 64 + y // 30), width=6)
    strands = [(random.randint(0, W), random.randint(0, H), random.randint(-60, 60), random.randint(20, 90)) for _ in range(900)]
    flakes = [(random.randint(0, W), random.randint(0, H)) for _ in range(500)]
    rnd = random.Random(seed)  # 描き直しで、細かな線と雪の位置が少しずつ変わる
    for x, y, dx, dy in strands:
        j = rnd.randint(-3, 3)
        d.line([x + j, y, x + dx + j, y + dy], fill=(225, 225, 235), width=2)
    for x, y in flakes:
        j, k = rnd.randint(-4, 4), rnd.randint(-4, 4)
        d.ellipse([x + j, y + k, x + j + 5, y + k + 5], fill=(240, 240, 250))
    # 膝（大きくはっきり動く部分）
    d.ellipse([knee_x, 620, knee_x + 230, 860], fill=(140, 24, 40))
    if lossless: im.save(path, 'WEBP', lossless=True)
    else: im.save(path, 'WEBP', quality=80)


async def main():
    os.makedirs(O, exist_ok=True)
    a, b = os.path.join(O, 'illust_a.webp'), os.path.join(O, 'illust_b.webp')
    make(a, 300, 11); make(b, 420, 22)
    al, bl = os.path.join(O, 'illust_a_ll.webp'), os.path.join(O, 'illust_b_ll.webp')
    make(al, 300, 11, True); make(bl, 420, 22, True)
    async with Tool(O, 1366, 900) as t:
        ck = t.check
        for name, (l, r), lossy in [('劣化のある WebP', (a, b), True), ('劣化のない WebP', (al, bl), False)]:
            await t.load(l, r)
            if await t.js('App.tab') != 'overlay': await t.tab('overlay')
            await t.wait_for("!!(OV.st.cur && OV.st.cur.regions)", 120); await t.page.wait_for_timeout(300)
            ck(f'{name}：形式を見分ける', await t.js("S[0].lossy === true && S[1].lossy === true") == lossy, await t.js("[S[0].lossy, S[1].lossy]"))
            regs = await t.js("OV.st.cur.regions.map(r => [r.x, r.y, r.w, r.h])")
            scale = await t.js("OV.st.cur.cl ? OV.st.cur.cl.width : 0") or W
            f = scale / W
            area = W * H * f * f
            ck(f'{name}：画像の大部分を覆う枠を作らない', all(w * h < area * 0.5 for x, y, w, h in regs), max((w * h / area for x, y, w, h in regs), default=0))
            # 膝の元の位置（左 300〜530）と動いた先（右 420〜650）を、膝に重なる枠で覆う
            # （重なっている真ん中は変わっていないので、動く前と後の2つの枠に分かれてもよい）
            knee = [x for x in regs if x[0] < 650 * f and x[0] + x[2] > 300 * f and x[1] < 860 * f and x[1] + x[3] > 620 * f and x[2] * x[3] < area * 0.25]
            ok = knee and min(x[0] for x in knee) <= 330 * f and max(x[0] + x[2] for x in knee) >= 620 * f
            ck(f'{name}：動いた膝に枠が付く', ok, knee)
            stats = await t.page.inner_text('#ovStats')
            if lossy:
                ck(f'{name}：JPEG と同じく、ずれを許して比べる', 'ずれを許さずに' not in stats and await t.js("+document.querySelector('#ovTolPx').value") > 0, stats)
            else:
                ck(f'{name}：ぴったり重なる画像として比べる', 'ずれを許さずに' in stats, stats)
            await t.shot(f'illust_{"lossy" if lossy else "lossless"}')
        ck('細かな違いが全体にあることを知らせる', '画像全体に細かな違い' in await t.page.inner_text('#ovStats'))
        t.finish()

asyncio.run(main())
