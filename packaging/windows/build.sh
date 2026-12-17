#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_DIR="$SCRIPT_DIR/build"
PAYLOAD="$BUILD_DIR/payload"
PG_EXTRACT="$BUILD_DIR/postgres-extract"
OUTPUT_DIR="$SCRIPT_DIR/dist"

PG_VERSION="16.16-4"
PG_ARCHIVE_NAME="postgresql-${PG_VERSION}-windows-x64-binaries.zip"
PG_ARCHIVE_URL="https://get.enterprisedb.com/postgresql/${PG_ARCHIVE_NAME}"
PG_SHA256="0e826c1a89861d42ebd2cbbb39a98a6ee500e5a4777851b28649351813a9dd96"
PG_ARCHIVE="$BUILD_DIR/$PG_ARCHIVE_NAME"

for tool in curl unzip sha256sum makensis go npm; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    printf 'Missing required build tool: %s\n' "$tool" >&2
    exit 1
  fi
done

mkdir -p "$PAYLOAD" "$OUTPUT_DIR"
rm -rf "$PAYLOAD" "$PG_EXTRACT"
mkdir -p "$PAYLOAD" "$PG_EXTRACT"

if [[ ! -f "$PG_ARCHIVE" ]]; then
  curl --fail --location --retry 3 "$PG_ARCHIVE_URL" --output "$PG_ARCHIVE"
fi

actual_sha="$(sha256sum "$PG_ARCHIVE" | cut -d ' ' -f 1)"
if [[ "$actual_sha" != "$PG_SHA256" ]]; then
  printf 'PostgreSQL archive checksum mismatch: expected %s, got %s\n' "$PG_SHA256" "$actual_sha" >&2
  exit 1
fi

unzip -q "$PG_ARCHIVE" -d "$PG_EXTRACT"
PG_ROOT="$PG_EXTRACT/pgsql"
if [[ ! -f "$PG_ROOT/bin/postgres.exe" ]]; then
  PG_ROOT="$PG_EXTRACT"
fi
mkdir -p "$PAYLOAD/postgres"
for directory in bin lib share; do
  if [[ ! -d "$PG_ROOT/$directory" ]]; then
    printf 'PostgreSQL archive is missing the required %s directory\n' "$directory" >&2
    exit 1
  fi
  cp -a "$PG_ROOT/$directory" "$PAYLOAD/postgres/"
done

for runtime in vcruntime140.dll vcruntime140_1.dll; do
  runtime_path="$PG_ROOT/pgAdmin 4/python/$runtime"
  if [[ ! -f "$runtime_path" ]]; then
    printf 'PostgreSQL archive is missing the required Microsoft runtime: %s\n' "$runtime" >&2
    exit 1
  fi
  cp "$runtime_path" "$PAYLOAD/postgres/bin/"
done

cd "$REPO_ROOT/frontend"
npm ci
VITE_API_URL="" npm run build
cp -a dist "$PAYLOAD/web"

cd "$REPO_ROOT/backend"
GOMAXPROCS=2 GOOS=windows GOARCH=amd64 CGO_ENABLED=0 \
  go build -p 1 -trimpath -ldflags="-s -w" -o "$PAYLOAD/kinetirx-server.exe" ./cmd/server
cp -a migrations "$PAYLOAD/migrations"

mkdir -p "$PAYLOAD/scripts" "$PAYLOAD/licenses"
cp "$SCRIPT_DIR/Install-KinetiRx.ps1" "$PAYLOAD/scripts/"
cp "$SCRIPT_DIR/Open-KinetiRx.ps1" "$PAYLOAD/scripts/"
cp "$SCRIPT_DIR/Uninstall-KinetiRx.ps1" "$PAYLOAD/scripts/"
cp "$REPO_ROOT/LICENSE" "$PAYLOAD/licenses/KinetiRx-LICENSE.txt"
cp "$SCRIPT_DIR/THIRD_PARTY_NOTICES.txt" "$PAYLOAD/licenses/"

cd "$REPO_ROOT"
makensis -NOCD "packaging/windows/installer.nsi"
printf 'Windows installer created: %s\n' "$OUTPUT_DIR/KinetiRx-Setup-x64.exe"
