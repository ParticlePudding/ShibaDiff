<#
  Office -> PDF 変換ツール (ShibaDiff 補助ツール)
  OfficeToPDF.bat（起動用）から呼び出される本体です。単体では実行しません。
  OfficeToPDF.bat と同じフォルダに置いてください。
  ※ 編集したら UTF-8（BOM 付き）のまま保存すること。
    BOM なしで保存すると Windows PowerShell 5.1 で日本語が文字化けします
#>

# ============================================================
#  設定
# ============================================================

# 1ファイルの変換を待つ時間の上限（秒）。
#   これを過ぎても終わらないときは、このツールが起動した Office を止めて次のファイルへ進む。
#   （画面に出ない確認の画面で Office が止まり、いつまでも終わらなくなるのを防ぐ）
#   とても大きなファイルで足りないときは増やしてください
$TimeoutSec = 180

# $true  : 変換中の Office の画面を表示する（既定）
# $false : 画面に出さずに変換する
#   会社のパソコンなどでは、画面に出さない Office が「変換中」のまま終わらないことがあるため、
#   既定で表示する（利用者の報告 2026-12-09。表示すると変換できた）。
#   確認の画面が出たときも、自分で閉じて先へ進められる
$ShowOffice = $true

# ============================================================
#  ここから下は通常は変更不要
#  （関数の定義が続き、最後の「メイン処理」で順に呼び出します）
# ============================================================

$ErrorActionPreference = 'Stop'

$Kinds = [ordered]@{
  Word       = @{ Label = 'Word';       ProgId = 'Word.Application';       Proc = 'WINWORD';  Exts = @('.docx', '.doc', '.docm', '.rtf') }
  Excel      = @{ Label = 'Excel';      ProgId = 'Excel.Application';      Proc = 'EXCEL';    Exts = @('.xlsx', '.xls', '.xlsm', '.xlsb') }
  PowerPoint = @{ Label = 'PowerPoint'; ProgId = 'PowerPoint.Application'; Proc = 'POWERPNT'; Exts = @('.pptx', '.ppt', '.pptm') }
}

function Get-Kind([string]$path) {
  $ext = [IO.Path]::GetExtension($path).ToLowerInvariant()
  foreach ($name in $Kinds.Keys) { if ($Kinds[$name].Exts -contains $ext) { return $name } }
  return $null
}

function Show-Usage {
  Write-Host '使い方:' -ForegroundColor Yellow
  Write-Host '  Word / Excel / PowerPoint のファイル、またはフォルダを OfficeToPDF.bat に'
  Write-Host '  ドラッグ＆ドロップしてください（まとめてドロップできます）。'
  Write-Host '  フォルダをドロップすると、サブフォルダも含めて中の Office ファイルを変換します。'
  Write-Host ''
  Write-Host '対応形式:' -ForegroundColor Yellow
  Write-Host '  Word       : .docx / .doc / .docm / .rtf'
  Write-Host '  Excel      : .xlsx / .xls / .xlsm / .xlsb'
  Write-Host '  PowerPoint : .pptx / .ppt / .pptm'
  Write-Host ''
  Write-Host '出力先:' -ForegroundColor Yellow
  Write-Host '  元のファイルと同じフォルダに「元ファイル名.pdf」で保存します。'
  Write-Host '  同名の PDF がすでにある場合は上書きせず、(2), (3)... の連番を付けます。'
  Write-Host ''
}

