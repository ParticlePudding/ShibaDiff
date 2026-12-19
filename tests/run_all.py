"""すべてのテストを順に実行し、1つでも失敗したら終了コード 1 を返す。
先に `npm ci`・`python3 build.py`・`python3 tools/gen_samples.py` を実行しておくこと。"""
import os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = ['test_regression.py', 'test_fixes.py', 'test_round1.py', 'test_review.py', 'test_overlay_align.py', 'test_security.py', 'test_ui_feedback.py', 'test_ov_scroll.py', 'test_reports.py', 'test_review2_fixes.py', 'test_notes.py', 'test_review3_fixes.py', 'test_folder_drop.py', 'test_review4_fixes.py', 'test_review5_fixes.py', 'test_review6_fixes.py', 'test_pagemap.py', 'test_review7_fixes.py', 'test_headfoot.py', 'test_overlay_fp.py', 'test_table.py', 'test_move.py', 'test_review8_fixes.py', 'test_dock.py', 'test_illust.py', 'test_mobile.py', 'test_review9_fixes.py', 'test_page_pin.py', 'test_region_nav.py', 'test_auto_scan.py', 'test_hf_shade_eraser.py', 'test_code_review_fixes.py', 'test_golden_pdf20.py', 'test_diff_property.py', 'test_dpr2.py', 'test_review_gaps.py']

if not os.path.isdir(os.path.join(os.path.dirname(HERE), 'samples')):
    sys.exit('samples/ がありません。先に python3 tools/gen_samples.py を実行してください')
failed = []
for name in TESTS:
    t0 = time.time()
    r = subprocess.run([sys.executable, os.path.join(HERE, name)], capture_output=True, text=True)
    summary = next((l for l in reversed(r.stdout.splitlines()) if l.startswith('==')), '(結果なし)')
    ok = r.returncode == 0
    print(f"{'OK' if ok else 'NG'}  {name:24s} {time.time() - t0:5.1f}s  {summary}", flush=True)
    if not ok:
        failed.append(name)
        print('\n'.join('    ' + l for l in (r.stdout + r.stderr).splitlines() if l.startswith('NG') or 'Error' in l), flush=True)
print('すべて合格' if not failed else f'失敗: {", ".join(failed)}')
sys.exit(1 if failed else 0)
