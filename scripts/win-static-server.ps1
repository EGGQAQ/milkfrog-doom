param(
    [string]$Root = "",
    [int]$StartPort = 8080
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($Root)) { $Root = Join-Path (Split-Path -Parent $PSScriptRoot) "website" }
$Root = [System.IO.Path]::GetFullPath($Root)
if (-not (Test-Path $Root)) {
    Write-Host "[错误] 找不到站点目录: $Root" -ForegroundColor Red
    exit 1
}

$mimeTypes = @{
    ".html"        = "text/html; charset=utf-8"
    ".htm"         = "text/html; charset=utf-8"
    ".js"          = "application/javascript; charset=utf-8"
    ".mjs"         = "application/javascript; charset=utf-8"
    ".css"         = "text/css; charset=utf-8"
    ".json"        = "application/json; charset=utf-8"
    ".webmanifest" = "application/manifest+json; charset=utf-8"
    ".wasm"        = "application/wasm"
    ".png"         = "image/png"
    ".jpg"         = "image/jpeg"
    ".jpeg"        = "image/jpeg"
    ".gif"         = "image/gif"
    ".svg"         = "image/svg+xml"
    ".ico"         = "image/x-icon"
    ".webp"        = "image/webp"
    ".mp3"         = "audio/mpeg"
    ".ogg"         = "audio/ogg"
    ".wav"         = "audio/wav"
    ".wad"         = "application/octet-stream"
    ".txt"         = "text/plain; charset=utf-8"
    ".md"          = "text/markdown; charset=utf-8"
}

$listener = $null
$port = $StartPort
for ($p = $StartPort; $p -lt ($StartPort + 20); $p++) {
    try {
        $tryListener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $tryListener.Start()
        $listener = $tryListener
        $port = $p
        break
    } catch {
        continue
    }
}

if ($null -eq $listener) {
    Write-Host "[错误] 端口 $StartPort-$($StartPort + 19) 均被占用，请关闭占用程序后重试。" -ForegroundColor Red
    exit 1
}

$url = "http://localhost:$port/"
Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "  Web-DOOM HD 本地服务已启动（零依赖内置引擎）" -ForegroundColor Green
Write-Host "  访问地址: $url" -ForegroundColor Yellow
Write-Host "  游戏运行期间请保持本窗口开启，关闭窗口即停止服务。" -ForegroundColor Gray
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

if (-not $env:WDOOM_NO_BROWSER) {
    Start-Process $url
}

function Send-Response {
    param($Stream, [int]$Code, [string]$Reason, [string]$ContentType, [byte[]]$Body, [bool]$HeadOnly)
    $header = "HTTP/1.1 $Code $Reason`r`n" +
              "Content-Type: $ContentType`r`n" +
              "Content-Length: $($Body.Length)`r`n" +
              "Cache-Control: no-cache`r`n" +
              "Connection: close`r`n`r`n"
    $hBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $Stream.Write($hBytes, 0, $hBytes.Length)
    if (-not $HeadOnly -and $Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 5000
            $client.SendTimeout    = 15000
            $stream = $client.GetStream()
            $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
            $reqLine = $reader.ReadLine()
            if ([string]::IsNullOrWhiteSpace($reqLine)) { continue }
            # Drain remaining request headers
            while ($true) {
                $hl = $reader.ReadLine()
                if ([string]::IsNullOrEmpty($hl)) { break }
            }

            $parts = $reqLine.Split(' ')
            if ($parts.Length -lt 2) { continue }
            $method  = $parts[0].ToUpperInvariant()
            $rawPath = $parts[1]
            $qIdx    = $rawPath.IndexOf('?')
            if ($qIdx -ge 0) { $rawPath = $rawPath.Substring(0, $qIdx) }
            $relPath = [System.Uri]::UnescapeDataString($rawPath).TrimStart('/')
            if ([string]::IsNullOrEmpty($relPath)) { $relPath = "index.html" }

            $fullPath = [System.IO.Path]::GetFullPath((Join-Path $Root ($relPath -replace '/', '\')))
            if (-not $fullPath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
                Send-Response $stream 403 "Forbidden" "text/plain" ([System.Text.Encoding]::UTF8.GetBytes("Forbidden")) ($method -eq "HEAD")
                continue
            }
            if (Test-Path $fullPath -PathType Container) {
                $fullPath = Join-Path $fullPath "index.html"
            }
            if (-not (Test-Path $fullPath -PathType Leaf)) {
                Send-Response $stream 404 "Not Found" "text/plain" ([System.Text.Encoding]::UTF8.GetBytes("Not Found")) ($method -eq "HEAD")
                continue
            }

            $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
            $ct  = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
            $bytes = [System.IO.File]::ReadAllBytes($fullPath)
            Send-Response $stream 200 "OK" $ct $bytes ($method -eq "HEAD")
        } catch {
            # Ignore client abort / broken pipe
        } finally {
            $client.Close()
        }
    }
} finally {
    $listener.Stop()
}