# ------------------------------------------------------------
#  ドロップされたパスを取り出す（vlc_convert.bat と同じ作り）
#
#  エクスプローラーは半角スペースを含むパスだけ "" で囲むため、
#  & を含むパスは cmd に切られ、全角スペースを含むパスは引数が分割される。
#  そこで、バッチが渡してくる元のコマンドライン（環境変数 CMDL）
#    cmd.exe /c ""<バッチのパス>" 引数..."
#  から、バッチのパスより後ろを取り出し、半角スペースと "" だけで区切る。
#  元のコマンドラインにバッチのパスが見つからないとき（コンソールから
#  実行したときなど）は、バッチの %* （環境変数 ARGS）を使う。
# ------------------------------------------------------------
function Get-ArgumentText {
  $cmdLine = "$env:CMDL"

  $index  = $cmdLine.IndexOf("$env:BATPATH", [StringComparison]::OrdinalIgnoreCase)
  $length = "$env:BATPATH".Length
  if ($index -lt 0) {
    # 短い名前(8.3形式)などでフルパスが一致しないときは、ファイル名で探す
    $index  = $cmdLine.IndexOf("\$env:BATNAME", [StringComparison]::OrdinalIgnoreCase)
    $length = "$env:BATNAME".Length + 1
  }
  if ($index -lt 0) { return "$env:ARGS" }

  $rest = $cmdLine.Substring($index + $length)

  # バッチのパスを閉じる " を除く（パスの直後に来る " は必ずそれ。ファイル名に " は使えない）
  $rest = $rest -replace '^"', ''

  # cmd /c ""..." 引数" の外側を閉じる " は、" の数が奇数のときだけ除く
  $quoteCount = ($rest.ToCharArray() | Where-Object { $_ -eq '"' } | Measure-Object).Count
  if ($quoteCount % 2 -eq 1) {
    $rest = $rest -replace '"\s*$', ''
  }
  return $rest
}

function Get-DroppedPaths {
  $text = Get-ArgumentText
  # @( ) で囲むと、1件も無いときに $null ではなく空の配列になる
  $paths = @(foreach ($m in [regex]::Matches($text, '"([^"]+)"|([^ "]+)')) {
    if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
  })
  return $paths
}

# ------------------------------------------------------------
#  変換するファイルを決める
# ------------------------------------------------------------

# Office が開いている間だけ作る「~$名前.docx」は Office の一時ファイルなので除く
function Test-OfficeFile([string]$name) {
  return ((Get-Kind $name) -and -not $name.StartsWith('~$'))
}

# フォルダ内の Office ファイル（フルパス）を名前順で返す
function Get-OfficeFilesIn([string]$folder, [switch]$Recurse) {
  # 1本のパイプラインで書く（途中で変数に入れると、0件のとき $null が1件扱いになることがある）
  return @(Get-ChildItem -LiteralPath $folder -File -Recurse:$Recurse -ErrorAction SilentlyContinue |
    Where-Object { Test-OfficeFile $_.Name } |
    Sort-Object FullName |
    ForEach-Object { $_.FullName })
}

# ドロップなしで実行されたとき：バッチと同じフォルダのファイルを一覧表示して確認する
function Confirm-FilesInBatchFolder {
  if (-not $env:BATPATH) { return @() }
  $batDir = [IO.Path]::GetDirectoryName("$env:BATPATH")
  $files = Get-OfficeFilesIn $batDir
  if ($files.Count -eq 0) { return @() }

  Write-Host "このフォルダの Office ファイル（$($files.Count) 件）:"
  Write-Host "  $batDir"
  foreach ($f in $files) { Write-Host ('  - ' + [IO.Path]::GetFileName($f)) }
  Write-Host ''
  $answer = Read-Host 'すべて PDF にしますか？ (y/N)'
  if ($answer -notmatch '^[yY]') {
    Write-Host '中止しました。'
    return @()
  }
  return $files
}

# ドロップされたパスを、変換するファイルの一覧にする
#   フォルダ → 中の Office ファイル（サブフォルダ含む）に展開
#   ※ 変換前に一覧を確定させるので、変換でできた PDF が対象に入ることはない
function Resolve-TargetFiles([string[]]$paths) {
  $files = New-Object System.Collections.Generic.List[string]
  $script:skipped = 0
  foreach ($path in $paths) {
    try { $path = [IO.Path]::GetFullPath($path) } catch {}
    $name = [IO.Path]::GetFileName($path)
    if ([IO.Directory]::Exists($path)) {
      $found = Get-OfficeFilesIn $path -Recurse
      Write-Host ('フォルダ: {0}（{1} 件）' -f $path, $found.Count)
      foreach ($f in $found) { $files.Add($f) }
    } elseif (-not [IO.File]::Exists($path)) {
      Write-Host "[スキップ] 見つかりません: $path" -ForegroundColor DarkYellow
      $script:skipped++
    } elseif ($name.StartsWith('~$')) {
      Write-Host "[スキップ] Office の一時ファイルです: $name" -ForegroundColor DarkYellow
      $script:skipped++
    } elseif (Get-Kind $path) {
      $files.Add($path)
    } else {
      Write-Host "[スキップ] 未対応の形式です: $name" -ForegroundColor DarkYellow
      $script:skipped++
    }
  }
  return ,$files
}

