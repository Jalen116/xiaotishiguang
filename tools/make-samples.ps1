# 生成示例题库（xlsx / docx / txt）
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$outDir = Join-Path $PSScriptRoot '..\题库样例'
$outDir = [System.IO.Path]::GetFullPath($outDir)
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function XmlEscape([string]$s) {
  if ($null -eq $s) { return '' }
  return [System.Security.SecurityElement]::Escape($s)
}

function New-ZipFile([string]$path, [hashtable]$files) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::Create)
  $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
  foreach ($name in $files.Keys) {
    $entry = $zip.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
    $stream = $entry.Open()
    $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$files[$name])
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Close()
  }
  $zip.Dispose()
  $fs.Close()
}

$questions = @(
  @{ stem = '“温故而知新”这句话出自下列哪部典籍？'; A='《论语》'; B='《孟子》'; C='《大学》'; D='《中庸》'; ans='A'; exp='“温故而知新，可以为师矣”出自《论语·为政》。'; type='单选题' },
  @{ stem = '下列关于“刻意练习”的说法，正确的有（ ）。'; A='需要明确而具体的目标'; B='需要走出舒适区'; C='需要及时获得反馈'; D='练习时间越长效果一定越好'; ans='ABC'; exp='刻意练习强调目标、专注、走出舒适区与及时反馈，单纯堆时间并不保证效果。'; type='多选题' },
  @{ stem = '艾宾浩斯遗忘曲线表明，遗忘的进程是先快后慢。'; A='正确'; B='错误'; C=''; D=''; ans='A'; exp='遗忘在学习后立即开始，最初速度很快，之后逐渐减慢。'; type='判断题' },
  @{ stem = '番茄工作法中，一个标准“番茄钟”的专注时长通常是（ ）。'; A='15 分钟'; B='25 分钟'; C='45 分钟'; D='60 分钟'; ans='B'; exp='标准做法是专注 25 分钟，休息 5 分钟。'; type='单选题' },
  @{ stem = '下列哪些做法有助于提高复习效率？（ ）'; A='间隔重复'; B='主动回忆'; C='只反复阅读'; D='建立知识联系'; ans='ABD'; exp='间隔重复、主动回忆、建立联系都是高效策略；只阅读容易产生熟悉感错觉。'; type='多选题' },
  @{ stem = '“费曼学习法”的核心是向别人讲解知识，以检验自己是否真正理解。'; A='正确'; B='错误'; C=''; D=''; ans='A'; exp='讲不清楚的地方就是理解薄弱点，需要回头重新学习。'; type='判断题' },
  @{ stem = '在刷题过程中，建立错题本的主要作用是（ ）。'; A='增加做题数量'; B='记录并针对性弥补知识漏洞'; C='代替全部复习'; D='提高书写速度'; ans='B'; exp='错题本的价值在于定位错误原因、归纳同类问题并定期重做。'; type='单选题' },
  @{ stem = '关于“主动回忆”，下列说法正确的是（ ）。'; A='合上书本尝试回忆，比重复阅读更有效'; B='只有在考试前才需要使用'; C='回忆失败说明之前的学习完全无效'; D='主动回忆只适用于记忆类学科'; ans='A'; exp='提取练习能强化记忆痕迹，通常比被动重复阅读更有效。'; type='单选题' },
  @{ stem = '长时间学习后适当休息，有助于巩固记忆。'; A='正确'; B='错误'; C=''; D=''; ans='A'; exp='休息尤其是睡眠，对记忆巩固有重要作用。'; type='判断题' },
  @{ stem = '下列属于“元认知”范畴的是（ ）。'; A='记住一个单词的拼写'; B='计划、监控和评价自己的学习过程'; C='快速计算一道数学题'; D='模仿老师的解题步骤'; ans='B'; exp='元认知是“对认知的认知”，核心是对学习过程的计划、监控与调节。'; type='单选题' },
  @{ stem = '做选择题时，如果不确定答案，比较合理的策略是（ ）。'; A='直接放弃，不填写'; B='先排除明显错误的选项，再结合知识判断'; C='每次都选同一个字母'; D='反复修改直到考试结束'; ans='B'; exp='排除法能降低干扰、提高命中率。'; type='单选题' },
  @{ stem = '下列属于“主动学习”方式的有（ ）。'; A='与同学讨论问题'; B='动手做实验'; C='被动听讲不做笔记'; D='把知识讲给别人听'; ans='ABD'; exp='讨论、实践和教授他人都会促使大脑主动加工信息。'; type='多选题' },
  @{ stem = '根据间隔重复原理，复习的最佳时机是（ ）。'; A='等到完全忘记再复习'; B='在学习后逐渐拉长间隔进行复习'; C='一次性连续复习十遍'; D='只在考试前一天复习'; ans='B'; exp='在遗忘发生前安排复习，并逐渐拉长间隔，记忆保持更牢。'; type='单选题' },
  @{ stem = '学习时间越长，学习效果就一定越好。'; A='正确'; B='错误'; C=''; D=''; ans='B'; exp='学习效果取决于专注度、方法和反馈，单纯延长时长可能因疲劳而下降。'; type='判断题' },
  @{ stem = '“间隔重复”的核心思想是（ ）。'; A='把复习分散到不同时间点'; B='每天固定学习 10 小时'; C='只看不练'; D='考前突击'; ans='A'; exp='间隔重复利用遗忘规律，把复习分散安排，提高长期记忆效果。'; type='单选题' },
  @{ stem = '记忆按保持时间可分为感觉记忆、短时记忆和______。'; A=''; B=''; C=''; D=''; ans='长时记忆'; exp='感觉记忆、短时记忆和长时记忆是记忆的三个阶段。'; type='填空题' }
)

