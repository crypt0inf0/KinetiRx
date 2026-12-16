package backup

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type LocalConfig struct {
	Enabled           bool   `json:"enabled"`
	Frequency         string `json:"frequency"`
	TimeZone          string `json:"timeZone"`
	RetainCount       int    `json:"retainCount"`
	StorageDirectory  string `json:"storageDirectory"`
	EncryptionEnabled bool   `json:"encryptionEnabled"`
}

type LocalRecord struct {
	ID          string     `json:"id"`
	Source      string     `json:"source"`
	Frequency   *string    `json:"frequency,omitempty"`
	Status      string     `json:"status"`
	FileName    string     `json:"fileName"`
	SizeBytes   *int64     `json:"sizeBytes,omitempty"`
	SHA256      *string    `json:"sha256,omitempty"`
	Error       *string    `json:"error,omitempty"`
	StartedAt   time.Time  `json:"startedAt"`
	CompletedAt *time.Time `json:"completedAt,omitempty"`
}

type LocalStatus struct {
	Config  LocalConfig   `json:"config"`
	Backups []LocalRecord `json:"backups"`
}

func GetLocalStatus(ctx context.Context, pool *pgxpool.Pool, directory string) (*LocalStatus, error) {
	var cfg LocalConfig
	if err := pool.QueryRow(ctx,
		`SELECT enabled, frequency, time_zone, retain_count FROM local_backup_config WHERE id = true`,
	).Scan(&cfg.Enabled, &cfg.Frequency, &cfg.TimeZone, &cfg.RetainCount); err != nil {
		return nil, fmt.Errorf("load local backup settings: %w", err)
	}
	cfg.StorageDirectory = directory
	cfg.EncryptionEnabled = true
	backups, err := ListLocalBackups(ctx, pool)
	if err != nil {
		return nil, err
	}
	return &LocalStatus{Config: cfg, Backups: backups}, nil
}

func SaveLocalConfig(ctx context.Context, pool *pgxpool.Pool, cfg LocalConfig) error {
	if cfg.Frequency != "daily" && cfg.Frequency != "weekly" && cfg.Frequency != "monthly" {
		return errors.New("backup frequency must be daily, weekly, or monthly")
	}
	if cfg.RetainCount < 1 || cfg.RetainCount > 365 {
		return errors.New("backup retention must be between 1 and 365 files")
	}
	if _, err := time.LoadLocation(cfg.TimeZone); err != nil {
		return fmt.Errorf("invalid IANA time zone: %w", err)
	}
	if _, err := pool.Exec(ctx, `
		UPDATE local_backup_config
		SET enabled = $1, frequency = $2, time_zone = $3, retain_count = $4, updated_at = now()
		WHERE id = true`,
		cfg.Enabled, cfg.Frequency, cfg.TimeZone, cfg.RetainCount,
	); err != nil {
		return fmt.Errorf("save local backup settings: %w", err)
	}
	return nil
}

func ListLocalBackups(ctx context.Context, pool *pgxpool.Pool) ([]LocalRecord, error) {
	rows, err := pool.Query(ctx, `
		SELECT id, source, frequency, status, file_name, size_bytes, sha256, error, started_at, completed_at
		FROM local_backup_history
		ORDER BY started_at DESC
		LIMIT 500`)
	if err != nil {
		return nil, fmt.Errorf("list local backups: %w", err)
	}
	defer rows.Close()

	var records []LocalRecord
	for rows.Next() {
		var rec LocalRecord
		if err := rows.Scan(&rec.ID, &rec.Source, &rec.Frequency, &rec.Status, &rec.FileName, &rec.SizeBytes,
			&rec.SHA256, &rec.Error, &rec.StartedAt, &rec.CompletedAt); err != nil {
			return nil, fmt.Errorf("scan local backup: %w", err)
		}
		records = append(records, rec)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read local backups: %w", err)
	}
	return records, nil
}

