# 生成用于测试 OCR 的“扫描版”PDF（图片型，无文字层）
$PageCount = 2
$OutName = '扫描版-测试.pdf'
if ($args.Count -ge 1) { $PageCount = [int]$args[0] }
if ($args.Count -ge 2) { $OutName = [string]$args[1] }
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\题库样例'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$tmp = Join-Path $env:TEMP 'xiaoshi-ocr-sample'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

function New-PageImage([string]$path, [scriptblock]$draw) {
  $bmp = New-Object System.Drawing.Bitmap 1240, 1754
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.Clear([System.Drawing.Color]::White)
  & $draw $g
  $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $bmp.Dispose()
}

$fontTitle = New-Object System.Drawing.Font('Microsoft YaHei', 22, [System.Drawing.FontStyle]::Bold)
$fontBody = New-Object System.Drawing.Font('Microsoft YaHei', 16)
$fontSmall = New-Object System.Drawing.Font('Microsoft YaHei', 14)
$brush = [System.Drawing.Brushes]::Black

New-PageImage (Join-Path $tmp 'p1.jpg') {
  param($g)
  $g.DrawString('中国近现代史 单项选择题（测试卷）', $fontTitle, $brush, 80, 70)
  $lines = @(
    '1. 鸦片战争爆发于哪一年？',
    'A. 1839 年    B. 1840 年    C. 1842 年    D. 1851 年',
    '答案：B',
    '解析：1840 年英国发动鸦片战争，是中国近代史的开端。',
    '',
    '2. 洋务运动的口号是？',
    'A. 自强、求富    B. 民主、科学    C. 变法、维新    D. 扶清灭洋',
    '答案：A',
    '解析：洋务派以“自强”“求富”为口号，创办近代军事和民用工业。',
    '',
    '3. 辛亥革命爆发于哪一年？',
    'A. 1898 年    B. 1901 年    C. 1911 年    D. 1919 年',
    '答案：C',
    '解析：1911 年武昌起义爆发，史称辛亥革命。',
    '',
    '4. 新文化运动的主要阵地是？',
    'A. 《时务报》    B. 《民报》    C. 《新青年》    D. 《申报》',
    '答案：C',
    '解析：《新青年》是新文化运动的主要阵地，提倡民主与科学。'
  )
  $y = 150
  foreach ($line in $lines) {
    $g.DrawString($line, $fontBody, $brush, 80, $y)
    $y += 62
  }
}

New-PageImage (Join-Path $tmp 'p2.jpg') {
  param($g)
  $g.DrawString('知识点自测表', $fontTitle, $brush, 80, 60)
  $x = @(80, 330, 500, 670, 840, 1010)
  $headers = @('题目', 'A', 'B', 'C', 'D', '答案')
  $rows = @(
    @('五四运动爆发年份', '1915 年', '1919 年', '1921 年', '1927 年', 'B'),
    @('中国共产党成立年份', '1919 年', '1921 年', '1927 年', '1935 年', 'B'),
    @('遵义会议召开年份', '1927 年', '1931 年', '1935 年', '1945 年', 'C'),
    @('抗日战争全面爆发标志', '九一八事变', '七七事变', '西安事变', '皖南事变', 'B')
  )
  $y = 140
  for ($c = 0; $c -lt $headers.Length; $c++) {
    $g.DrawString($headers[$c], $fontBody, $brush, $x[$c], $y)
  }
  $y += 55
  foreach ($row in $rows) {
    for ($c = 0; $c -lt $row.Length; $c++) {
      $g.DrawString($row[$c], $fontSmall, $brush, $x[$c], $y)
    }
    $y += 60
  }
  $g.DrawString('提示：本页为表格版式，用于测试 OCR 表格还原。', $fontSmall, $brush, 80, $y + 40)
}

$baseJpgs = @((Join-Path $tmp 'p1.jpg'), (Join-Path $tmp 'p2.jpg'))
$jpgs = @()
for ($i = 0; $i -lt [Math]::Max(1, $PageCount); $i++) {
  $jpgs += $baseJpgs[$i % $baseJpgs.Count]
}

# 组装最小 PDF
$ms = New-Object System.IO.MemoryStream
$ascii = [System.Text.Encoding]::ASCII
function Write-Ascii([string]$s) {
  $b = $ascii.GetBytes($s)
  $ms.Write($b, 0, $b.Length)
}
function Write-Bytes([byte[]]$b) {
  $ms.Write($b, 0, $b.Length)
}

Write-Ascii "%PDF-1.4`n%âãÏÓ`n"

$n = $jpgs.Count
$objCount = 2 + $n * 3
$offsets = New-Object long[] ($objCount + 1)

function Begin-Obj([int]$id) {
  $offsets[$id] = $ms.Position
  Write-Ascii "$id 0 obj`n"
}
function End-Obj() { Write-Ascii "endobj`n" }

# 1 catalog
Begin-Obj 1
Write-Ascii "<< /Type /Catalog /Pages 2 0 R >>`n"
End-Obj

# 2 pages
Begin-Obj 2
$kids = (1..$n | ForEach-Object { "$(2 + ($_ - 1) * 3 + 1) 0 R" }) -join ' '
Write-Ascii "<< /Type /Pages /Kids [$kids] /Count $n >>`n"
End-Obj

for ($i = 0; $i -lt $n; $i++) {
  $pageId = 3 + $i * 3
  $imgId = 4 + $i * 3
  $contentId = 5 + $i * 3
  $jpeg = [System.IO.File]::ReadAllBytes($jpgs[$i])

  Begin-Obj $pageId
  Write-Ascii "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 $imgId 0 R >> >> /Contents $contentId 0 R >>`n"
  End-Obj

  Begin-Obj $imgId
  Write-Ascii "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length $($jpeg.Length) >>`nstream`n"
  Write-Bytes $jpeg
  Write-Ascii "`nendstream`n"
  End-Obj

  $content = "q`n595.28 0 0 841.89 0 0 cm`n/Im0 Do`nQ`n"
  $contentBytes = $ascii.GetBytes($content)
  Begin-Obj $contentId
  Write-Ascii "<< /Length $($contentBytes.Length) >>`nstream`n"
  Write-Bytes $contentBytes
  Write-Ascii "endstream`n"
  End-Obj
}

$xrefPos = $ms.Position
Write-Ascii "xref`n0 $($objCount + 1)`n"
Write-Ascii "0000000000 65535 f `n"
for ($id = 1; $id -le $objCount; $id++) {
  Write-Ascii ("{0:D10} 00000 n `n" -f $offsets[$id])
}
Write-Ascii "trailer`n<< /Size $($objCount + 1) /Root 1 0 R >>`nstartxref`n$xrefPos`n%%EOF`n"

$outPath = Join-Path $outDir $OutName
[System.IO.File]::WriteAllBytes($outPath, $ms.ToArray())
$ms.Dispose()

Write-Output "OK $outPath $([math]::Round((Get-Item $outPath).Length / 1MB, 2)) MB"
