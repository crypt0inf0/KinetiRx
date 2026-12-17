param()

$ErrorActionPreference = 'Stop'
$installDir = Split-Path -Parent $PSScriptRoot
$dataRoot = Join-Path $env:ProgramData 'KinetiRx'
$logDir = Join-Path $dataRoot 'logs'
$dataDir = Join-Path $dataRoot 'postgres'
$backupDir = Join-Path $dataRoot 'backups'
$configPath = Join-Path $dataRoot 'backend.env'
$portFile = Join-Path $dataRoot 'postgres.port'
$bootstrapPath = Join-Path $dataRoot 'setup-secrets.json'
$port = $null
$backendPort = 3080
$postgresService = 'KinetiRxPostgres'
$backendService = 'KinetiRxBackend'

function Ensure-PostgresService {
    param(
        [string]$ServiceName,
        [string]$PgCtlPath,
        [string]$DataPath,
        [int]$Port
    )

    $service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($service) {
        $serviceConfig = Get-CimInstance Win32_Service -Filter "Name='$ServiceName'"
        if (!$serviceConfig) { throw "Could not inspect the $ServiceName service." }
        if ($serviceConfig.PathName -notlike "*-p $Port*" -or $serviceConfig.PathName -notlike "*$DataPath*") {
            if ($service.Status -ne 'Stopped') {
                Stop-Service -Name $ServiceName -Force
                $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
            }
            & $PgCtlPath unregister -N $ServiceName
            if ($LASTEXITCODE -ne 0) { throw "Could not reconfigure the $ServiceName service (exit code $LASTEXITCODE)." }
            $service = $null
        }
    }

    if (!$service) {
        & $PgCtlPath register -N $ServiceName -D $DataPath -S auto -o "-p $Port"
        if ($LASTEXITCODE -ne 0) { throw "Could not register the $ServiceName service (exit code $LASTEXITCODE)." }
    }
    Set-Service -Name $ServiceName -StartupType Automatic
}

New-Item -ItemType Directory -Force -Path $dataRoot, $logDir, $backupDir | Out-Null
$currentUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $dataRoot /inheritance:r | Out-Null
& icacls.exe $dataRoot /grant:r "*$($currentUserSid):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not secure the KinetiRx data directory ACL.' }

if (Test-Path $portFile) {
    $portText = (Get-Content -Raw $portFile).Trim()
    if ($portText -notmatch '^\d{1,5}$') { throw 'The saved PostgreSQL port is invalid.' }
    $port = [int]$portText
    if ($port -lt 1 -or $port -gt 65535) { throw 'The saved PostgreSQL port is outside the valid range.' }
} elseif (Test-Path $configPath) {
    $databaseURLLine = Get-Content $configPath | Where-Object { $_ -like 'DATABASE_URL=*' } | Select-Object -First 1
    if ($databaseURLLine -notmatch '^DATABASE_URL=postgres://[^@]+@127\.0\.0\.1:(\d+)/') {
        throw 'Could not determine the PostgreSQL port from the existing private configuration.'
    }
    $port = [int]$Matches[1]
}

if ($null -ne $port) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
    try {
        $listener.Start()
    } catch [System.Net.Sockets.SocketException] {
        $port = $null
    } finally {
        $listener.Stop()
    }
}

if ($null -eq $port) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
    } finally {
        $listener.Stop()
    }
}
Set-Content -Encoding ASCII -Path $portFile -Value $port

if (Test-Path $configPath) {
    $configLines = @(Get-Content $configPath)
    $databaseURLFound = $false
    for ($index = 0; $index -lt $configLines.Count; $index++) {
        if ($configLines[$index] -like 'DATABASE_URL=*') {
            if ($configLines[$index] -notmatch '^(DATABASE_URL=postgres://[^@]+@127\.0\.0\.1:)\d+(/.*)$') {
                throw 'The PostgreSQL URL in the private configuration is invalid.'
            }
            $configLines[$index] = "$($Matches[1])$port$($Matches[2])"
            $databaseURLFound = $true
            break
        }
    }
    if (!$databaseURLFound) { throw 'The private configuration does not contain DATABASE_URL.' }
    Set-Content -Encoding ASCII -Path $configPath -Value $configLines
}

