#Requires -Version 7.4
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Utility
$base = [uri]'http://127.0.0.1:8011/'
$origin = $base.GetLeftPart([UriPartial]::Authority)

function Send-HomologRequest {
    param(
        [string]$Path,
        [string]$Method = 'GET',
        [Microsoft.PowerShell.Commands.WebRequestSession]$Session,
        [string]$Json
    )

    $request = @{
        Uri = [uri]::new($base, $Path)
        Method = $Method
        Headers = @{ Origin = $origin }
        NoProxy = $true
        MaximumRedirection = 0
        ConnectionTimeoutSeconds = 5
        OperationTimeoutSeconds = 15
        SkipHttpErrorCheck = $true
        ErrorAction = 'Stop'
    }
    if ($Session) { $request.WebSession = $Session }
    if ($PSBoundParameters.ContainsKey('Json')) {
        $request.Body = $Json
        $request.ContentType = 'application/json; charset=utf-8'
    }

    try {
        Invoke-WebRequest @request
    } catch {
        throw "Falha ao consultar $Path pelo túnel local. Confira o SSH e a porta 8011."
    }
}

function Assert-Status {
    param($Response, [int]$Expected, [string]$Stage)

    if ([int]$Response.StatusCode -ne $Expected) {
        throw "$Stage retornou HTTP $($Response.StatusCode). Esperado HTTP $Expected."
    }
}

function Read-Fixture {
    param([string]$Label)

    $username = (Read-Host "$Label - usuário").Trim()
    $group = (Read-Host "$Label - nome do grupo esperado").Trim()
    $entered = Read-Host "$Label - CNPJs esperados, separados por vírgula"
    $cnpjs = @(
        foreach ($value in ($entered -split ',')) {
            $normalized = ($value -replace '[./\s-]', '').ToUpperInvariant()
            if ($normalized -cnotmatch '\A[A-Z0-9]{12}[0-9]{2}\z') {
                throw "$Label exige ao menos um CNPJ válido na lista de conferência."
            }
            $normalized
        }
    ) | Sort-Object -Unique

    if ([string]::IsNullOrWhiteSpace($username) -or [string]::IsNullOrWhiteSpace($group)) {
        throw "Informe usuário e grupo esperado para $Label."
    }

    [pscustomobject]@{ Label = $Label; Username = $username; Group = $group; Cnpjs = @($cnpjs) }
}

function Test-Account {
    param($Fixture)

    $session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
    $authenticated = $false
    $password = Read-Host "$($Fixture.Label) - senha" -AsSecureString
    $buffer = [IntPtr]::Zero
    $json = $null
    try {
        try {
            $buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
            $json = ConvertTo-Json -Compress @{
                username = $Fixture.Username
                password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer)
            }
            $login = Send-HomologRequest -Path '/api/sessao' -Method POST -Session $session -Json $json
        } finally {
            $json = $null
            if ($buffer -ne [IntPtr]::Zero) {
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
            }
            $password.Dispose()
        }
        Assert-Status $login 204 "$($Fixture.Label) - login"
        $authenticated = $true
        $result = Send-HomologRequest -Path '/api/minhas-carteiras' -Session $session
        Assert-Status $result 200 "$($Fixture.Label) - consulta autenticada"
        try {
            $portfolio = $result.Content | ConvertFrom-Json
        } catch {
            throw "$($Fixture.Label) recebeu uma resposta de carteira inválida."
        }
        if ($portfolio.group -cne $Fixture.Group -or $portfolio.temporary_admin -eq $true) {
            throw "$($Fixture.Label) retornou outro grupo ou um perfil administrativo."
        }
        $actual = @(
            foreach ($municipality in $portfolio.municipalities) {
                if (@($municipality.entities).Count -eq 0) {
                    throw "$($Fixture.Label) retornou prefeitura sem entidade no escopo esperado."
                }
                foreach ($entity in $municipality.entities) { [string]$entity.cnpj }
            }
        )
        if ($actual.Count -ne $Fixture.Cnpjs.Count -or
            (Compare-Object -ReferenceObject $Fixture.Cnpjs -DifferenceObject $actual -CaseSensitive)) {
            throw "$($Fixture.Label) retornou uma carteira diferente das entidades autorizadas informadas."
        }
        Write-Output "PASS: $($Fixture.Label) — login, grupo e escopo da carteira."
    } finally {
        if ($authenticated) {
            $logout = Send-HomologRequest -Path '/api/sessao' -Method DELETE -Session $session
            Assert-Status $logout 204 "$($Fixture.Label) - logout"
        }
    }
    Assert-Status (Send-HomologRequest -Path '/api/minhas-carteiras' -Session $session) 401 "$($Fixture.Label) - consulta após logout"
    Write-Output "PASS: $($Fixture.Label) — acesso recusado após logout."
}

Assert-Status (Send-HomologRequest -Path '/api/saude') 200 'Saúde'
Assert-Status (Send-HomologRequest -Path '/api/minhas-carteiras') 401 'Consulta sem sessão'
Assert-Status (Send-HomologRequest -Path '/administracao') 404 'Administração temporária'
Write-Output 'PASS: saúde, bloqueio sem login e administração temporária desabilitada.'

$first = Read-Fixture 'Conta A'
$second = Read-Fixture 'Conta B'
if ($first.Username -eq $second.Username -or $first.Group -eq $second.Group -or
    @($first.Cnpjs | Where-Object { $_ -in $second.Cnpjs }).Count -gt 0) {
    throw 'Escolha duas contas de grupos distintos, com carteiras esperadas sem CNPJ em comum.'
}

Test-Account $first
Test-Account $second
Write-Output 'PASS: validação de login e isolamento concluída.'
