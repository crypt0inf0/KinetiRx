package web

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRegisterServesSPAAndLeavesUnknownAPIPathsAs404(t *testing.T) {
	gin.SetMode(gin.TestMode)
	webDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte("app shell"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(webDir, "assets"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "assets", "app.js"), []byte("asset"), 0o600); err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	if err := Register(router, webDir); err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		path       string
		statusCode int
		body       string
	}{
		{path: "/", statusCode: http.StatusOK, body: "app shell"},
		{path: "/patients", statusCode: http.StatusOK, body: "app shell"},
		{path: "/assets/app.js", statusCode: http.StatusOK, body: "asset"},
		{path: "/api/not-found", statusCode: http.StatusNotFound},
	}

	for _, test := range tests {
		t.Run(test.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
			if response.Code != test.statusCode {
				t.Fatalf("status = %d, want %d (location: %q, body: %q)", response.Code, test.statusCode, response.Header().Get("Location"), response.Body.String())
			}
			if test.body != "" && response.Body.String() != test.body {
				t.Fatalf("body = %q, want %q", response.Body.String(), test.body)
			}
		})
	}
}

func TestRegisterRequiresIndexFile(t *testing.T) {
	router := gin.New()
	if err := Register(router, t.TempDir()); err == nil {
		t.Fatal("expected an error for a web directory without index.html")
	}
}

func TestRegisterSetsSPAContentSecurityPolicy(t *testing.T) {
	gin.SetMode(gin.TestMode)
	webDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte("app shell"), 0o600); err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Header("Content-Security-Policy", "default-src 'none'")
		c.Next()
	})
	if err := Register(router, webDir); err != nil {
		t.Fatal(err)
	}

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))
	if got := response.Header().Get("Content-Security-Policy"); got != spaContentSecurityPolicy {
		t.Fatalf("SPA CSP = %q, want %q", got, spaContentSecurityPolicy)
	}
}
