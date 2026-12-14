param([switch]$LivePncp)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$testProject = "naap-auth-check-$([guid]::NewGuid().ToString('N'))"
$testDir = Join-Path (Join-Path $root 'secrets') $testProject
$testImage = "$($testProject):local"
$paths = @()
$compose = @('compose', '-p', $testProject, '-f', (Join-Path $root 'compose.yaml'), '-f', (Join-Path $root 'compose.mvp.yaml'))
$verifyCompose = $compose + @('-f', (Join-Path $PSScriptRoot 'compose.verify.yaml'))
$environment = @{
    NAAP_SECRET_DIR = $env:NAAP_SECRET_DIR
    NAAP_HTTP_PORT = $env:NAAP_HTTP_PORT
    NAAP_PUBLIC_ORIGIN = $env:NAAP_PUBLIC_ORIGIN
    NAAP_TUNNEL_ORIGIN = $env:NAAP_TUNNEL_ORIGIN
    NAAP_LOCAL_ADMIN_DEMO = $env:NAAP_LOCAL_ADMIN_DEMO
    NAAP_APP_IMAGE = $env:NAAP_APP_IMAGE
    NAAP_NOTIFIER = $env:NAAP_NOTIFIER
}
$dockerStarted = $false

try {
    [IO.Directory]::CreateDirectory($testDir) | Out-Null
    foreach ($name in 'postgres_password', 'mvp_db_password', 'auth_db_password') {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $path = Join-Path $testDir $name
        [IO.File]::WriteAllText($path, [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant())
        $paths += $path
    }
    # Pastas montadas pelo compose (canais de notificação e chave da IA): criadas vazias para o Docker
    # não criá-las como root, o que impediria a limpeza no fim.
    $mountDirs = @('notifications', 'ia') | ForEach-Object { Join-Path $testDir $_ }
    foreach ($dir in $mountDirs) { [IO.Directory]::CreateDirectory($dir) | Out-Null }

    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    try { $port = $listener.LocalEndpoint.Port } finally { $listener.Stop() }
    $env:NAAP_SECRET_DIR = $testDir
    $env:NAAP_HTTP_PORT = "$port"
    $env:NAAP_PUBLIC_ORIGIN = ''
    $env:NAAP_TUNNEL_ORIGIN = 'https://monitor.example.invalid'
    $env:NAAP_LOCAL_ADMIN_DEMO = '1'
    $env:NAAP_APP_IMAGE = $testImage
    $env:NAAP_NOTIFIER = '0'

    $existing = @(docker ps -aq --filter "label=com.docker.compose.project=$testProject")
    if ($LASTEXITCODE -ne 0 -or $existing.Count -gt 0) { throw 'Não foi possível confirmar o projeto de teste exclusivo.' }
    $volumes = @(docker volume ls -q --filter "label=com.docker.compose.project=$testProject")
    if ($LASTEXITCODE -ne 0 -or $volumes.Count -gt 0) { throw 'Volume de teste preexistente.' }
    $images = @(docker image ls -q $testImage)
    if ($LASTEXITCODE -ne 0 -or $images.Count -gt 0) { throw 'Imagem de teste preexistente.' }
    $dockerStarted = $true
    docker @compose up -d --build --wait --wait-timeout 120 mvp
    if ($LASTEXITCODE -ne 0) { throw 'A stack de teste falhou ao iniciar.' }

    Get-Content -LiteralPath (Join-Path $PSScriptRoot 'verify_http.py') -Raw -Encoding UTF8 |
        docker @verifyCompose run --rm --no-deps -T --entrypoint python accounts-admin -
    if ($LASTEXITCODE -ne 0) { throw 'O teste HTTP da Sprint 4 falhou.' }

    Get-Content -LiteralPath (Join-Path $PSScriptRoot 'verify_collector.py') -Raw -Encoding UTF8 |
        docker @compose run --rm --no-deps -T --entrypoint python accounts-admin -
    if ($LASTEXITCODE -ne 0) { throw 'O teste do coletor com fixture falhou.' }
    if ($LivePncp) {
        Get-Content -LiteralPath (Join-Path $PSScriptRoot 'verify_collector.py') -Raw -Encoding UTF8 |
            docker @compose run --rm --no-deps -T --entrypoint python collector - --live
        if ($LASTEXITCODE -ne 0) { throw 'O teste do coletor com o PNCP real falhou.' }
    }
} finally {
    try {
        if ($dockerStarted) {
            docker @compose down --volumes
            if ($LASTEXITCODE -ne 0) { throw "Falha na limpeza do projeto descartável $testProject." }
            if (@(docker image ls -q $testImage).Count -gt 0) {
                docker image rm $testImage
                if ($LASTEXITCODE -ne 0) { throw "Falha na limpeza da imagem descartável $testImage." }
            }
        }
        foreach ($path in $paths) { Remove-Item -LiteralPath $path }
        foreach ($dir in @($mountDirs)) {
            if ($dir -and (Test-Path -LiteralPath $dir)) { [IO.Directory]::Delete($dir, $false) }
        }
        if (Test-Path -LiteralPath $testDir) { [IO.Directory]::Delete($testDir, $false) }
    } finally {
        foreach ($name in $environment.Keys) {
            [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
        }
    }
}
