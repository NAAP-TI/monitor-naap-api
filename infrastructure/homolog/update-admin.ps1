#Requires -Version 7.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Server)

$ErrorActionPreference = 'Stop'
if ($Server -cnotmatch '\A[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*\z') {
    throw 'Use usuario@host como destino SSH.'
}
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$previous = Get-Location
$archive = Join-Path ([IO.Path]::GetTempPath()) "naap-gestao-$([guid]::NewGuid().ToString('N')).tar.gz"
try {
    Set-Location -LiteralPath $root
    $files = @(git ls-files -- .dockerignore backend/mvp frontend/mvp infrastructure/database/migrate.sql `
        infrastructure/database/migrations/0001_portfolio.sql infrastructure/mvp/init.sh `
        infrastructure/auth/migrate.sh infrastructure/auth/migrate.sql infrastructure/compose.yaml infrastructure/compose.mvp.yaml)
    if ($LASTEXITCODE -ne 0 -or $files.Count -eq 0) { throw 'Falha ao listar arquivos da aplicação.' }
    $files = @($files + @('backend/mvp/general_admin.py', 'backend/mvp/notification_preferences.py', `
        'backend/mvp/portfolio_notes.py', 'backend/mvp/collector.py', `
        'frontend/mvp/management.html', 'frontend/mvp/management.js', 'frontend/mvp/login.html', `
        'frontend/mvp/login.js', 'frontend/mvp/session.js', 'frontend/mvp/team.html', 'frontend/mvp/team.js', `
        'infrastructure/auth/general_admin.sql', `
        'infrastructure/auth/notification_preferences.sql', 'infrastructure/auth/portfolio_notes.sql', `
        'infrastructure/auth/monitoring.sql', 'infrastructure/auth/staff_roles.sql') | Sort-Object -Unique)
    foreach ($file in $files) {
        $item = Get-Item -LiteralPath $file
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "O pacote exige um arquivo regular: $file"
        }
    }
    & tar -czf $archive --options gzip:!timestamp -- @files
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao empacotar a aplicação.' }
    $entries = & tar -tzf $archive
    if ($LASTEXITCODE -ne 0 -or @($entries).Count -ne $files.Count -or (Compare-Object $files $entries)) {
        throw 'O pacote contém entradas diferentes da lista de arquivos da aplicação.'
    }

    $digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $script = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'update-admin.sh') -Raw).Replace("`r", '')
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script))
    $remote = 'script=$(printf %s ' + $encoded + ' | base64 -d) && [ -n "$script" ] && exec bash -c "$script" bash ' + $digest
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = (Get-Command ssh -CommandType Application | Select-Object -First 1).Source
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
    foreach ($argument in @('-o','BatchMode=no','-o','StrictHostKeyChecking=yes','-o','ClearAllForwardings=yes',
            '-o','ForwardAgent=no','-o','ConnectTimeout=15','-T',$Server,$remote)) {
        $start.ArgumentList.Add($argument)
    }

    $session = [Diagnostics.Process]::Start($start)
    try {
        $inputStream = $session.StandardInput.BaseStream
        try {
            $payload = [IO.File]::OpenRead($archive)
            try { $payload.CopyTo($inputStream) } finally { $payload.Dispose() }
        } finally { $inputStream.Dispose() }
        $session.WaitForExit()
        if ($session.ExitCode -ne 0) { throw "A atualização saiu com código SSH $($session.ExitCode)." }
    } finally { $session.Dispose() }
} finally {
    Set-Location $previous
    if (Test-Path -LiteralPath $archive -PathType Leaf) { Remove-Item -LiteralPath $archive -Force }
}
