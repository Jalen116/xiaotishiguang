param([int]$Port = 8848)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$root = $PSScriptRoot
if (-not $root) { $root = (Get-Location).Path }
$root = [System.IO.Path]::GetFullPath($root)

$mimeMap = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.mjs'  = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.webmanifest' = 'application/manifest+json; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.gif'  = 'image/gif'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.woff' = 'font/woff'
  '.woff2' = 'font/woff2'
  '.ttf'  = 'font/ttf'
  '.pdf'  = 'application/pdf'
  '.txt'  = 'text/plain; charset=utf-8'
  '.csv'  = 'text/csv; charset=utf-8'
  '.bcmap' = 'application/octet-stream'
  '.pfb'  = 'application/octet-stream'
}

function Get-Mime($path) {
  $ext = [System.IO.Path]::GetExtension($path).ToLower()
  if ($mimeMap.ContainsKey($ext)) { return $mimeMap[$ext] }
  return 'application/octet-stream'
}

function Write-JsonResponse($res, $status, $obj) {
  $json = $obj | ConvertTo-Json -Depth 20 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $res.StatusCode = $status
  $res.ContentType = 'application/json; charset=utf-8'
  try { $res.Headers.Add('Cache-Control', 'no-store') } catch {}
  try { $res.Headers['X-Xiaoshi-Server'] = 'ai' } catch {}
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}

# 只允许 https，或本机 / 局域网 http（方便接本地 Ollama）
function Test-AiUpstream([string]$url) {
  $u = $null
  if (-not [Uri]::TryCreate($url, [UriKind]::Absolute, [ref]$u)) { return $false }
  if ($u.Scheme -eq 'https') { return $true }
  if ($u.Scheme -ne 'http') { return $false }
  $h = $u.Host.ToLower()
  if ($h -eq 'localhost' -or $h -eq '127.0.0.1' -or $h -eq '::1') { return $true }
  if ($h -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') { return $true }
  return $false
}

# POST /api/ai：把 OpenAI 兼容请求转发给用户配置的 AI 服务
function Invoke-AiProxy($req, $res) {
  $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
  $body = $reader.ReadToEnd()
  $reader.Close()

  $payload = $null
  try { $payload = $body | ConvertFrom-Json } catch {}
  if (-not $payload -or -not $payload.baseUrl -or -not $payload.model -or -not $payload.messages) {
    Write-JsonResponse $res 400 @{ error = @{ message = '参数不完整：需要 baseUrl、model、messages' } }
    return
  }

  $base = [string]$payload.baseUrl
  if (-not (Test-AiUpstream $base)) {
    Write-JsonResponse $res 400 @{ error = @{ message = '接口地址不被允许（仅支持 https，或本机 / 局域网的 http）' } }
    return
  }

  $url = $base.TrimEnd('/') + '/chat/completions'
  $messages = @()
  foreach ($m in $payload.messages) {
    if (-not $m) { continue }
    $messages += @{ role = [string]$m.role; content = [string]$m.content }
  }
  $up = @{
    model = [string]$payload.model
    messages = $messages
    stream = $false
  }
  if ($null -ne $payload.temperature) { $up.temperature = [double]$payload.temperature }
  if ($null -ne $payload.maxTokens) { $up.max_tokens = [int]$payload.maxTokens }
  $json = $up | ConvertTo-Json -Depth 20 -Compress

  $headers = @{}
  if ($payload.apiKey) { $headers['Authorization'] = 'Bearer ' + [string]$payload.apiKey }

  try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 } catch {}
  $status = 200
  $content = ''
  try {
    $reqParams = @{
      UseBasicParsing = $true
      Uri = $url
      Method = 'Post'
      ContentType = 'application/json; charset=utf-8'
      Body = [System.Text.Encoding]::UTF8.GetBytes($json)
      TimeoutSec = 120
    }
    if ($headers.Count -gt 0) { $reqParams['Headers'] = $headers }
    $resp = Invoke-WebRequest @reqParams
    $status = [int]$resp.StatusCode
    $content = $resp.Content
  } catch {
    $ex = $_.Exception
    $web = $ex
    if ($ex.InnerException) { $web = $ex.InnerException }
    $r = $null
    try { $r = $web.Response } catch {}
    if (-not $r) { try { $r = $ex.Response } catch {} }
    if ($r) {
      try { $status = [int]$r.StatusCode } catch { $status = 502 }
    }
    # PowerShell 5.1 会把错误响应正文放在 ErrorDetails.Message 里
    try {
      if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $content = [string]$_.ErrorDetails.Message }
    } catch {}
    if (-not $content -and $r) {
      try {
        $sr = New-Object System.IO.StreamReader($r.GetResponseStream())
        $content = $sr.ReadToEnd()
        $sr.Close()
      } catch {}
    }
    if (-not $content) {
      if ($status -eq 200) { $status = 502 }
      $content = (@{ error = @{ message = ('连接 AI 服务失败：' + $ex.Message) } } | ConvertTo-Json -Compress)
    }
  }

  $bytes = [System.Text.Encoding]::UTF8.GetBytes($content)
  $res.StatusCode = $status
  $res.ContentType = 'application/json; charset=utf-8'
  try { $res.Headers.Add('Cache-Control', 'no-store') } catch {}
  try { $res.Headers['X-Xiaoshi-Server'] = 'ai' } catch {}
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}

