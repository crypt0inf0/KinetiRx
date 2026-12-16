param()

$ErrorActionPreference = 'Stop'
$installDir = Split-Path -Parent $PSScriptRoot
$dataRoot = Join-Path $env:ProgramData 'KinetiRx'
$logDir = Join-Path $dataRoot 'logs'
$dataDir = Join-Path $dataRoot 'postgres'
$configPath = Join-Path $dataRoot 'backend.env'
$bootstrapPath = Join-Path $dataRoot 'setup-secrets.json'
$port = 54329
$backendPort = 3080
$postgresService = 'KinetiRxPostgres'
$backendService = 'KinetiRxBackend'

New-Item -ItemType Directory -Force -Path $logDir, $dataDir | Out-Null
& icacls.exe $dataRoot /inheritance:r | Out-Null
& icacls.exe $dataRoot /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not secure the KinetiRx data directory ACL.' }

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
            $passwordFile = Join-Path $dataRoot 'postgres-password.tmp'
            if (Test-Path $passwordFile) {
                Remove-Item -LiteralPath $passwordFile -Force
            }
            try {
                New-Item -ItemType File -Path $passwordFile | Out-Null
                $currentUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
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

        if (!(Get-Service -Name $postgresService -ErrorAction SilentlyContinue)) {
            & $pgCtl register -N $postgresService -D $dataDir -S auto -o "-p $port"
            if ($LASTEXITCODE -ne 0) { throw "Could not register the PostgreSQL Windows service (exit code $LASTEXITCODE)." }
        }
        Set-Service -Name $postgresService -StartupType Automatic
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
        $roleExists = (& $psql -h 127.0.0.1 -p $port -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'kinetirx_app'").Trim()
        if ($LASTEXITCODE -ne 0) { throw 'Could not inspect local PostgreSQL roles.' }
        if ($roleExists -ne '1') {
            & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE kinetirx_app LOGIN PASSWORD '$($secrets.AppPassword)'"
            if ($LASTEXITCODE -ne 0) { throw 'Could not create the KinetiRx database role.' }
        }

        $databaseExists = (& $psql -h 127.0.0.1 -p $port -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'kinetirx'").Trim()
        if ($LASTEXITCODE -ne 0) { throw 'Could not inspect local PostgreSQL databases.' }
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

    if (!(Get-Service -Name $postgresService -ErrorAction SilentlyContinue)) {
        & $pgCtl register -N $postgresService -D $dataDir -S auto -o "-p $port"
        if ($LASTEXITCODE -ne 0) { throw "Could not register the PostgreSQL Windows service (exit code $LASTEXITCODE)." }
    }
    Set-Service -Name $postgresService -StartupType Automatic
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
