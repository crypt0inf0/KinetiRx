// Package handlers implements the KinetiRx REST API: authentication and full
// CRUD (or singleton GET/PUT, as appropriate) for every pharmacy entity, plus
// the Gemini-backed OCR and AI-assistant endpoints.
package handlers

import (
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"kinetirx/backend/internal/auth"
	"kinetirx/backend/internal/events"
)

// Deps bundles the shared dependencies every handler needs: the database
// pool, the JWT issuer, configuration for the Gemini-backed AI endpoints, and
// the live-sync event bus.
type Deps struct {
	DB           *pgxpool.Pool
	Tokens       *auth.TokenIssuer
	GeminiAPIKey string
	HTTPClient   *http.Client
	Events       *events.Bus
	// DatabaseURL and backup keys are restricted to administrator-only backup
	// handlers. ArchiveEncryptionKey is always derived from a server secret;
	// BackupEncryptionKey remains optional for S3 credentials.
	DatabaseURL          string
	BackupEncryptionKey  []byte
	ArchiveEncryptionKey []byte
	BackupDirectory      string
}

// NewDeps builds a Deps with a sane default HTTP client (bounded timeout —
// outbound calls to Gemini must never hang a request indefinitely).
func NewDeps(db *pgxpool.Pool, tokens *auth.TokenIssuer, geminiAPIKey, databaseURL string, backupEncryptionKey, archiveEncryptionKey []byte, backupDirectory string) *Deps {
	return &Deps{
		DB:                   db,
		Tokens:               tokens,
		GeminiAPIKey:         geminiAPIKey,
		HTTPClient:           &http.Client{Timeout: 60 * time.Second},
		Events:               events.NewBus(),
		DatabaseURL:          databaseURL,
		BackupEncryptionKey:  backupEncryptionKey,
		ArchiveEncryptionKey: archiveEncryptionKey,
		BackupDirectory:      backupDirectory,
	}
}