func TriggerLocalBackup(ctx context.Context, pool *pgxpool.Pool, directory, databaseURL string, archiveKey []byte, source string) (*LocalRecord, error) {
	if source != "manual" && source != "pre_reset" {
		return nil, errors.New("local backup source must be manual or pre_reset")
	}
	id := uuid.NewString()
	fileName := localBackupFileName(source, time.Now(), id)
	rec := &LocalRecord{ID: id, Source: source, Status: "pending", FileName: fileName, StartedAt: time.Now()}
	if _, err := pool.Exec(ctx, `
		INSERT INTO local_backup_history (id, source, status, file_name, started_at)
		VALUES ($1, $2, 'pending', $3, $4)`, id, source, fileName, rec.StartedAt); err != nil {
		return nil, fmt.Errorf("record local backup start: %w", err)
	}
	return runLocalBackup(ctx, pool, directory, databaseURL, archiveKey, rec)
}

// TriggerScheduledLocalBackup reserves a unique calendar period before
// creating a file. Concurrent logins can therefore never create duplicate
// backups for the same schedule period.
func TriggerScheduledLocalBackup(ctx context.Context, pool *pgxpool.Pool, directory, databaseURL string, archiveKey []byte) (*LocalRecord, bool, error) {
	var cfg LocalConfig
	if err := pool.QueryRow(ctx,
		`SELECT enabled, frequency, time_zone, retain_count FROM local_backup_config WHERE id = true`,
	).Scan(&cfg.Enabled, &cfg.Frequency, &cfg.TimeZone, &cfg.RetainCount); err != nil {
		return nil, false, fmt.Errorf("load local backup schedule: %w", err)
	}
	if !cfg.Enabled {
		return nil, false, nil
	}
	location, err := time.LoadLocation(cfg.TimeZone)
	if err != nil {
		return nil, false, fmt.Errorf("load backup time zone: %w", err)
	}
	now := time.Now().In(location)
	period := backupPeriod(cfg.Frequency, now)
	id := uuid.NewString()
	fileName := localBackupFileName(cfg.Frequency, now, id)
	rec := &LocalRecord{
		ID: id, Source: "scheduled", Frequency: &cfg.Frequency, Status: "pending",
		FileName: fileName, StartedAt: now,
	}
	err = pool.QueryRow(ctx, `
		INSERT INTO local_backup_history (id, source, frequency, period_key, status, file_name, started_at)
		VALUES ($1, 'scheduled', $2, $3, 'pending', $4, now())
		ON CONFLICT (frequency, period_key) DO UPDATE
		SET id = EXCLUDED.id, status = 'pending', file_name = EXCLUDED.file_name,
		    size_bytes = NULL, sha256 = NULL, error = NULL, started_at = now(), completed_at = NULL
		WHERE local_backup_history.status = 'failed'
		   OR (local_backup_history.status = 'pending'
		       AND local_backup_history.started_at < now() - interval '30 minutes')
		RETURNING id`,
		id, cfg.Frequency, period, fileName,
	).Scan(&rec.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("reserve scheduled backup period: %w", err)
	}
	rec.StartedAt = time.Now()
	returned, err := runLocalBackup(ctx, pool, directory, databaseURL, archiveKey, rec)
	return returned, true, err
}

