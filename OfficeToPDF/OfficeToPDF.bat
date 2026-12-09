@echo off
rem ============================================================
rem  Office -> PDF 変換ツール（ShibaDiff 補助ツール）
rem  使い方: このファイルに Word / Excel / PowerPoint のファイルや
rem         フォルダをドラッグ＆ドロップ（まとめてドロップ可）
rem         ダブルクリックで実行すると、使い方と、このバッチと同じ
rem         フォルダにある Office ファイルの一覧を表示し、変換するか確認します
rem  本体は同じフォルダの OfficeToPDF.ps1 です。設定も OfficeToPDF.ps1 で編集します
rem  ※ このバッチは Shift-JIS（ANSI）で保存しています。
rem    UTF-8 で保存すると日本語が文字化けします
rem  ※ このバッチは & や ! を含まないパスのフォルダに置いてください
rem ============================================================
title Office to PDF
rem 遅延展開が既定で有効な環境でも ! が消えないよう、いったん無効にする
setlocal DisableDelayedExpansion
rem 【重要】次の行は外側を "" で囲まないこと。
rem   囲むと、半角スペースとアンパサンドを両方含むファイル名で引用符の対応がずれ、
rem   アンパサンドの後ろがコマンドとして実行されてしまう（コマンド注入）。
rem   （rem 行でもパーセント記号は展開されるので、ここには記号を書かない）
set ARGS=%*
set "BATPATH=%~f0"
set "BATNAME=%~nx0"
set "PS1PATH=%~dp0OfficeToPDF.ps1"
rem ファイル名の & などで引数が切れても、元のコマンドライン全体を PowerShell に渡す
rem （遅延展開なら & を含んでいても安全に読み出せる）
setlocal EnableDelayedExpansion
set "CMDL=!CMDCMDLINE!"
rem ドロップ／ダブルクリックで起動されたか（コマンドラインにバッチのパスが含まれるか）
set "DROPMODE="
if /i not "!CMDL:%~nx0=!"=="!CMDL!" set "DROPMODE=1"
if not exist "!PS1PATH!" (
    echo [エラー] OfficeToPDF.ps1 が見つかりません。
    echo このバッチと同じフォルダに OfficeToPDF.ps1 を置いてください。
    pause
    if defined DROPMODE exit
    exit /b 1
)
rem powershell はフルパスで呼ぶ（同じフォルダの powershell.bat 等が実行されるのを防ぐ）
rem ファイルの一覧は引数ではなく、環境変数 CMDL・ARGS で渡す
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "!PS1PATH!"
echo.
pause
rem ドロップ起動時は exit（& の後ろの切れ端が別コマンドとして実行されるのを防ぐ）
rem コンソールから実行したときは exit /b（そのウィンドウを閉じない）
if defined DROPMODE exit
exit /b
