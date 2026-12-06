[CmdletBinding()]
param(
    [ValidateSet('Instalar', 'Executar')]
    [string]$Modo = 'Instalar',
    [ValidatePattern('^[a-z0-9]+(?:-[a-z0-9]+)*$')]
    [string]$Loja = 'levissimo',
    [string]$Origem = 'netuno',
    [string]$BancoFirebird = 'C:\MvarandasTecnologia\Database\NETUNO.FDB',
    [string]$ClienteFirebird,
    [string]$PythonExe = 'python.exe',
    [string]$ServidorMysql = 'srv719.hstgr.io',
    [int]$PortaMysql = 3306,
    [string]$BancoMysql = 'u865139100_ranking_db',
    [string]$CaMysql,
    [switch]$ExecutarSemLogin
)

$ErrorActionPreference = 'Stop'
$stateDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "RankingVendasPro\$Loja"
$configFile = Join-Path $stateDir 'agente.xml'
$agent = Join-Path $PSScriptRoot 'agente.py'

function Invoke-Agent($configuration) {
    $settings = @{
        FB_DSN = 'localhost:' + $configuration.BancoFirebird
        FB_CLIENT_LIBRARY = $configuration.ClienteFirebird
        FB_USER = $configuration.Firebird.UserName
        FB_PASSWORD = $configuration.Firebird.GetNetworkCredential().Password
        MYSQL_HOST = $configuration.ServidorMysql
        MYSQL_PORT = [string]$configuration.PortaMysql
        MYSQL_DATABASE = $configuration.BancoMysql
        MYSQL_USER = $configuration.Mysql.UserName
        MYSQL_PASSWORD = $configuration.Mysql.GetNetworkCredential().Password
        MYSQL_SSL_CA = $configuration.CaMysql
        ESTABELECIMENTO = $Loja
        ORIGEM = $configuration.Origem
        SYNC_LOG = Join-Path $stateDir 'agente.log'
    }
    $previous = @{}
    try {
        foreach ($name in $settings.Keys) {
            $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
            $value = $settings[$name]
            [Environment]::SetEnvironmentVariable($name, $value, 'Process')
        }
        & $configuration.Python $agent --uma-vez
        if ($LASTEXITCODE -ne 0) { throw "O agente falhou. Consulte $(Join-Path $stateDir 'agente.log')." }
    } finally {
        foreach ($name in $previous.Keys) {
            [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
        }
    }
}

if ($Modo -eq 'Executar') {
    Invoke-Agent (Import-Clixml -LiteralPath $configFile)
    return
}

if (!(Test-Path -LiteralPath $BancoFirebird -PathType Leaf)) {
    throw "Arquivo Firebird ausente: $BancoFirebird. Execute no computador que hospeda o Netuno."
}
$pythonCommand = (Get-Command $PythonExe -CommandType Application).Source
if ($ClienteFirebird) {
    $ClienteFirebird = (Resolve-Path -LiteralPath $ClienteFirebird).ProviderPath
}
if ($CaMysql) { $CaMysql = (Resolve-Path -LiteralPath $CaMysql).ProviderPath }

New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$venv = Join-Path $stateDir 'venv'
& $pythonCommand -m venv $venv
if ($LASTEXITCODE -ne 0) { throw 'Falha ao criar o ambiente Python.' }
$python = Join-Path $venv 'Scripts\python.exe'
& $python -m pip install -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar os drivers do agente.' }

$fb = Get-Credential -Message 'Informe o usuario de leitura do Firebird local.'
$my = Get-Credential -UserName 'u865139100_ranking_prod' -Message 'Informe a credencial do MySQL.'
if (!$fb -or !$my) { throw 'Instalacao cancelada no prompt de credenciais.' }
$configuration = @{
    Python = $python
    BancoFirebird = (Resolve-Path -LiteralPath $BancoFirebird).ProviderPath
    ClienteFirebird = $ClienteFirebird
    Firebird = $fb
    ServidorMysql = $ServidorMysql
    PortaMysql = $PortaMysql
    BancoMysql = $BancoMysql
    CaMysql = $CaMysql
    Mysql = $my
    Origem = $Origem
}

Invoke-Agent $configuration
$configuration | Export-Clixml -LiteralPath $configFile
$taskName = "RankingVendasPro-$Loja"
$arguments = '-NoProfile -NonInteractive -File "{0}" -Modo Executar -Loja "{1}"' -f $PSCommandPath, $Loja
$taskAction = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Argument $arguments -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
$taskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$task = @{ TaskName = $taskName; Action = $taskAction; Trigger = $trigger; Settings = $taskSettings; Force = $true }
if ($ExecutarSemLogin) {
    $windows = Get-Credential -UserName $account -Message 'Confirme a senha da sua conta Windows para rodar sem sessao aberta.'
    if (!$windows -or $windows.UserName -ine $account) { throw "Use a conta Windows que executou a instalacao: $account." }
    Register-ScheduledTask @task -User $account -Password ($windows.GetNetworkCredential().Password) | Out-Null
} else {
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive
    Register-ScheduledTask @task -Principal $principal | Out-Null
}
Write-Host "Tarefa $taskName registrada para executar a cada cinco minutos."
Write-Host "Log: $(Join-Path $stateDir 'agente.log')"

