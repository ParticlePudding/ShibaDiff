<#
  Office -> PDF 変換ツール (ShibaDiff 補助ツール)
  OfficeToPDF.bat に Word / Excel / PowerPoint ファイルをドラッグ＆ドロップして実行します。
#>
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Files
)

$ErrorActionPreference = 'Stop'

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  Office -> PDF 変換ツール (ShibaDiff 補助ツール)' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''

if (-not $Files -or $Files.Count -eq 0) {
  Write-Host '使い方:' -ForegroundColor Yellow
  Write-Host '  Word / Excel / PowerPoint のファイルを OfficeToPDF.bat に'
  Write-Host '  ドラッグ＆ドロップしてください（複数ファイルをまとめて変換できます）。'
  Write-Host ''
  Write-Host '対応形式:' -ForegroundColor Yellow
  Write-Host '  Word       : .docx / .doc / .docm / .rtf'
  Write-Host '  Excel      : .xlsx / .xls / .xlsm / .xlsb'
  Write-Host '  PowerPoint : .pptx / .ppt / .pptm'
  Write-Host ''
  Write-Host '出力先:' -ForegroundColor Yellow
  Write-Host '  元のファイルと同じフォルダに「元ファイル名.pdf」で保存します。'
  Write-Host '  同名のPDFがすでにある場合は上書きせず、(2), (3)... の連番を付けます。'
  Write-Host ''
  Write-Host 'できないこと:' -ForegroundColor Yellow
  Write-Host '  パスワード付き（暗号化された）ファイルは変換できません。スキップします。'
  Write-Host '  すでに起動している Word / Excel / PowerPoint は、終了させません。'
  exit 0
}

$wordExts  = @('.docx', '.doc', '.docm', '.rtf')
$excelExts = @('.xlsx', '.xls', '.xlsm', '.xlsb')
$pptExts   = @('.pptx', '.ppt', '.pptm')

function Get-UniquePdfPath([string]$srcPath) {
  $dir  = [IO.Path]::GetDirectoryName($srcPath)
  $base = [IO.Path]::GetFileNameWithoutExtension($srcPath)
  $out  = Join-Path $dir ($base + '.pdf')
  $n    = 2
  while (Test-Path -LiteralPath $out) {
    $out = Join-Path $dir ("{0} ({1}).pdf" -f $base, $n)
    $n++
  }
  return $out
}