# ------------------------------------------------------------
#  出力先と、パスワード付きの判定
# ------------------------------------------------------------
function Get-UniquePdfPath([string]$srcPath) {
  $dir  = [IO.Path]::GetDirectoryName($srcPath)
  $base = [IO.Path]::GetFileNameWithoutExtension($srcPath)
  $out  = [IO.Path]::Combine($dir, $base + '.pdf')
  $n    = 2
  # .NET の Exists はワイルドカードを解釈しないので [ ] 入りの名前でも安全
  while ([IO.File]::Exists($out) -or [IO.Directory]::Exists($out)) {
    $out = [IO.Path]::Combine($dir, ('{0} ({1}).pdf' -f $base, $n))
    $n++
  }
  return $out
}

# パスワード付き（暗号化）かどうか。
# docx/xlsx/pptx などの新しい形式は中身が ZIP（先頭が PK）だが、暗号化されていると別の入れ物になる。
# 開く前にここで弾かないと、画面を出さずに開いているためパスワードの入力待ちで止まる。
# （古い形式 .doc/.xls/.ppt のパスワードはここでは見分けられない。待ち時間の上限で止める）
function Test-Encrypted([string]$path) {
  $opc = @('.docx', '.docm', '.xlsx', '.xlsm', '.xlsb', '.pptx', '.pptm')
  if ($opc -notcontains [IO.Path]::GetExtension($path).ToLowerInvariant()) { return $false }
  try {
    $fs = [IO.File]::OpenRead($path)
    try {
      $b = New-Object byte[] 4
      $n = $fs.Read($b, 0, 4)
    } finally { $fs.Dispose() }
    if ($n -lt 4) { return $false }
    return -not ($b[0] -eq 0x50 -and $b[1] -eq 0x4B)   # 'PK' でなければ暗号化とみなす
  } catch { return $false }
}

function Release-Com($obj) {
  if ($null -ne $obj) {
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($obj) } catch {}
  }
}

# ------------------------------------------------------------
#  見張り役：時間の上限を過ぎても Office の処理が終わらないとき、Office を止める
#
#  Office を画面に出さずに動かしているので、Office が確認の画面（ライセンス・サインイン・
#  ファイルの修復・パスワードなど）を出すと、だれも閉じられず、いつまでも待ち続ける。
#  別のスレッドで時間を数え、上限を過ぎたら、このツールが起動した Office だけを止める。
#  止めると、待っていた処理はエラーで戻ってくるので、そのファイルを失敗として次へ進む。
#  （利用者がもともと開いていた Office は止めない）
# ------------------------------------------------------------
$WatchdogScript = {
  param($ev, $procId, $sec)
  $t = 0
  while ($t -lt $sec) {
    $w = [Math]::Min(30, $sec - $t)
    if ($ev.WaitOne([TimeSpan]::FromSeconds($w))) { return 'done' }
    $t += $w
    if ($t -lt $sec) { [Console]::WriteLine(('    …まだ処理しています（{0} 秒）' -f $t)) }
  }
  try { Stop-Process -Id $procId -Force -ErrorAction Stop } catch {}
  return 'killed'
}

function Start-Watchdog($session) {
  if (-not $session.Own) { return $null }
  $ev = New-Object System.Threading.ManualResetEvent $false
  $ps = [powershell]::Create()
  [void]$ps.AddScript($WatchdogScript).AddArgument($ev).AddArgument($session.ProcId).AddArgument($TimeoutSec)
  return @{ Ps = $ps; Handle = $ps.BeginInvoke(); Event = $ev }
}

