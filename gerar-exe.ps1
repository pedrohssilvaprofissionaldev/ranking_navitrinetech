param(
    [Parameter(Mandatory=$true)][string]$FirebirdDir,
    [string]$PythonExe = 'python.exe',
    [ValidatePattern('^[A-Za-z0-9-]+$')][string]$Nome = 'RankingVendasPro-Agente'
)
$ErrorActionPreference = 'Stop'
$kit = (Resolve-Path -LiteralPath $FirebirdDir).ProviderPath
$cli = @(
    '-m', 'PyInstaller', '--noconfirm', '--onefile', '--console',
    '--name', $Nome,
    '--icon', (Join-Path $PSScriptRoot 'assets\na-vitrine-tech.ico'),
    '--distpath', (Join-Path $PSScriptRoot 'dist'),
    '--workpath', (Join-Path $PSScriptRoot '.local\build'),
    '--specpath', (Join-Path $PSScriptRoot '.local'),
    '--collect-all', 'mysql.connector'
)
foreach ($file in @('firebird-operadores.sql','firebird-itens.sql')) {
    $cli += @('--add-data', ((Join-Path $PSScriptRoot "sql\$file") + ';sql'))
}
foreach ($file in @('fbclient.dll','msvcr80.dll','msvcp80.dll','Microsoft.VC80.CRT.manifest')) {
    $cli += @('--add-data', ((Join-Path $kit "bin\$file") + ';firebird'))
}
foreach ($file in @('IDPLicense.txt','IPLicense.txt')) {
    $cli += @('--add-data', ((Join-Path $kit $file) + ';firebird'))
}
$cli += (Join-Path $PSScriptRoot 'agente_windows.py')
& $PythonExe @cli
if ($LASTEXITCODE -ne 0) { throw 'Falha na compilacao do agente.' }