# パスワード付き（暗号化）かどうか。
# docx/xlsx/pptx などの新しい形式は中身がZIP（先頭が PK）だが、暗号化されていると別の入れ物になる。
# 開く前にここで弾かないと、画面を出さずに開いているためパスワードの入力待ちで止まったように見える。
function Test-Encrypted([string]$path, [string]$ext) {
  $opc = @('.docx', '.docm', '.xlsx', '.xlsm', '.xlsb', '.pptx', '.pptm')
  if ($opc -notcontains $ext) { return $false }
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

# 種別ごとに仕分け（同じOfficeアプリを1回だけ起動して使い回す）
$wordList  = New-Object System.Collections.Generic.List[string]
$excelList = New-Object System.Collections.Generic.List[string]
$pptList   = New-Object System.Collections.Generic.List[string]
$skipped = 0
$ok = 0
$ng = 0

foreach ($raw in $Files) {
  if ([string]::IsNullOrWhiteSpace($raw)) { continue }
  if (-not (Test-Path -LiteralPath $raw)) {
    Write-Host "[スキップ] 見つかりません: $raw" -ForegroundColor DarkYellow
    $skipped++; continue
  }
  if ((Get-Item -LiteralPath $raw).PSIsContainer) {
    Write-Host "[スキップ] フォルダには対応していません（ファイルを直接ドロップしてください）: $raw" -ForegroundColor DarkYellow
    $skipped++; continue
  }
  $full = (Resolve-Path -LiteralPath $raw).ProviderPath
  $ext  = [IO.Path]::GetExtension($full).ToLowerInvariant()
  if (Test-Encrypted $full $ext) {
    Write-Host "[スキップ] パスワード付きのため変換できません: $([IO.Path]::GetFileName($full))" -ForegroundColor DarkYellow
    $skipped++; continue
  }
  if ($wordExts -contains $ext)      { $wordList.Add($full) }
  elseif ($excelExts -contains $ext) { $excelList.Add($full) }
  elseif ($pptExts -contains $ext)   { $pptList.Add($full) }
  else {
    Write-Host "[スキップ] 未対応の形式です: $([IO.Path]::GetFileName($full))" -ForegroundColor DarkYellow
    $skipped++
  }
}

# ---- Word ----
if ($wordList.Count -gt 0) {
  $app = $null
  # すでに Word が開いているか。開いていれば、そこに繋がるので終了させてはいけない
  # （利用者が編集中の文書ごと閉じてしまう）
  $wasRunning = [bool](Get-Process -Name winword -ErrorAction SilentlyContinue)
  $oldAlerts = $null; $oldSec = $null
  try {
    Write-Host $(if ($wasRunning) { '起動中の Microsoft Word を使います…' } else { 'Microsoft Word を起動しています…' }) -ForegroundColor Gray
    $app = New-Object -ComObject Word.Application
    if ($wasRunning) {
      try { $oldAlerts = $app.DisplayAlerts } catch {}
      try { $oldSec = $app.AutomationSecurity } catch {}
    } else {
      $app.Visible = $false
    }
    $app.DisplayAlerts = 0          # wdAlertsNone
    $app.AutomationSecurity = 3     # msoAutomationSecurityForceDisable (マクロ無効)
    foreach ($f in $wordList) {
      $doc = $null
      try {
        $out = Get-UniquePdfPath $f
        Write-Host "変換中 (Word) : $([IO.Path]::GetFileName($f))"
        # ReadOnly=$true。パスワードにダミーを渡し、保護された文書で入力待ちにならないようにする
        $doc = $app.Documents.Open($f, $false, $true, $false, '-', '-', $false)
        $doc.ExportAsFixedFormat($out, 17)                    # 17 = wdExportFormatPDF
        Write-Host "  -> 出力: $([IO.Path]::GetFileName($out))" -ForegroundColor Green
        $ok++
      } catch {
        Write-Host "  [失敗] $([IO.Path]::GetFileName($f)) : $($_.Exception.Message)" -ForegroundColor Red
        $ng++
      } finally {
        if ($null -ne $doc) { try { $doc.Close($false) } catch {}; Release-Com $doc }
      }
    }
  } catch {
    Write-Host "[エラー] Microsoft Word を起動できませんでした: $($_.Exception.Message)" -ForegroundColor Red
    $ng += $wordList.Count
  } finally {
    if ($null -ne $app) {
      if ($wasRunning) {
        # 利用者の Word はそのまま残し、変えた設定だけ戻す
        try { if ($null -ne $oldAlerts) { $app.DisplayAlerts = $oldAlerts } } catch {}
        try { if ($null -ne $oldSec) { $app.AutomationSecurity = $oldSec } } catch {}
      } else {
        try { $app.Quit($false) } catch {}
      }
      Release-Com $app
    }
  }
}

# ---- Excel ----
if ($excelList.Count -gt 0) {
  $app = $null
  $wasRunning = [bool](Get-Process -Name excel -ErrorAction SilentlyContinue)
  $oldAlerts = $null; $oldSec = $null; $oldLinks = $null
  try {
    Write-Host $(if ($wasRunning) { '起動中の Microsoft Excel を使います…' } else { 'Microsoft Excel を起動しています…' }) -ForegroundColor Gray
    $app = New-Object -ComObject Excel.Application
    if ($wasRunning) {
      try { $oldAlerts = $app.DisplayAlerts } catch {}
      try { $oldSec = $app.AutomationSecurity } catch {}
      try { $oldLinks = $app.AskToUpdateLinks } catch {}
    } else {
      $app.Visible = $false
    }
    $app.DisplayAlerts = $false
    $app.AskToUpdateLinks = $false
    $app.AutomationSecurity = 3     # msoAutomationSecurityForceDisable (マクロ無効)
    foreach ($f in $excelList) {
      $wb = $null
      try {
        $out = Get-UniquePdfPath $f
        Write-Host "変換中 (Excel): $([IO.Path]::GetFileName($f))"
        # UpdateLinks=0, ReadOnly=$true。パスワードにダミーを渡し、入力待ちにならないようにする
        $wb = $app.Workbooks.Open($f, 0, $true, [Type]::Missing, '-', '-', $true)
        $wb.ExportAsFixedFormat(0, $out)                      # 0 = xlTypePDF
        Write-Host "  -> 出力: $([IO.Path]::GetFileName($out))" -ForegroundColor Green
        $ok++
      } catch {
        Write-Host "  [失敗] $([IO.Path]::GetFileName($f)) : $($_.Exception.Message)" -ForegroundColor Red
        $ng++
      } finally {
        if ($null -ne $wb) { try { $wb.Close($false) } catch {}; Release-Com $wb }
      }
    }
  } catch {
    Write-Host "[エラー] Microsoft Excel を起動できませんでした: $($_.Exception.Message)" -ForegroundColor Red
    $ng += $excelList.Count
  } finally {
    if ($null -ne $app) {
      if ($wasRunning) {
        try { if ($null -ne $oldAlerts) { $app.DisplayAlerts = $oldAlerts } } catch {}
        try { if ($null -ne $oldSec) { $app.AutomationSecurity = $oldSec } } catch {}
        try { if ($null -ne $oldLinks) { $app.AskToUpdateLinks = $oldLinks } } catch {}
      } else {
        try { $app.Quit() } catch {}
      }
      Release-Com $app
    }
  }
}

# ---- PowerPoint ----
if ($pptList.Count -gt 0) {
  $app = $null
  # PowerPoint は1つしか起動しない作りなので、開いていれば必ずその画面に繋がる。
  # ここで Quit を呼ぶと、利用者が開いている資料ごと閉じてしまう
  $wasRunning = [bool](Get-Process -Name powerpnt -ErrorAction SilentlyContinue)
  $oldAlerts = $null; $oldSec = $null
  try {
    Write-Host $(if ($wasRunning) { '起動中の Microsoft PowerPoint を使います…' } else { 'Microsoft PowerPoint を起動しています…' }) -ForegroundColor Gray
    $app = New-Object -ComObject PowerPoint.Application
    if ($wasRunning) {
      try { $oldAlerts = $app.DisplayAlerts } catch {}
      try { $oldSec = $app.AutomationSecurity } catch {}
    }
    $app.DisplayAlerts = 1          # ppAlertsNone
    $app.AutomationSecurity = 3     # msoAutomationSecurityForceDisable (マクロ無効)
    foreach ($f in $pptList) {
      $pres = $null
      try {
        $out = Get-UniquePdfPath $f
        Write-Host "変換中 (PPT)  : $([IO.Path]::GetFileName($f))"
        $pres = $app.Presentations.Open($f, -1, 0, 0)         # ReadOnly, WithWindow=$false
        $pres.SaveAs($out, 32)                                # 32 = ppSaveAsPDF
        Write-Host "  -> 出力: $([IO.Path]::GetFileName($out))" -ForegroundColor Green
        $ok++
      } catch {
        Write-Host "  [失敗] $([IO.Path]::GetFileName($f)) : $($_.Exception.Message)" -ForegroundColor Red
        $ng++
      } finally {
        if ($null -ne $pres) { try { $pres.Close() } catch {}; Release-Com $pres }
      }
    }
  } catch {
    Write-Host "[エラー] Microsoft PowerPoint を起動できませんでした: $($_.Exception.Message)" -ForegroundColor Red
    $ng += $pptList.Count
  } finally {
    if ($null -ne $app) {
      if ($wasRunning) {
        try { if ($null -ne $oldAlerts) { $app.DisplayAlerts = $oldAlerts } } catch {}
        try { if ($null -ne $oldSec) { $app.AutomationSecurity = $oldSec } } catch {}
      } else {
        try { $app.Quit() } catch {}
      }
      Release-Com $app
    }
  }
}

[GC]::Collect()
[GC]::WaitForPendingFinalizers()

Write-Host ''
Write-Host ("完了: 成功 {0} 件 / 失敗 {1} 件 / スキップ {2} 件" -f $ok, $ng, $skipped) -ForegroundColor $(if ($ng -gt 0) { 'Yellow' } else { 'Cyan' })
if ($ok -gt 0) {
  Write-Host '生成された PDF を ShibaDiff.html にドラッグ＆ドロップして比較できます。'
}
if ($ng -gt 0) { exit 1 } else { exit 0 }
