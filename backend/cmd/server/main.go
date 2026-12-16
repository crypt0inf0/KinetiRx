// Command server is the KinetiRx / Pharma Care Pro backend entrypoint. It
// loads configuration, connects to Postgres, applies migrations, seeds the
// initial admin account on first boot, and serves the REST API.
package main

import (
	"context"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"

	"kinetirx/backend/internal/auth"
	"kinetirx/backend/internal/backup"
	"kinetirx/backend/internal/config"
	"kinetirx/backend/internal/db"
	"kinetirx/backend/internal/handlers"
	"kinetirx/backend/internal/middleware"
	"kinetirx/backend/internal/seed"
	"kinetirx/backend/internal/web"
)

func main() {
	closeLog := initPlatformLogging()
	defer closeLog()

	if isRunningAsWindowsService() {
		if err := runWindowsService(); err != nil {
			log.Fatalf("service: %v", err)
		}
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	runServer(ctx)
}

func runServer(ctx context.Context) {
	// Environment variables set by the deployment platform take precedence.
	// The installed Windows build loads its private config from ProgramData.
	if err := loadEnvironment(); err != nil {
		log.Fatalf("startup: failed to load configuration file: %v", err)
	}

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("startup: invalid configuration: %v", err)
	}

	gin.SetMode(cfg.GinMode)
	if cfg.PostgresBinDir != "" {
		path := cfg.PostgresBinDir + string(os.PathListSeparator) + os.Getenv("PATH")
		if err := os.Setenv("PATH", path); err != nil {
			log.Fatalf("startup: failed to configure PostgreSQL tools: %v", err)
		}
	}

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("startup: failed to connect to database: %v", err)
	}
	defer pool.Close()

	migrationsDir := locateMigrationsDir()
	if err := db.Migrate(ctx, pool, os.DirFS(migrationsDir)); err != nil {
		log.Fatalf("startup: failed to apply migrations: %v", err)
	}

	var employeeCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM employees`).Scan(&employeeCount); err != nil {
		log.Fatalf("startup: failed to check employee count: %v", err)
	}
	if employeeCount == 0 {
		adminPassword, err := cfg.ValidatedAdminBootstrapPassword()
		if err != nil {
			log.Fatalf("startup: %v", err)
		}
		if adminPassword == "" {
			log.Println("startup: no employees yet and KINETIRX_ADMIN_PASSWORD is unset — visit the app to create the first admin account")
		} else {
			seeded, err := seed.SeedAdminIfEmpty(ctx, pool, adminPassword)
			if err != nil {
				log.Fatalf("startup: failed to seed admin account: %v", err)
			}
			if seeded {
				log.Println("startup: seeded initial admin employee 'Master Admin' (id=EMP-ADMIN-1)")
			}
		}
	}

	tokens := auth.NewTokenIssuer(cfg.JWTSecret, cfg.JWTAccessTokenTTL)
	deps := handlers.NewDeps(pool, tokens, cfg.GeminiAPIKey, cfg.DatabaseURL, cfg.BackupEncryptionKey, cfg.ArchiveEncryptionKey, cfg.BackupDirectory)
	if cfg.GeminiAPIKey == "" {
		log.Println("startup: GEMINI_API_KEY not set — /api/ocr/parse-bill and /api/ai/ask will return fallback responses")
	}
	if len(cfg.BackupEncryptionKey) == 0 {
		log.Println("startup: BACKUP_ENCRYPTION_KEY not set — S3 offsite backup can't be configured until it is")
	} else {
		go backup.StartScheduler(ctx, pool, cfg.BackupEncryptionKey, cfg.ArchiveEncryptionKey, cfg.DatabaseURL)
	}

	router := gin.New()
	router.Use(gin.Recovery())
	router.Use(middleware.RequestID())
	router.Use(middleware.StructuredLogger())
	router.Use(middleware.SecurityHeaders())
	router.Use(middleware.CORS(cfg.AllowedOrigins))

	handlers.RegisterRoutes(router, deps)
	if err := web.Register(router, cfg.WebDir); err != nil {
		log.Fatalf("startup: failed to configure web app: %v", err)
	}

	srv := &http.Server{
		Addr:              net.JoinHostPort(cfg.Host, cfg.Port),
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second, // generous enough for the Gemini OCR/AI round-trip
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		log.Printf("KinetiRx backend listening on :%s", cfg.Port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("shutdown: signal received, draining in-flight requests...")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown: forced to close: %v", err)
	}
	log.Println("shutdown: complete")
}

func loadEnvironment() error {
	envPath := os.Getenv("KINETIRX_ENV_FILE")
	if envPath == "" && runtime.GOOS == "windows" {
		if programData := os.Getenv("ProgramData"); programData != "" {
			envPath = filepath.Join(programData, "KinetiRx", "backend.env")
		}
	}

	if envPath == "" {
		err := godotenv.Load()
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	return godotenv.Load(envPath)
}

// locateMigrationsDir resolves the migrations directory relative to this
// source file at compile time, so `go run ./cmd/server` and the compiled
// binary both find it regardless of the process's working directory — except
// in the Docker image, where MIGRATIONS_DIR is set explicitly (see Dockerfile).
func locateMigrationsDir() string {
	if v := os.Getenv("MIGRATIONS_DIR"); v != "" {
		return v
	}
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		return "migrations"
	}
	// cmd/server/main.go -> backend/
	return filepath.Join(filepath.Dir(thisFile), "..", "..", "migrations")
}
