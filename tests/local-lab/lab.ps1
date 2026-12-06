#Requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateSet('Start', 'Stop', 'Collect')][string]$Action = 'Start',
    [ValidateSet('aurora', 'vale')][string]$Group = 'aurora',
    [ValidatePattern('^\d{4}-\d{2}-\d{2}$')][string]$Day = '2026-12-01',
    [switch]$Replay
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$infra = Join-Path $root 'infrastructure'
$secretDir = Join-Path $infra 'secrets/local-lab'
$context = 'desktop-linux'
$endpoint = docker context inspect $context --format '{{.Endpoints.docker.Host}}'
if ($LASTEXITCODE -ne 0 -or $endpoint -ne 'npipe:////./pipe/dockerDesktopLinuxEngine') {
    throw 'O laboratório usa o Docker Desktop local em modo Linux no Windows.'
}

$compose = @('--context', $context, 'compose', '--project-name', 'naap-monitor-lab',
    '-f', (Join-Path $infra 'compose.yaml'), '-f', (Join-Path $infra 'compose.mvp.yaml'),
    '-f', (Join-Path $PSScriptRoot 'compose.yaml'))

switch ($Action) {
    'Start' {
        [IO.Directory]::CreateDirectory($secretDir) | Out-Null
        foreach ($name in 'postgres_password', 'mvp_db_password', 'auth_db_password', 'fixture_password') {
            $path = Join-Path $secretDir $name
            if (Test-Path -LiteralPath $path -PathType Leaf) { continue }
            $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)).ToLowerInvariant()
            $file = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
            try { $file.Write([Text.Encoding]::ASCII.GetBytes($secret)) } finally { $file.Dispose() }
        }
        docker @compose up -d --build --wait --wait-timeout 120 gateway
        if ($LASTEXITCODE -ne 0) { throw 'O laboratório não iniciou.' }
        docker @compose run --rm --no-deps -T accounts-admin
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao carregar o cenário fictício.' }
        Write-Output 'Portal: http://naap-lab.localhost:8210/'
        Write-Output 'Prévia da liderança: http://naap-fixtures.localhost:8211/#lider/equipe'
        Write-Output "Arquivo da senha fictícia: $(Join-Path $secretDir 'fixture_password')"
    }
    'Stop' {
        docker @compose stop gateway mvp fixtures postgres
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao parar o laboratório.' }
    }
    'Collect' {
        $options = @()
        if ($Replay) { $options += '--replay' }
        docker @compose run --rm --no-deps -T collector $Group $Day @options
        exit $LASTEXITCODE
    }
}
