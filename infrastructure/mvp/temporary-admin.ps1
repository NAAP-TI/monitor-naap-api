param(
    [string]$CopyPasswordFor
)

$ErrorActionPreference = 'Stop'
$infrastructure = Split-Path -Parent $PSScriptRoot
$directory = Join-Path $infrastructure 'secrets/mvp'

if ($CopyPasswordFor) {
    if ($CopyPasswordFor -cnotmatch '^admin-teste-[a-f0-9]{12}$') {
        throw 'Informe o usuário temporário gerado por este script.'
    }
    $credential = Import-Clixml -LiteralPath (Join-Path $directory "$CopyPasswordFor.clixml")
    Set-Clipboard -Value $credential.GetNetworkCredential().Password
    Write-Output "Senha copiada para a área de transferência de Windows."
    return
}

if ($env:NAAP_PUBLIC_ORIGIN) {
    throw 'O modo de administração de teste exige a stack local sem origem pública.'
}

$previousMode = $env:NAAP_LOCAL_ADMIN_DEMO
try {
    $env:NAAP_LOCAL_ADMIN_DEMO = '1'
    & (Join-Path $PSScriptRoot 'start.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Não foi possível iniciar a stack local.' }

    $username = 'admin-teste-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
    $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)).ToLowerInvariant()
    $credential = [PSCredential]::new($username, (ConvertTo-SecureString $password -AsPlainText -Force))
    $credential | Export-Clixml -LiteralPath (Join-Path $directory "$username.clixml") -NoClobber
    $compose = @(
        'compose', '-p', 'naap-monitor-mvp',
        '-f', (Join-Path $infrastructure 'compose.yaml'),
        '-f', (Join-Path $infrastructure 'compose.mvp.yaml')
    )
    $password | docker @compose run --rm --no-deps -T accounts-admin temporary-admin $username --password-stdin
    if ($LASTEXITCODE -ne 0) { throw 'Não foi possível cadastrar a conta temporária.' }
    Write-Output "Usuário: $username. Validade: 24 horas."
} finally {
    $password = $null
    $env:NAAP_LOCAL_ADMIN_DEMO = $previousMode
}