func runLocalBackup(ctx context.Context, pool *pgxpool.Pool, directory, databaseURL string, archiveKey []byte, rec *LocalRecord) (*LocalRecord, error) {
	if len(archiveKey) != 32 {
		return failLocalBackup(ctx, pool, rec, errors.New("server encryption key is unavailable"))
	}
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return failLocalBackup(ctx, pool, rec, fmt.Errorf("create backup storage directory: %w", err))
	}
	if err := os.Chmod(directory, 0o700); err != nil {
		return failLocalBackup(ctx, pool, rec, fmt.Errorf("secure backup storage directory: %w", err))
	}

	path := filepath.Join(directory, rec.FileName)
	if err := dumpEncryptedToFile(ctx, databaseURL, path, archiveKey); err != nil {
		return failLocalBackup(ctx, pool, rec, err)
	}
	size, err := fileSize(path)
	if err != nil {
		os.Remove(path)
		return failLocalBackup(ctx, pool, rec, err)
	}
	checksum, err := sha256File(path)
	if err != nil {
		os.Remove(path)
		return failLocalBackup(ctx, pool, rec, fmt.Errorf("checksum encrypted backup: %w", err))
	}
	if err := verifyEncryptedDump(ctx, path, archiveKey); err != nil {
		os.Remove(path)
		return failLocalBackup(ctx, pool, rec, err)
	}

	completed := time.Now()
	rec.Status = "verified"
	rec.SizeBytes = &size
	rec.SHA256 = &checksum
	rec.CompletedAt = &completed
	if _, err := pool.Exec(ctx, `
		UPDATE local_backup_history
		SET status = 'verified', size_bytes = $2, sha256 = $3, completed_at = $4
		WHERE id = $1`, rec.ID, size, checksum, completed); err != nil {
		if removeErr := os.Remove(path); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			return nil, fmt.Errorf("record verified local backup: %w (also failed to remove unrecorded file: %v)", err, removeErr)
		}
		return nil, fmt.Errorf("record verified local backup: %w", err)
	}

	var retention int
	if err := pool.QueryRow(ctx,
		`SELECT retain_count FROM local_backup_config WHERE id = true`,
	).Scan(&retention); err != nil {
		return rec, fmt.Errorf("backup succeeded but could not load retention setting: %w", err)
	}
	if err := enforceLocalRetention(ctx, pool, directory, retention); err != nil {
		return rec, fmt.Errorf("backup succeeded but retention cleanup failed: %w", err)
	}
	return rec, nil
}

func failLocalBackup(ctx context.Context, pool *pgxpool.Pool, rec *LocalRecord, cause error) (*LocalRecord, error) {
	message := cause.Error()
	if _, err := pool.Exec(ctx,
		`UPDATE local_backup_history SET status = 'failed', error = $2, completed_at = now() WHERE id = $1`,
		rec.ID, message,
	); err != nil {
		return nil, fmt.Errorf("%w (also failed to record backup failure: %v)", cause, err)
	}
	return nil, cause
}

func enforceLocalRetention(ctx context.Context, pool *pgxpool.Pool, directory string, retain int) error {
	rows, err := pool.Query(ctx, `
		SELECT id, file_name FROM local_backup_history
		WHERE status = 'verified'
		ORDER BY completed_at DESC
		OFFSET $1`, retain)
	if err != nil {
		return fmt.Errorf("list local backups beyond retention: %w", err)
	}
	type staleBackup struct{ id, fileName string }
	var stale []staleBackup
	for rows.Next() {
		var rec staleBackup
		if err := rows.Scan(&rec.id, &rec.fileName); err != nil {
			rows.Close()
			return fmt.Errorf("scan stale local backup: %w", err)
		}
		stale = append(stale, rec)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return fmt.Errorf("read stale local backups: %w", err)
	}
	for _, rec := range stale {
		path, err := safeBackupPath(directory, rec.fileName)
		if err != nil {
			return err
		}
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("remove expired backup file: %w", err)
		}
		if _, err := pool.Exec(ctx, `DELETE FROM local_backup_history WHERE id = $1`, rec.id); err != nil {
			return fmt.Errorf("remove expired backup record: %w", err)
		}
	}
	return nil
}

func GetLocalBackup(ctx context.Context, pool *pgxpool.Pool, id string) (*LocalRecord, error) {
	var rec LocalRecord
	err := pool.QueryRow(ctx, `
		SELECT id, source, frequency, status, file_name, size_bytes, sha256, error, started_at, completed_at
		FROM local_backup_history WHERE id = $1`, id,
	).Scan(&rec.ID, &rec.Source, &rec.Frequency, &rec.Status, &rec.FileName, &rec.SizeBytes,
		&rec.SHA256, &rec.Error, &rec.StartedAt, &rec.CompletedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load local backup record: %w", err)
	}
	return &rec, nil
}

func OpenLocalBackup(directory string, rec LocalRecord) (*os.File, error) {
	if rec.Status != "verified" {
		return nil, errors.New("only verified backups can be downloaded or restored")
	}
	path, err := safeBackupPath(directory, rec.FileName)
	if err != nil {
		return nil, err
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open stored backup file: %w", err)
	}
	return file, nil
}

