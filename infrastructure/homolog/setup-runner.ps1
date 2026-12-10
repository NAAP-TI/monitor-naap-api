#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$Server = 'tinaap@192.168.15.5',
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
if ($Server -cnotmatch '\A[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*\z') {
    throw 'Informe o servidor no formato usuario@host.'
}

$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$archiveName = "naap-runner-setup-$([guid]::NewGuid().ToString('N')).tar.gz"
$archive = Join-Path ([IO.Path]::GetTempPath()) $archiveName
$files = @(
    'backend/mvp/Dockerfile.dockerignore'
    'backend/mvp/Dockerfile'
    'infrastructure/compose.yaml'
    'infrastructure/compose.mvp.yaml'
    'infrastructure/auth/migrate.sh'
    'infrastructure/mvp/init.sh'
    'infrastructure/homolog/install-cd.sh'
    'infrastructure/homolog/reconcile.py'
    'infrastructure/homolog/update-admin.sh'
)

try {
    foreach ($file in $files) {
        $item = Get-Item -LiteralPath (Join-Path $projectRoot $file)
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "O instalador exige um arquivo regular: $file"
        }
    }
    & tar -czf $archive -C $projectRoot -- @files
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao empacotar o instalador do runner.' }
    $entries = @(& tar -tzf $archive)
    if ($LASTEXITCODE -ne 0 -or $entries.Count -ne $files.Count -or (Compare-Object $files $entries)) {
        throw 'O pacote contém arquivos fora da lista aprovada.'
    }
    $digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($VerifyOnly) {
        Write-Output 'PASS: pacote do runner contém apenas os nove arquivos esperados.'
        return
    }

    $sshOptions = @('-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','-o','ConnectTimeout=15')
    & scp @sshOptions $archive "${Server}:~/$archiveName"
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao enviar o pacote ao Ubuntu.' }

    $remote = @'
set -euo pipefail
umask 077
archive="$HOME/ARCHIVE_NAME"
[[ -f "$archive" && ! -L "$archive" && -O "$archive" ]]
chmod 0600 -- "$archive"
work="$(mktemp -d "$HOME/.naap-runner-setup.XXXXXXXX")"
trap 'rm -rf -- "$work"; rm -f -- "$archive"' EXIT
printf '%s  %s\n' 'EXPECTED_SHA256' "$archive" | sha256sum --check --status
tar -xzf "$archive" -C "$work"
bash "$work/infrastructure/homolog/install-cd.sh" --runner
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:8011/api/saude
printf '\n'
'@
    $remote = $remote.Replace('ARCHIVE_NAME', $archiveName).Replace('EXPECTED_SHA256', $digest).Replace("`r", '')
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))
    $remoteCommand = 'script=$(printf %s ' + $encoded + ' | base64 -d) && [ -n "$script" ] && exec bash -c "$script"'
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = (Get-Command ssh -CommandType Application | Select-Object -First 1).Source
    $start.UseShellExecute = $false
    foreach ($argument in ($sshOptions + @('-o','ClearAllForwardings=yes','-tt',$Server,$remoteCommand))) {
        $start.ArgumentList.Add($argument)
    }
    $session = [Diagnostics.Process]::Start($start)
    try {
        $session.WaitForExit()
        if ($session.ExitCode -ne 0) { throw "A preparação do Ubuntu saiu com código SSH $($session.ExitCode)." }
    } finally {
        $session.Dispose()
    }
} finally {
    if (Test-Path -LiteralPath $archive -PathType Leaf) { Remove-Item -LiteralPath $archive -Force }
}
