package web

import (
	"fmt"
	"net/http"
	"os"
	"path"
	"strings"

	"github.com/gin-gonic/gin"
)

// Register serves the built single-page application when webDir is set.
// Leaving webDir empty preserves the API-only development server behavior.
func Register(router *gin.Engine, webDir string) error {
	if webDir == "" {
		return nil
	}

	root, err := os.OpenRoot(webDir)
	if err != nil {
		return fmt.Errorf("open web app directory: %w", err)
	}
	if _, err := root.Stat("index.html"); err != nil {
		return fmt.Errorf("read web app index: %w", err)
	}
	router.NoRoute(func(c *gin.Context) {
		requestPath := c.Request.URL.Path
		if requestPath == "/api" || strings.HasPrefix(requestPath, "/api/") {
			c.Status(http.StatusNotFound)
			return
		}
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.Status(http.StatusNotFound)
			return
		}

		name := strings.TrimPrefix(path.Clean("/"+requestPath), "/")
		if name == "" || name == "." {
			name = "index.html"
		}
		info, err := root.Stat(name)
		if err != nil || info.IsDir() {
			name = "index.html"
			info, err = root.Stat(name)
			if err != nil {
				c.Status(http.StatusNotFound)
				return
			}
		}

		file, err := root.Open(name)
		if err != nil {
			c.Status(http.StatusNotFound)
			return
		}
		defer file.Close()
		http.ServeContent(c.Writer, c.Request, name, info.ModTime(), file)
	})
	return nil
}
