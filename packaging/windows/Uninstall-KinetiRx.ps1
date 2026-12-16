param([switch]$StopOnly)

$ErrorActionPreference = 'Continue'
$installDir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $env:ProgramData 'KinetiRx\logs'
$logPath = Join-Path $logDir 'uninstall.log'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Start-Transcript -Path $logPath -Append | Out-Null

try {
    foreach ($serviceName in @('KinetiRxBackend', 'KinetiRxPostgres')) {
        $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
        if ($service -and $service.Status -ne 'Stopped') {
            Stop-Service -Name $serviceName -Force
            $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
        }
    }

    if ($StopOnly) { exit 0 }

    if (Get-Service -Name 'KinetiRxBackend' -ErrorAction SilentlyContinue) {
        & sc.exe delete KinetiRxBackend | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not remove the KinetiRx backend service.' }
    }

    $pgCtl = Join-Path $installDir 'postgres\bin\pg_ctl.exe'
    if (Get-Service -Name 'KinetiRxPostgres' -ErrorAction SilentlyContinue) {
        if (Test-Path $pgCtl) {
            & $pgCtl unregister -N KinetiRxPostgres
            if ($LASTEXITCODE -ne 0) { throw 'Could not remove the PostgreSQL Windows service.' }
        } else {
            & sc.exe delete KinetiRxPostgres | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Could not remove the PostgreSQL Windows service.' }
        }
    }

    Write-Output 'KinetiRx services removed. The local database and configuration were preserved under ProgramData\KinetiRx.'
} finally {
    Stop-Transcript | Out-Null
}
