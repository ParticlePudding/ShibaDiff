# ShibaDiff

2つのファイル（Word・Excel・PowerPoint・PDF・画像・テキストなど）の違いを、ブラウザだけで見つけるツールです。
インストールは不要で、**HTML ファイル1つ**で動きます。ファイルは外部に送信されず、元のファイルが書き換わることもありません（外部との通信は Content-Security-Policy で禁止しています）。

WinMerge のようなテキスト比較と、DocuWorks Viewer のようなページ表示・注釈を、1つにまとめています。

## 使い方（すぐ始める）
1. 次のどちらかで開きます。
   - **ブラウザで開く**：[GitHub Pages のページ](https://particlepudding.github.io/ShibaDiff/ShibaDiff.html)を開きます。
   - **ダウンロードして使う**：`ShibaDiff.html` を保存して、Edge か Chrome で開きます。ネットワークにつながらない環境でも動きます。
2. 比べたいファイルを2つ選びます。左に古い方（変更前）、右に新しい方（変更後）を入れます。
3. 上のタブで見方を切り替えます：テキスト／ページ・注釈／重ね合わせ。

どちらの開き方でも、ファイルは外部に送信されません。

**PC では**
- ファイルは画面にドラッグ＆ドロップします。上の「左」「右」の欄から選ぶこともできます。
- フォルダ比較と、キーボードの近道（N・P で次・前の変更）も使えます。

**スマートフォン・タブレットでは**
- 「ファイルを選ぶ」から選びます。2つまとめて選ぶと、左右に入ります。
- スマホ専用の画面になります。下のタブで見方を切り替え、操作は「メニュー」から選びます。
- よく使う操作（前・次の変更、ページ送り）は右下に出ます。ページ表示と重ね合わせは、2本指で拡大・縮小できます。
- フォルダ比較は PC で使ってください。

| 機能 | 内容 |
|---|---|
| テキスト比較 | 左右並列／一列表示、行内の文字・単語単位の違い、変更の移動、空白・大小文字・空行・全角半角の無視、検索、文字コードの自動判定と選び直し、パッチ（git形式）・HTMLレポート出力 |
| 読み違いを防ぐしかけ | ヘッダー・フッター（版名・ページ番号）を比較から外す、場所が移った段落を「移動」として示す、変更点の一覧（1件ごとに確認済み・要確認とコメントを付けてレポートに残せる）、数の変化に差と増減率を添える、行番号どうしで比較する表示 |
| 表（Excel・CSV）の比較 | Excel の数を表示形式どおりに表示（比較は生の値と表示の両方で行い、丸めでも書式でも差を隠さない）、変わった列の番号・見出し名・セル番地（G12）を添える、累計列などを「比較しない列」として外す |
| ページ表示・注釈 | ページの並列表示・スクロール連動（挿入・削除されたページを飛ばして対応）・回転・拡大、ペン・マーカー・枠・付箋、注釈の保存・印刷／PDF・HTMLレポート |
| 重ね合わせ比較 | PDF・画像どうしの重ね合わせ比較（差分ハイライト／透かし／スワイプ／点滅／並べて）、位置と傾きの自動補正、挿入・削除されたページの自動対応付け、全ページ一括チェック、検査範囲（ページの端を外す）、変更箇所にその行の文字を手がかりとして添える、解像度の切り替え（A0 などの大きな図面向け）、HTMLレポート |
| フォルダ比較 | 同一／相違／左のみ／右のみの一覧、ダブルクリックで中身を比較、CSV・HTMLレポート出力 |

対応形式：テキスト（Shift_JIS / EUC-JP / JIS / UTF-8 / UTF-16）、PDF、Word (.docx)、Excel (.xlsx)、PowerPoint (.pptx)、PNG / JPEG / GIF / BMP / WebP

## 補助ツール：Office → PDF 変換（Windows）

Word・Excel・PowerPoint を PDF にしてから比べたいときに使います。`OfficeToPDF/OfficeToPDF.bat` にファイルかフォルダをドラッグ＆ドロップすると、元のファイルと同じ場所に PDF を作ります（同名の PDF があれば上書きせず連番を付けます）。複数まとめて変換でき、フォルダはサブフォルダの中まで変換します。Office が確認の画面などで止まったときは、3 分で止めて次のファイルへ進みます。

Windows と Microsoft Office が必要です。PowerShell から Office を読み取り専用で開き、マクロは無効にして変換します。

## ドキュメント
- [要件定義書](docs/01_要件定義書.md)
- [基本設計書](docs/02_基本設計書.md)
- [詳細設計書](docs/03_詳細設計書.md)

## ビルド
```
npm ci              # pdf.js と Lucide アイコンを取得
python3 build.py    # ShibaDiff.html を生成
```
ソースは `src/` にあり、`build.py` が CSS・JavaScript・pdf.js（ワーカー・日本語CMap込み）を1つのHTMLにまとめます。

## テスト
```
pip install -r requirements-dev.txt
python3 -m playwright install chromium   # Google Chrome があれば不要（CHROME_PATH で場所を指定できます）
npm run samples                          # samples/ にサンプルファイルを生成（乱数の種は固定）
npm test                                 # すべてのテストを headless Chrome で実行
```
各テストは画面を実際に操作し、結果を `OK` / `NG` で表示します。1つでも `NG` があれば終了コードが 1 になります。
スクリーンショットやダウンロードしたファイルは `tests/out/` に保存されます。

## ライセンス
ShibaDiff は [MIT License](LICENSE) で公開しています。

同梱しているライブラリとそのライセンスは次のとおりです。全文は、アプリの「設定」→「このツールについて」→「ライセンス全文を表示」で確認できます。
- [pdf.js](https://github.com/mozilla/pdf.js) 4.10.38（Apache License 2.0）
- [core-js](https://github.com/zloirock/core-js) 3.39.0（MIT License、pdf.js の legacy ビルドに同梱）
- [Lucide](https://lucide.dev) 1.81.0 のアイコン（ISC License。Feather 由来の一部は MIT License。使っているアイコンだけを SVG として埋め込み）

## 業務で使うときの注意
GitHub Pages のトップ（https://particlepudding.github.io/ShibaDiff/ ）は main ブランチの最新がそのまま反映されます。業務では版を固定して使うことをおすすめします。方法は2つあります。

- `ShibaDiff.html` をダウンロードして使う（ネットワークのない環境でも使えます）
- 版つきの URL を使う（例：https://particlepudding.github.io/ShibaDiff/v1.6.0/ShibaDiff.html 。スマートフォン・タブレットで見るときはこちら。公開している版の一覧は [versions.html](https://particlepudding.github.io/ShibaDiff/versions.html)）

版つきの URL は、リリースを作るたびに自動で増えます（`.github/workflows/pages.yml`。各リリースに添えた `ShibaDiff.html` を集めて公開します）。