# 見張りをやめる。上限を過ぎて Office を止めていたら $true
function Stop-Watchdog($w) {
  if ($null -eq $w) { return $false }
  [void]$w.Event.Set()
  $killed = $false
  try { $killed = @($w.Ps.EndInvoke($w.Handle)) -contains 'killed' } catch {}
  $w.Ps.Dispose(); $w.Event.Dispose()
  return $killed
}

# ------------------------------------------------------------
#  Office を起動する・止める
# ------------------------------------------------------------
function Get-ProcIds([string]$name) {
  return @(Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
}

# Office を起動し、このツールが起動したもの（Own）か、利用者がもともと開いていたものかを調べる。
#   Word・Excel は、すでに開いていても新しく別に起動するので、増えたプロセスが自分のもの。
#   PowerPoint は1つしか起動しない作りなので、開いていれば利用者の画面に繋がる（Own にならない）。
function Start-Office([string]$kindName) {
  $k = $Kinds[$kindName]
  $before = Get-ProcIds $k.Proc
  Write-Host $(if ($before.Count -and $kindName -eq 'PowerPoint') { "起動中の Microsoft $($k.Label) を使います…" } else { "Microsoft $($k.Label) を起動しています…" }) -ForegroundColor Gray
  $app = New-Object -ComObject $k.ProgId
  $procId = $null
  if (-not ($before.Count -and $kindName -eq 'PowerPoint')) {
    for ($i = 0; $i -lt 40 -and -not $procId; $i++) {
      $procId = Get-ProcIds $k.Proc | Where-Object { $before -notcontains $_ } | Select-Object -First 1
      if (-not $procId) { Start-Sleep -Milliseconds 250 }
    }
  }
  $s = [pscustomobject]@{ Kind = $kindName; Label = $k.Label; App = $app; ProcId = $procId; Own = [bool]$procId; Saved = @{} }

  # 確認の画面を出さない・マクロを動かさない。利用者の Office なら、元の設定を覚えておいて最後に戻す
  Write-Step "$($k.Label) の設定をしています（確認の画面を出さない・マクロを動かさない）"
  $w = Start-Watchdog $s
  try {
    $props = switch ($kindName) {
      'Word'       { [ordered]@{ DisplayAlerts = 0; AutomationSecurity = 3 } }                          # wdAlertsNone / ForceDisable
      'Excel'      { [ordered]@{ DisplayAlerts = $false; AskToUpdateLinks = $false; AutomationSecurity = 3 } }
      'PowerPoint' { [ordered]@{ DisplayAlerts = 1; AutomationSecurity = 3 } }                          # ppAlertsNone / ForceDisable
    }
    foreach ($p in $props.Keys) {
      if (-not $s.Own) { try { $s.Saved[$p] = $app.$p } catch {} }
      $app.$p = $props[$p]
    }
    if ($s.Own -and $kindName -ne 'PowerPoint') { $app.Visible = [bool]$ShowOffice }
    if ($ShowOffice -and $kindName -eq 'PowerPoint') { $app.Visible = -1 }
  } finally {
    if (Stop-Watchdog $w) { throw "$TimeoutSec 秒たっても起動が終わりませんでした" }
  }
  return $s
}

function Stop-Office($s) {
  if ($null -eq $s) { return }
  $app = $s.App
  if ($s.Own) {
    # このツールが起動した Office に、利用者が別のファイルを開いていたら（変換中にダブルクリックしたなど）、
    # 閉じずに画面を出して残す
    $open = 0
    try {
      if ($s.Kind -eq 'Word') { $open = $app.Documents.Count }
      elseif ($s.Kind -eq 'Excel') { $open = $app.Workbooks.Count }
      else { $open = $app.Presentations.Count }
    } catch {}
    if ($open -gt 0) {
      try { $app.Visible = $true } catch {}
      Write-Host "  $($s.Label) で開かれているファイルがあるため、$($s.Label) は終了せずに残します。" -ForegroundColor DarkYellow
      Release-Com $app
      return
    }
    Write-Host "  $($s.Label) を終了しています…" -ForegroundColor Gray
    $w = Start-Watchdog $s
    try {
      if ($s.Kind -eq 'Word') { $app.Quit(0) } else { $app.Quit() }   # Word: 0 = 保存しない
    } catch {} finally { [void](Stop-Watchdog $w) }
    Release-Com $app
    # 終了しきらずに残ったら止める（見えない Office が残ると、次に使うときに止まる原因になる）
    try { Wait-Process -Id $s.ProcId -Timeout 10 -ErrorAction Stop } catch {
      try { Stop-Process -Id $s.ProcId -Force -ErrorAction Stop } catch {}
    }
  } else {
    # 利用者の Office はそのまま残し、変えた設定だけ戻す
    foreach ($p in $s.Saved.Keys) { try { $app.$p = $s.Saved[$p] } catch {} }
    Release-Com $app
  }
}

# ------------------------------------------------------------
#  1ファイルを PDF にする（読み取り専用で開き、保存せずに閉じる）
# ------------------------------------------------------------
# いまどの段階かを出す。止まったとき、最後に出ている段階で、どこで止まったかがわかる
function Write-Step([string]$text) { Write-Host "    - $text" -ForegroundColor DarkGray }

function Convert-One($s, [string]$src, [string]$out) {
  $app = $s.App
  switch ($s.Kind) {
    'Word' {
      # Open(FileName, ConfirmConversions, ReadOnly, AddToRecentFiles)。余計な指定はしない
      # （パスワード付きの新しい形式は、開く前に Test-Encrypted で除いている）
      Write-Step 'ファイルを開いています'
      $doc = $app.Documents.Open($src, $false, $true, $false)
      Write-Step 'PDF に書き出しています'
      try { $doc.ExportAsFixedFormat($out, 17) }                               # 17 = wdExportFormatPDF
      finally { try { $doc.Close(0) } catch {}; Release-Com $doc }
    }
    'Excel' {
      # Open(FileName, UpdateLinks, ReadOnly)。UpdateLinks=0：ほかのファイルへのリンクを更新しない
      Write-Step 'ファイルを開いています'
      $wb = $app.Workbooks.Open($src, 0, $true)
      Write-Step 'PDF に書き出しています'
      try { $wb.ExportAsFixedFormat(0, $out) }                                 # 0 = xlTypePDF
      finally { try { $wb.Close($false) } catch {}; Release-Com $wb }
    }
    'PowerPoint' {
      # Open(FileName, ReadOnly, Untitled, WithWindow)
      Write-Step 'ファイルを開いています'
      $pres = $app.Presentations.Open($src, -1, 0, $(if ($ShowOffice) { -1 } else { 0 }))
      Write-Step 'PDF に書き出しています'
      try { $pres.SaveAs($out, 32) }                                           # 32 = ppSaveAsPDF
      finally { try { $pres.Close() } catch {}; Release-Com $pres }
    }
  }
}

function Show-TimeoutHint([string]$label) {
  Write-Host "  $label が、画面に出ない確認（ライセンス・サインイン・ファイルの修復・パスワードなど）で" -ForegroundColor Yellow
  Write-Host '  止まっていた可能性があります。次を試してください。' -ForegroundColor Yellow
  Write-Host "   ・$label を普通に起動し、出てくる画面を閉じてから、もう一度変換する"
  Write-Host "   ・そのファイルを $label で開き、パスワードや修復の画面が出ないか確かめる"
  Write-Host '   ・OneDrive やネットワーク上のファイルは、手元にコピーしてから変換する'
  Write-Host '   ・OfficeToPDF.ps1 の $ShowOffice が $false なら $true に戻すと、変換中の画面が見え、何で止まるか確かめられます'
}

# ------------------------------------------------------------
#  メイン処理
# ------------------------------------------------------------
# 終了コード（失敗があれば 1）は $script:ExitCode に入れる
# （関数の戻り値にすると、途中で出力されたものが混ざることがあるため）
function Invoke-Main([string[]]$scriptArgs) {
  Write-Host '============================================================' -ForegroundColor Cyan
  Write-Host '  Office -> PDF 変換ツール (ShibaDiff 補助ツール)' -ForegroundColor Cyan
  Write-Host '============================================================' -ForegroundColor Cyan
  Write-Host ''

  # 1. 変換するファイルを決める（ドロップなしなら使い方を出し、バッチのフォルダから選ぶ）
  $paths = if ($env:BATPATH) { Get-DroppedPaths } else { @($scriptArgs) }
  if ($paths.Count -eq 0) {
    Show-Usage
    $paths = Confirm-FilesInBatchFolder
    if ($paths.Count -eq 0) { return }
  }
  $files = Resolve-TargetFiles $paths
  if ($files.Count -eq 0) {
    Write-Host '変換できるファイルが見つかりませんでした。'
    return
  }

  # 2. 種類ごとにまとめる（同じ Office を1回だけ起動して使い回す）
  $ok = 0; $ng = 0; $skipped = $script:skipped; $hinted = @{}
  $total = $files.Count; $no = 0
  foreach ($kindName in $Kinds.Keys) {
    $list = @($files | Where-Object { (Get-Kind $_) -eq $kindName })
    if ($list.Count -eq 0) { continue }
    $label = $Kinds[$kindName].Label
    $s = $null
    try {
      for ($i = 0; $i -lt $list.Count; $i++) {
        $f = $list[$i]
        $no++
        $name = [IO.Path]::GetFileName($f)
        Write-Host ''
        Write-Host ('[{0}/{1}] 変換中 ({2}): {3}' -f $no, $total, $label, $name)
        if (Test-Encrypted $f) {
          Write-Host '  → [スキップ] パスワード付きのため変換できません' -ForegroundColor DarkYellow
          $skipped++; continue
        }
        # 3. Office を起動する（前のファイルで止めたときは起動し直す）
        if ($null -eq $s) {
          try { $s = Start-Office $kindName }
          catch {
            $rest = $list.Count - $i
            Write-Host "  → [失敗] Microsoft $label を起動できませんでした: $($_.Exception.Message)" -ForegroundColor Red
            if ($rest -gt 1) { Write-Host "  残りの $label のファイル（$($rest - 1) 件）も変換しません。" -ForegroundColor Red }
            if (-not $hinted[$kindName]) { Show-TimeoutHint $label; $hinted[$kindName] = $true }
            $ng += $rest; $no += $rest - 1
            break
          }
        }
        # 4. PDF にする（見張り付き）
        $out = Get-UniquePdfPath $f
        $err = $null
        $w = Start-Watchdog $s
        try { Convert-One $s $f $out } catch { $err = $_ } finally { $killed = Stop-Watchdog $w }
        if ($killed) {
          # 次のファイルは Office を起動し直して続ける
          Write-Host "  → [失敗] $TimeoutSec 秒たっても終わらないため、$label を止めました" -ForegroundColor Red
          if (-not $hinted[$kindName]) { Show-TimeoutHint $label; $hinted[$kindName] = $true }
          Release-Com $s.App; $s = $null
          $ng++
        } elseif ($err) {
          Write-Host "  → [失敗] $($err.Exception.Message)" -ForegroundColor Red
          $ng++
        } else {
          Write-Host ('  → 出力: ' + [IO.Path]::GetFileName($out)) -ForegroundColor Green
          $ok++
        }
      }
    } finally {
      Stop-Office $s
    }
  }

  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()

  Write-Host ''
  Write-Host ('完了: 成功 {0} 件 / 失敗 {1} 件 / スキップ {2} 件' -f $ok, $ng, $skipped) -ForegroundColor $(if ($ng -gt 0) { 'Yellow' } else { 'Cyan' })
  if ($ok -gt 0) {
    Write-Host '生成された PDF を ShibaDiff.html にドラッグ＆ドロップして比較できます。'
  }
  if ($ng -gt 0) { $script:ExitCode = 1 }
}

$script:skipped = 0
$script:ExitCode = 0
Invoke-Main $args
exit $script:ExitCode
