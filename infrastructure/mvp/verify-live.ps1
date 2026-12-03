$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:8010'
$health = Invoke-RestMethod -Uri "$base/api/saude" -TimeoutSec 10
if ($health.status -ne 'ok') { throw 'O banco local não está saudável.' }

$credential = Get-Credential -Message 'Informe uma conta autorizada do NAAP Monitor local.'
if (!$credential) { throw 'Uma conta do NAAP Monitor é necessária para a consulta.' }
$headers = @{Origin = $base}
try {
    $login = @{username=$credential.UserName; password=$credential.GetNetworkCredential().Password} | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Post -Uri "$base/api/sessao" -Headers $headers -MaximumRedirection 0 `
        -TimeoutSec 10 -ContentType 'application/json' -Body $login -SessionVariable session | Out-Null
} finally {
    $login = $null
    $credential = $null
}

try {
  $search = @{start='2026-12-01'; end='2026-12-01'; modality=6; uf='MA'; cnpj=''; page=1}
  $firstIds = @()
  foreach ($page in 1, 2) {
    $search.page = $page
    $body = $search | ConvertTo-Json -Compress
    $start = [Diagnostics.Stopwatch]::StartNew()
    $live = (Invoke-RestMethod -Method Post -Uri "$base/api/licitacoes/atualizar" -WebSession $session `
        -Headers $headers -MaximumRedirection 0 -TimeoutSec 70 -ContentType 'application/json' -Body $body).result
    $seconds = [math]::Round($start.Elapsed.TotalSeconds, 2)
    if ($live.cached -or $live.page -ne $page -or @($live.items).Count -eq 0) {
        throw "A página $page não retornou registros oficiais suficientes."
    }
    if (@($live.items | Where-Object { $_.state -ne 'MA' }).Count) { throw 'Foi retornada uma UF fora do filtro.' }
    $saved = (Invoke-RestMethod -Uri "$base/api/licitacoes?start=2026-12-01&end=2026-12-01&modality=6&uf=MA&page=$page" `
        -WebSession $session -MaximumRedirection 0 -TimeoutSec 10).result
    $ids = @($live.items | ForEach-Object id)
    if (!$saved.cached -or ($saved.fetched_at -ne $live.fetched_at) -or
        (($ids -join ',') -ne (@($saved.items | ForEach-Object id) -join ','))) {
        throw "A leitura do PostgreSQL divergiu da consulta da página $page."
    }
    if ($ids.Count -ne @($ids | Sort-Object -Unique).Count) { throw 'A página exibiu controles duplicados.' }
    if ($page -eq 1) { $firstIds = $ids }
    if ($page -eq 2 -and @($ids | Where-Object { $firstIds -contains $_ }).Count) {
        throw 'As páginas consultadas apresentaram controles em comum.'
    }
    "PASS: PNCP página $page/$($live.pages), $($ids.Count) registros, total $($live.total), $seconds s. PostgreSQL confirmou a releitura."
    if ($page -eq 1) { Start-Sleep -Seconds 3 }
  }
} finally {
    Invoke-RestMethod -Method Delete -Uri "$base/api/sessao" -WebSession $session `
        -Headers $headers -MaximumRedirection 0 -TimeoutSec 10 | Out-Null
}