Start-Transcript -Path (Join-Path $logDir 'install.log') -Append | Out-Null
try {
    $pgBin = Join-Path $installDir 'postgres\bin'
    $initdb = Join-Path $pgBin 'initdb.exe'
    $pgCtl = Join-Path $pgBin 'pg_ctl.exe'
    $psql = Join-Path $pgBin 'psql.exe'
    $pgIsReady = Join-Path $pgBin 'pg_isready.exe'
    $serverExe = Join-Path $installDir 'kinetirx-server.exe'
    $webDir = Join-Path $installDir 'web'
    $migrationsDir = Join-Path $installDir 'migrations'

    foreach ($requiredPath in @($initdb, $pgCtl, $psql, $pgIsReady, $serverExe, (Join-Path $webDir 'index.html'), $migrationsDir)) {
        if (!(Test-Path $requiredPath)) { throw "Required KinetiRx file is missing: $requiredPath" }
    }
    $systemDir = Join-Path $env:WINDIR 'System32'
    if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) {
        $systemDir = Join-Path $env:WINDIR 'Sysnative'
    }
    if (!(Test-Path (Join-Path $systemDir 'MSVCP140.dll'))) {
        throw 'PostgreSQL requires the Microsoft Visual C++ 2015-2022 Redistributable (x64). Install the x64 package from https://aka.ms/vc14/vc_redist.x64.exe, then rerun the installer.'
    }

    $secrets = $null
    if (!(Test-Path $configPath)) {
        if (Test-Path $bootstrapPath) {
            $secrets = Get-Content -Raw $bootstrapPath | ConvertFrom-Json
        } elseif (Test-Path (Join-Path $dataDir 'PG_VERSION')) {
            throw 'The local database exists but its private configuration is missing. Do not delete the database; contact support to recover it.'
        } else {
            $bytes = New-Object byte[] 32
            $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $pgPassword = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

            $bytes = New-Object byte[] 32
            $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $appPassword = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

            $bytes = New-Object byte[] 32
            $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $jwtSecret = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

            $bytes = New-Object byte[] 32
            $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $backupKey = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

            $secrets = [pscustomobject]@{
                PostgresPassword = $pgPassword
                AppPassword = $appPassword
                JwtSecret = $jwtSecret
                BackupKey = $backupKey
            }
            $secrets | ConvertTo-Json -Compress | Set-Content -Encoding ASCII $bootstrapPath
        }

        if (!(Test-Path (Join-Path $dataDir 'PG_VERSION'))) {
            if (Test-Path -LiteralPath $dataDir) {
                if (!(Test-Path -LiteralPath $dataDir -PathType Container)) {
                    throw 'The PostgreSQL data path exists but is not a directory.'
                }
                $existingData = @(Get-ChildItem -LiteralPath $dataDir -Force)
                if ($existingData.Count -gt 0) {
                    throw 'The PostgreSQL data directory is not initialized and contains files. No files were deleted; contact support before continuing.'
                }
                Remove-Item -LiteralPath $dataDir -Force
            }

            $passwordFile = Join-Path $dataRoot 'postgres-password.tmp'
            if (Test-Path $passwordFile) {
                Remove-Item -LiteralPath $passwordFile -Force
            }
            try {
                New-Item -ItemType File -Path $passwordFile | Out-Null
                & icacls.exe $passwordFile /inheritance:r /grant:r "*$($currentUserSid):(F)" '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null
                if ($LASTEXITCODE -ne 0) { throw 'Could not secure the temporary PostgreSQL password file.' }
                Set-Content -NoNewline -Encoding ASCII -Path $passwordFile -Value $secrets.PostgresPassword

                & $initdb -D $dataDir -U postgres "--pwfile=$passwordFile" --auth-host=scram-sha-256 --auth-local=scram-sha-256
                if ($LASTEXITCODE -ne 0) { throw "PostgreSQL database initialization failed (exit code $LASTEXITCODE)." }
            } finally {
                if (Test-Path $passwordFile) {
                    Remove-Item -LiteralPath $passwordFile -Force
                }
            }

            Add-Content -Path (Join-Path $dataDir 'postgresql.conf') -Value "`n# KinetiRx local-only database settings`nlisten_addresses = '127.0.0.1'`nport = $port`n"
        }

        Ensure-PostgresService -ServiceName $postgresService -PgCtlPath $pgCtl -DataPath $dataDir -Port $port
        if ((Get-Service -Name $postgresService).Status -ne 'Running') {
            Start-Service -Name $postgresService
        }

        $ready = $false
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            & $pgIsReady -h 127.0.0.1 -p $port -U postgres -t 2 *> $null
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
            Start-Sleep -Seconds 1
        }
        if (!$ready) { throw 'The local PostgreSQL service did not become ready. See install.log.' }

        $env:PGPASSWORD = $secrets.PostgresPassword
        $roleQueryOutput = & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'kinetirx_app'"
        if ($LASTEXITCODE -ne 0) { throw 'Could not inspect local PostgreSQL roles.' }
        $roleExists = ($roleQueryOutput -join '').Trim()
        if ($roleExists -ne '1') {
            & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE kinetirx_app LOGIN PASSWORD '$($secrets.AppPassword)'"
            if ($LASTEXITCODE -ne 0) { throw 'Could not create the KinetiRx database role.' }
        }

        $databaseQueryOutput = & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'kinetirx'"
        if ($LASTEXITCODE -ne 0) { throw 'Could not inspect local PostgreSQL databases.' }
        $databaseExists = ($databaseQueryOutput -join '').Trim()
        if ($databaseExists -ne '1') {
            & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE kinetirx OWNER kinetirx_app'
            if ($LASTEXITCODE -ne 0) { throw 'Could not create the KinetiRx database.' }
        }
        Remove-Item Env:\PGPASSWORD

        $migrationsEnvPath = $migrationsDir.Replace('\', '\\')
        $webEnvPath = $webDir.Replace('\', '\\')
        $pgBinEnvPath = $pgBin.Replace('\', '\\')
        $configLines = @(
            "DATABASE_URL=postgres://kinetirx_app:$($secrets.AppPassword)@127.0.0.1:$port/kinetirx?sslmode=disable",
            "JWT_SECRET=$($secrets.JwtSecret)",
            "BACKUP_ENCRYPTION_KEY=$($secrets.BackupKey)",
            "BACKUP_DIRECTORY=$backupDir",
            "PORT=$backendPort",
            'HOST=127.0.0.1',
            'GIN_MODE=release',
            "MIGRATIONS_DIR=`"$migrationsEnvPath`"",
            "WEB_DIR=`"$webEnvPath`"",
            "PG_BIN_DIR=`"$pgBinEnvPath`"",
            "ALLOWED_ORIGINS=http://127.0.0.1:$backendPort,http://localhost:$backendPort"
        )
        Set-Content -Encoding ASCII -Path $configPath -Value $configLines
        Remove-Item -LiteralPath $bootstrapPath -Force -ErrorAction SilentlyContinue
    }

    if (!(Select-String -Path $configPath -Pattern '^BACKUP_DIRECTORY=' -Quiet)) {
        Add-Content -Encoding ASCII -Path $configPath -Value "BACKUP_DIRECTORY=$backupDir"
    }

    Ensure-PostgresService -ServiceName $postgresService -PgCtlPath $pgCtl -DataPath $dataDir -Port $port
    if ((Get-Service -Name $postgresService).Status -ne 'Running') {
        Start-Service -Name $postgresService
    }

    if (!(Get-Service -Name $backendService -ErrorAction SilentlyContinue)) {
        New-Service -Name $backendService -DisplayName 'KinetiRx Local Application' -Description 'Local KinetiRx API and web application' -BinaryPathName "`"$serverExe`"" -StartupType Automatic | Out-Null
    }
    Set-Service -Name $backendService -StartupType Automatic
    & sc.exe config $backendService depend= $postgresService | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not set the KinetiRx service dependency on PostgreSQL.' }
    if ((Get-Service -Name $backendService).Status -ne 'Running') {
        Start-Service -Name $backendService
    } else {
        Restart-Service -Name $backendService -Force
    }

    $healthy = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$backendPort/api/health" -TimeoutSec 2
            if ($response.StatusCode -eq 200) { $healthy = $true; break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (!$healthy) { throw 'The KinetiRx service did not become ready. See backend.log and install.log.' }

    Write-Output "KinetiRx installed. Open http://127.0.0.1:$backendPort using the Start Menu shortcut."
} catch {
    Write-Error $_
    exit 1
} finally {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    Stop-Transcript | Out-Null
}
