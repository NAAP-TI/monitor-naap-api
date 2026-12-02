#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$Server = $env:NAAP_DEPLOY_SERVER,
    [switch]$Interactive
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localConfig = Join-Path $root '.deploy.local'
if ([string]::IsNullOrWhiteSpace($Server) -and (Test-Path -LiteralPath $localConfig -PathType Leaf)) {
    $Server = (Get-Content -LiteralPath $localConfig -Raw).Trim()
}
if ($Server -cnotmatch '\A[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*\z') {
    throw 'Informe o Ubuntu de testes no formato usuario@host via -Server, NAAP_DEPLOY_SERVER ou .deploy.local.'
}

$files = @('infrastructure/compose.yaml', 'infrastructure/smoke-test.sh')
foreach ($file in $files) {
    $item = Get-Item -LiteralPath (Join-Path $root $file)
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "O pacote exige um arquivo regular: $file"
    }
}

$run = [guid]::NewGuid().ToString('N')
$archiveName = "naap-monitor-sprint-02-$run.tar.gz"
$archive = Join-Path ([IO.Path]::GetTempPath()) $archiveName
$batchMode = if ($Interactive) { 'no' } else { 'yes' }
$sshOptions = @(
    '-o', "BatchMode=$batchMode",
    '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ForwardAgent=no',
    '-o', 'ClearAllForwardings=yes',
    '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3'
)

$bootstrap = @'
set -euo pipefail
umask 077
id="$1"
digest="$2"
[[ "$id" =~ ^[a-f0-9]{32}$ && "$digest" =~ ^[a-f0-9]{64}$ ]]
work=''
cleanup() {
  local result=$?
  if [[ -n "$work" ]]; then
    rm -f -- "$work/archive.tar.gz" "$work/infrastructure/compose.yaml" "$work/infrastructure/smoke-test.sh" || result=1
    if [[ -d "$work/infrastructure" ]]; then rmdir -- "$work/infrastructure" || result=1; fi
    rmdir -- "$work" || result=1
  fi
  exit "$result"
}
trap cleanup EXIT
work="$(mktemp -d "$HOME/.naap-monitor-sprint-02-$id.XXXXXX")"
archive="$work/archive.tar.gz"
cat > "$archive"
printf '%s  %s\n' "$digest" "$archive" | sha256sum --check --status
tar -xzf "$archive" -C "$work" -- infrastructure/compose.yaml infrastructure/smoke-test.sh
bash "$work/infrastructure/smoke-test.sh" "naap-monitor-test-$id"
'@
$encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($bootstrap.Replace([string][char]13, '')))

try {
    & tar -czf $archive -C $root -- @files
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao empacotar a infraestrutura.' }

    $entries = & tar -tzf $archive
    if ($LASTEXITCODE -ne 0 -or @($entries).Count -ne $files.Count -or (Compare-Object $files $entries)) {
        throw 'O pacote contém entradas fora da lista autorizada.'
    }

    $digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host "Execução de teste: $run"
    $remoteCommand = 'bootstrap=$(printf %s ' + $encoded + ' | base64 -d) && [ -n "$bootstrap" ] && exec bash -c "$bootstrap" bash ' + $run + ' ' + $digest
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = (Get-Command ssh -CommandType Application | Select-Object -First 1).Source
    foreach ($argument in ($sshOptions + @('-T', $Server, $remoteCommand))) {
        $start.ArgumentList.Add($argument)
    }
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
    $session = [Diagnostics.Process]::Start($start)
    try {
        $pipe = $session.StandardInput.BaseStream
        try {
            $payload = [IO.File]::OpenRead($archive)
            try { $payload.CopyTo($pipe) } finally { $payload.Dispose() }
        }
        finally { $pipe.Dispose() }

        $session.WaitForExit()
        if ($session.ExitCode -ne 0) { throw 'O teste remoto falhou. Consulte a saída do Ubuntu.' }
    }
    finally { $session.Dispose() }
    Write-Host 'Validação da infraestrutura concluída.'
}
finally {
    if (Test-Path -LiteralPath $archive -PathType Leaf) { Remove-Item -LiteralPath $archive -Force }
}
