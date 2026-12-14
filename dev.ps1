<#
  NAAP Monitor · ambiente local (Windows PowerShell 5.1 ou PowerShell 7, Docker Desktop em modo Linux)

  .\dev.ps1            sobe banco + API + interface em http://127.0.0.1:8010 e cria contas de demonstração
  .\dev.ps1 front      interface com recarga automática em http://localhost:5173 (exige Node 20+ e a API no ar)
  .\dev.ps1 logs       acompanha os logs da API
  .\dev.ps1 down       para os contêineres (os dados ficam guardados)
  .\dev.ps1 reset      apaga o banco local e recomeça do zero
#>
[CmdletBinding()]
param([ValidateSet('up', 'front', 'logs', 'down', 'reset')][string]$Action = 'up')

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$infra = Join-Path $root 'infrastructure'
$secrets = Join-Path $infra 'secrets/mvp'
$port = if ($env:NAAP_HTTP_PORT) { $env:NAAP_HTTP_PORT } else { '8010' }
$compose = @('compose', '--project-name', 'naap-monitor-mvp',
    '-f', (Join-Path $infra 'compose.yaml'), '-f', (Join-Path $infra 'compose.mvp.yaml'))

function New-Secret([int]$Bytes = 32) {
    $buffer = New-Object byte[] $Bytes
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buffer) } finally { $rng.Dispose() }
    [BitConverter]::ToString($buffer).Replace('-', '').ToLowerInvariant()
}

function Get-Secret([string]$Name, [int]$Bytes = 32) {
    $path = Join-Path $secrets $Name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        [IO.Directory]::CreateDirectory($secrets) | Out-Null
        [IO.File]::WriteAllText($path, (New-Secret $Bytes), (New-Object Text.ASCIIEncoding))
    }
    (Get-Content -LiteralPath $path -Raw).Trim()
}

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Falha em: docker $($args -join ' ')" }
}

function Assert-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw 'Docker não encontrado. Instale o Docker Desktop e abra-o antes de continuar.'
    }
    $os = & docker info --format '{{.OSType}}' 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'O Docker Desktop não está em execução. Abra-o e tente de novo.' }
    if ($os -ne 'linux') { throw 'O Docker Desktop precisa estar em modo Linux (Switch to Linux containers).' }
}

switch ($Action) {
    'up' {
        Assert-Docker
        foreach ($name in 'postgres_password', 'mvp_db_password', 'auth_db_password') { Get-Secret $name | Out-Null }
        # Credenciais dos canais de notificação (opcionais): email.json, telegram.json, slack.json, whatsapp.json.
        [IO.Directory]::CreateDirectory((Join-Path $secrets 'notifications')) | Out-Null
        # Chave da API da Claude para a análise de balanços (opcional): ia/anthropic_api_key.
        [IO.Directory]::CreateDirectory((Join-Path $secrets 'ia')) | Out-Null
        $demo = Get-Secret 'demo_password' 10
        Write-Host 'Construindo e iniciando (a primeira vez leva alguns minutos)...' -ForegroundColor Cyan
        Invoke-Docker @compose up -d --build --wait --wait-timeout 180 mvp
        $demo | & docker @compose run --rm --no-deps -T --entrypoint python accounts-admin -m backend.mvp.demo
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao criar as contas de demonstração.' }
        Write-Host ''
        Write-Host "NAAP Monitor no ar: http://127.0.0.1:$port/" -ForegroundColor Green
        Write-Host "Contas (senha $demo):"
        Write-Host '  admin.demo     administrador geral'
        Write-Host '  lider.demo     contador-líder'
        Write-Host '  contador.demo  contador'
    }
    'front' {
        if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Instale o Node.js 20 ou superior.' }
        Push-Location (Join-Path $root 'frontend')
        try {
            if (-not (Test-Path 'node_modules')) { & npm ci --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm ci falhou.' } }
            Write-Host 'Interface em http://localhost:5173/ (a API continua em 8010; rode .\dev.ps1 antes).' -ForegroundColor Green
            & npm run dev
        } finally { Pop-Location }
    }
    'logs' { Assert-Docker; & docker @compose logs -f --tail 100 mvp }
    'down' { Assert-Docker; Invoke-Docker @compose down }
    'reset' {
        Assert-Docker
        $answer = Read-Host 'Isso apaga TODOS os dados do banco local. Digite APAGAR para confirmar'
        if ($answer -cne 'APAGAR') { Write-Host 'Nada foi alterado.'; return }
        Invoke-Docker @compose down --volumes
        Write-Host 'Banco local apagado. Rode .\dev.ps1 para recriar.' -ForegroundColor Yellow
    }
}