# ---------------- XLSX ----------------
$headers = @('题目', 'A', 'B', 'C', 'D', '答案', '解析', '题型')
$colNames = @('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H')
$rowsXml = New-Object System.Text.StringBuilder
[void]$rowsXml.Append('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')
[void]$rowsXml.Append('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>')

function Add-Row($sb, [int]$rowIndex, [string[]]$values) {
  [void]$sb.Append('<row r="' + $rowIndex + '">')
  for ($c = 0; $c -lt $values.Length; $c++) {
    $ref = $colNames[$c] + $rowIndex
    [void]$sb.Append('<c r="' + $ref + '" t="inlineStr"><is><t xml:space="preserve">' + (XmlEscape $values[$c]) + '</t></is></c>')
  }
  [void]$sb.Append('</row>')
}

Add-Row $rowsXml 1 $headers
for ($i = 0; $i -lt $questions.Count; $i++) {
  $q = $questions[$i]
  Add-Row $rowsXml ($i + 2) @($q.stem, $q.A, $q.B, $q.C, $q.D, $q.ans, $q.exp, $q.type)
}
[void]$rowsXml.Append('</sheetData></worksheet>')

$xlsxFiles = @{
  '[Content_Types].xml' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'
  '_rels/.rels' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
  'xl/workbook.xml' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="示例题库" sheetId="1" r:id="rId1"/></sheets></workbook>'
  'xl/_rels/workbook.xml.rels' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
  'xl/worksheets/sheet1.xml' = $rowsXml.ToString()
  'xl/styles.xml' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>'
}
New-ZipFile (Join-Path $outDir '示例题库.xlsx') $xlsxFiles

# ---------------- DOCX ----------------
function New-DocxBody([string[]]$lines) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')
  [void]$sb.Append('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>')
  foreach ($line in $lines) {
    if ([string]::IsNullOrEmpty($line)) {
      [void]$sb.Append('<w:p/>')
    } else {
      [void]$sb.Append('<w:p><w:r><w:t xml:space="preserve">' + (XmlEscape $line) + '</w:t></w:r></w:p>')
    }
  }
  [void]$sb.Append('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>')
  [void]$sb.Append('</w:body></w:document>')
  return $sb.ToString()
}

$docLines = @('肖题拾光 · 示例题库（Word 文本格式）', '')
$sections = @(
  @{ name = '一、单项选择题'; type = '单选题' },
  @{ name = '二、多项选择题'; type = '多选题' },
  @{ name = '三、判断题'; type = '判断题' },
  @{ name = '四、填空题'; type = '填空题' }
)
$n = 1
foreach ($sec in $sections) {
  $docLines += $sec.name
  $docLines += ''
  foreach ($q in $questions) {
    if ($q.type -ne $sec.type) { continue }
    $docLines += "$n. $($q.stem)"
    if ($sec.type -eq '填空题') {
      $docLines += "答案：$($q.ans)"
    } else {
      foreach ($k in @('A', 'B', 'C', 'D')) {
        if ($q.$k) { $docLines += "$k. $($q.$k)" }
      }
      $docLines += "答案：$($q.ans)"
    }
    $docLines += "解析：$($q.exp)"
    $docLines += ''
    $n++
  }
}
$docxFiles = @{
  '[Content_Types].xml' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'
  '_rels/.rels' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  'word/document.xml' = (New-DocxBody $docLines)
  'word/_rels/document.xml.rels' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
  'word/styles.xml' = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults/></w:styles>'
}
New-ZipFile (Join-Path $outDir '示例题库.docx') $docxFiles

# ---------------- TXT ----------------
$txt = New-Object System.Text.StringBuilder
[void]$txt.AppendLine('肖题拾光 · 示例题库（TXT 格式）')
[void]$txt.AppendLine('')
$n = 1
foreach ($sec in $sections) {
  [void]$txt.AppendLine($sec.name)
  [void]$txt.AppendLine('')
  foreach ($q in $questions) {
    if ($q.type -ne $sec.type) { continue }
    [void]$txt.AppendLine("$n. $($q.stem)")
    if ($sec.type -eq '填空题') {
      [void]$txt.AppendLine("答案：$($q.ans)")
    } else {
      foreach ($k in @('A', 'B', 'C', 'D')) {
        if ($q.$k) { [void]$txt.AppendLine("$k. $($q.$k)") }
      }
      [void]$txt.AppendLine("答案：$($q.ans)")
    }
    [void]$txt.AppendLine("解析：$($q.exp)")
    [void]$txt.AppendLine('')
    $n++
  }
}
[System.IO.File]::WriteAllText((Join-Path $outDir '示例题库.txt'), $txt.ToString(), (New-Object System.Text.UTF8Encoding($true)))

Get-ChildItem -LiteralPath $outDir | Select-Object Name, Length | Format-Table -AutoSize
