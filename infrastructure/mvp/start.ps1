$ErrorActionPreference = 'Stop'
$infrastructure = Split-Path -Parent $PSScriptRoot
$directory = Join-Path $infrastructure 'secrets/mvp'
[IO.Directory]::CreateDirectory($directory) | Out-Null

foreach ($name in 'postgres_password', 'mvp_db_password', 'auth_db_password') {
    $path = Join-Path $directory $name
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        continue
    }
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    $secret = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    $file = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try {
        $encoded = [Text.Encoding]::ASCII.GetBytes($secret)
        $file.Write($encoded, 0, $encoded.Length)
    } finally {
        $file.Dispose()
    }
}

$compose = @(
    'compose', '--project-name', 'naap-monitor-mvp',
    '-f', (Join-Path $infrastructure 'compose.yaml'),
    '-f', (Join-Path $infrastructure 'compose.mvp.yaml')
)
docker @compose config --quiet
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
docker @compose up -d --build --wait --wait-timeout 120 mvp
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$port = if ($env:NAAP_HTTP_PORT) { $env:NAAP_HTTP_PORT } else { '8010' }
Write-Output "NAAP Monitor disponível em http://127.0.0.1:$port/minhas-carteiras"