func RestoreLocalBackup(ctx context.Context, directory, databaseURL string, archiveKey []byte, rec LocalRecord) error {
	if rec.Status != "verified" {
		return errors.New("only verified backups can be restored")
	}
	encryptedPath, err := safeBackupPath(directory, rec.FileName)
	if err != nil {
		return err
	}
	return restoreEncryptedFile(ctx, databaseURL, encryptedPath, rec.SHA256, archiveKey)
}

func RestoreLocalUpload(ctx context.Context, databaseURL string, uploaded io.Reader, archiveKey []byte) error {
	tmpDir, err := os.MkdirTemp("", "kinetirx-restore-upload-")
	if err != nil {
		return fmt.Errorf("create temporary restore directory: %w", err)
	}
	defer os.RemoveAll(tmpDir)
	encryptedPath := filepath.Join(tmpDir, "upload.krxbackup")
	file, err := os.OpenFile(encryptedPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create temporary uploaded backup: %w", err)
	}
	if _, err := io.Copy(file, uploaded); err != nil {
		file.Close()
		return fmt.Errorf("save uploaded encrypted backup: %w", err)
	}
	if err := file.Close(); err != nil {
		return fmt.Errorf("close uploaded encrypted backup: %w", err)
	}
	return restoreEncryptedFile(ctx, databaseURL, encryptedPath, nil, archiveKey)
}

func restoreEncryptedFile(ctx context.Context, databaseURL, encryptedPath string, expectedChecksum *string, archiveKey []byte) error {
	tmpDir, err := os.MkdirTemp("", "kinetirx-restore-")
	if err != nil {
		return fmt.Errorf("create temporary restore directory: %w", err)
	}
	defer os.RemoveAll(tmpDir)
	if expectedChecksum != nil && *expectedChecksum != "" {
		checksum, err := sha256File(encryptedPath)
		if err != nil {
			return fmt.Errorf("checksum encrypted backup: %w", err)
		}
		if checksum != *expectedChecksum {
			return errors.New("encrypted backup checksum mismatch; refusing to restore")
		}
	}
	dumpPath := filepath.Join(tmpDir, "database.dump")
	if err := DecryptFile(encryptedPath, dumpPath, archiveKey); err != nil {
		return err
	}
	if err := validateDump(ctx, dumpPath); err != nil {
		return err
	}
	return restoreFromFile(ctx, databaseURL, dumpPath)
}

func verifyEncryptedDump(ctx context.Context, encryptedPath string, archiveKey []byte) error {
	tmpDir, err := os.MkdirTemp("", "kinetirx-backup-verify-")
	if err != nil {
		return fmt.Errorf("create backup verification directory: %w", err)
	}
	defer os.RemoveAll(tmpDir)
	dumpPath := filepath.Join(tmpDir, "database.dump")
	if err := DecryptFile(encryptedPath, dumpPath, archiveKey); err != nil {
		return err
	}
	return validateDump(ctx, dumpPath)
}

func validateDump(ctx context.Context, dumpPath string) error {
	output, err := exec.CommandContext(ctx, "pg_restore", "--list", dumpPath).CombinedOutput()
	if err != nil {
		return fmt.Errorf("backup is not a valid PostgreSQL dump: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return nil
}

func safeBackupPath(directory, fileName string) (string, error) {
	if fileName == "" || filepath.Base(fileName) != fileName || !strings.HasSuffix(fileName, ".krxbackup") {
		return "", errors.New("invalid backup file name")
	}
	return filepath.Join(directory, fileName), nil
}

func fileSize(path string) (int64, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, fmt.Errorf("read backup file size: %w", err)
	}
	return info.Size(), nil
}

func localBackupFileName(source string, now time.Time, id string) string {
	return fmt.Sprintf("kinetirx-%s-%s-%s.krxbackup", source, now.UTC().Format("20060102T150405Z"), id[:8])
}

func backupPeriod(frequency string, at time.Time) string {
	switch frequency {
	case "daily":
		return at.Format("2006-01-02")
	case "weekly":
		year, week := at.ISOWeek()
		return fmt.Sprintf("%04d-W%02d", year, week)
	case "monthly":
		return at.Format("2006-01")
	default:
		return ""
	}
}