function Test-XiaoshiServer {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri ("http://localhost:{0}/" -f $Port) -TimeoutSec 3
    return ($r.StatusCode -eq 200 -and $r.Content -match '肖题拾光')
  } catch {
    return $false
  }
}

function Open-App {
  $url = "http://localhost:{0}/?launch=1" -f $Port
  if ($env:XIAOSHI_NO_OPEN -eq '1') {
    Write-Host ("   [测试模式] 请手动打开: {0}" -f $url) -ForegroundColor DarkGray
    return
  }
  try {
    Start-Process $url | Out-Null
    return
  } catch {}
  try { Start-Process explorer.exe $url | Out-Null } catch {
    Write-Host ("   请手动在浏览器打开: {0}" -f $url) -ForegroundColor Yellow
  }
}

$listener = $null
$lan = $false
try {
  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add("http://+:$Port/")
  $listener.Start()
  $lan = $true
} catch {
  try { if ($listener) { $listener.Close() } } catch {}
  $listener = $null
  try {
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add("http://localhost:$Port/")
    $listener.Start()
  } catch {
    try { if ($listener) { $listener.Close() } } catch {}
    $listener = $null
  }
}

if (-not $listener) {
  if (Test-XiaoshiServer) {
    Write-Host ""
    Write-Host "  肖题拾光已经在运行，无需重复启动" -ForegroundColor Cyan
    Write-Host ("  正在打开: http://localhost:{0}/" -f $Port) -ForegroundColor Green
    Write-Host "  （如果要重启服务，请先关闭之前的启动窗口）" -ForegroundColor DarkGray
    Open-App
    Start-Sleep -Milliseconds 800
    exit 2
  }
  Write-Host ""
  Write-Host ("  启动失败：端口 {0} 已被其他程序占用" -f $Port) -ForegroundColor Red
  Write-Host "  请关闭占用该端口的程序后重试。" -ForegroundColor Yellow
  Write-Host ("  查看占用：netstat -ano | findstr :{0}" -f $Port) -ForegroundColor DarkGray
  Start-Sleep -Seconds 2
  exit 3
}

Write-Host ""
Write-Host "  ==========================================" -ForegroundColor DarkCyan
Write-Host "   肖题拾光 · 本地服务已启动" -ForegroundColor Cyan
Write-Host "  ==========================================" -ForegroundColor DarkCyan
Write-Host ("   电脑访问: http://localhost:{0}/" -f $Port) -ForegroundColor Green
if ($lan) {
  $ips = @()
  try {
    $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
      Select-Object -ExpandProperty IPAddress
  } catch {}
  if (-not $ips -or $ips.Count -eq 0) {
    try {
      $ips = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
        Where-Object { $_.AddressFamily -eq 'InterNetwork' } |
        ForEach-Object { $_.IPAddressToString }
    } catch {}
  }
  if ($ips) {
    foreach ($ip in $ips) {
      Write-Host ("   手机访问: http://{0}:{1}/" -f $ip, $Port) -ForegroundColor Green
    }
    Write-Host "   （手机需与电脑连接同一个 WiFi）" -ForegroundColor DarkGray
  }
} else {
  Write-Host "   手机访问：请右键「以管理员身份运行」本脚本，开启局域网模式" -ForegroundColor Yellow
}
Write-Host "   按 Ctrl + C 停止服务" -ForegroundColor DarkGray
Write-Host ""

Open-App

while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  $req = $ctx.Request
  $res = $ctx.Response
  try {
    $rawPath = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
    if ([string]::IsNullOrEmpty($rawPath) -or $rawPath -eq '/') { $rawPath = '/index.html' }

    # AI 代理（不缓存、不写入静态目录）
    if ($rawPath -eq '/api/ai/health') {
      Write-JsonResponse $res 200 @{ ok = $true; proxy = $true; server = 'xiaoshi' }
      continue
    }
    if ($rawPath -eq '/api/ai' -and $req.HttpMethod -eq 'POST') {
      Invoke-AiProxy $req $res
      continue
    }
    if ($rawPath -eq '/api/ai') {
      Write-JsonResponse $res 405 @{ error = @{ message = '请使用 POST 请求' } }
      continue
    }

    $rel = $rawPath.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar)
    $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
    $rootWithSep = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar

    if (-not $full.StartsWith($rootWithSep, [System.StringComparison]::OrdinalIgnoreCase)) {
      $res.StatusCode = 403
      $bytes = [System.Text.Encoding]::UTF8.GetBytes('403 Forbidden')
    } elseif (Test-Path -LiteralPath $full -PathType Leaf) {
      $bytes = [System.IO.File]::ReadAllBytes($full)
      $res.StatusCode = 200
      $res.ContentType = Get-Mime $full
      $res.Headers.Add('Cache-Control', 'no-cache, no-store, must-revalidate')
    } else {
      $res.StatusCode = 404
      $bytes = [System.Text.Encoding]::UTF8.GetBytes('404 Not Found: ' + $rawPath)
      $res.ContentType = 'text/plain; charset=utf-8'
    }
    try { $res.Headers['X-Xiaoshi-Server'] = '1' } catch {}
    $res.ContentLength64 = $bytes.Length
    if ($req.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
  } catch {
    try { $res.StatusCode = 500 } catch {}
  } finally {
    try { $res.Close() } catch {}
  }
}

try { $listener.Stop() } catch {}
