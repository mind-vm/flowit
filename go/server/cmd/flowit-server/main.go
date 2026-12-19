// Command flowit-server ist der Server der Flowit-App (Etappe 7): Connect-Dienste für Flows, Bausteine und Läufe der
// Go-Engine, dazu auf Wunsch die gebaute App (`web/app/dist`) als statische Dateien mit SPA-Fallback.
//
//	/flowit.v1.FlowService/*     Flows speichern (Datei je Flow unter -data)
//	/flowit.v1.CatalogService/*  Pin-Typen und Palette der Engine
//	/flowit.v1.RunService/*      Läufe (StartRun als Server-Stream, ControlRun)
//	/healthz                     {"service":"flowit-server"}
//	/                            -static: index.html und Assets der App
//
// Flags (oder Umgebungsvariablen):
//
//	-addr          FLOWIT_SERVER_ADDR          Adresse (Default 127.0.0.1:8788; Port 0 = frei wählen)
//	-data          FLOWIT_SERVER_DATA          Verzeichnis der Flows (Default ./data; "-" = nur im Speicher)
//	-static        FLOWIT_SERVER_STATIC        gebaute App ausliefern (z. B. web/app/dist); leer = nur API
//	-allow-origin  FLOWIT_SERVER_ALLOW_ORIGIN  Origins für CORS, Komma-getrennt, `*` = alle (nur zum Entwickeln;
//	                                           mit dem Vite-Proxy nicht nötig)
//	-slow          FLOWIT_SERVER_SLOW          Dauer eines Teilschritts von `slow` (Default 400ms)
//
// HTTP/1.1 und HTTP/2 ohne TLS (h2c), damit auch gRPC-Clients ohne Proxy gehen.
//
//	go run ./go/server/cmd/flowit-server -static web/app/dist
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
	"github.com/mind-vm/flowit/go/server/api"
	"github.com/mind-vm/flowit/go/server/catalog"
	"github.com/mind-vm/flowit/go/server/store"
)

type config struct {
	addr    string
	data    string
	static  string
	origins []string
	slow    time.Duration
	// controlWait: RunServer.ControlWait (0 = Default 5 s); Tests verkürzen ihn.
	controlWait time.Duration
}

func env(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

func parseConfig(args []string) (config, error) {
	fs := flag.NewFlagSet("flowit-server", flag.ContinueOnError)
	addr := fs.String("addr", env("FLOWIT_SERVER_ADDR", "127.0.0.1:8788"), "Adresse host:port")
	data := fs.String("data", env("FLOWIT_SERVER_DATA", "data"), `Verzeichnis der Flows ("-" = nur im Speicher)`)
	static := fs.String("static", env("FLOWIT_SERVER_STATIC", ""), "Verzeichnis der gebauten App")
	origins := fs.String("allow-origin", env("FLOWIT_SERVER_ALLOW_ORIGIN", ""), "erlaubte Origins, Komma-getrennt, * = alle")
	slowDef, err := time.ParseDuration(env("FLOWIT_SERVER_SLOW", "400ms"))
	if err != nil {
		return config{}, fmt.Errorf("FLOWIT_SERVER_SLOW: %w", err)
	}
	slow := fs.Duration("slow", slowDef, "Dauer eines Teilschritts von slow")
	if err := fs.Parse(args); err != nil {
		return config{}, err
	}
	c := config{addr: *addr, data: *data, static: *static, slow: *slow}
	if c.data == "-" {
		c.data = ""
	}
	for _, o := range strings.Split(*origins, ",") {
		if o = strings.TrimRight(strings.TrimSpace(o), "/"); o != "" {
			c.origins = append(c.origins, o)
		}
	}
	return c, nil
}

// noFlows: Läufe ohne mitgeschickte Unter-Flows enden an einem Subflow-Node mit `resolve: unknown flow …`.
func noFlows(_ context.Context, id string) (flowjson.Flow, error) {
	return flowjson.Flow{}, fmt.Errorf("unknown flow %q", id)
}

// seed legt die Beispiel-Flows an, wenn der Speicher leer ist.
func seed(s *store.Store) error {
	if len(s.List()) > 0 {
		return nil
	}
	seeds, err := catalog.Seeds()
	if err != nil {
		return err
	}
	for _, sd := range seeds {
		if _, err := s.Create(sd.Name, sd.Mode, sd.Document); err != nil {
			return fmt.Errorf("seed %s: %w", sd.Name, err)
		}
	}
	return nil
}

func handler(c config, st *store.Store) (http.Handler, error) {
	cat, err := catalog.Load()
	if err != nil {
		return nil, err
	}
	catSrv, err := api.NewCatalogServer(cat)
	if err != nil {
		return nil, err
	}
	mux := api.Handler(api.Services{
		Flows:   &api.FlowServer{Store: st},
		Catalog: catSrv,
		Runs:    &api.RunServer{Engine: engine.New(catalog.NodeTypes(c.slow), engine.WithResolver(noFlows)), ControlWait: c.controlWait},
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"service": "flowit-server"})
	})
	if c.static != "" {
		if _, err := os.Stat(path.Join(c.static, "index.html")); err != nil {
			return nil, fmt.Errorf("-static: %w", err)
		}
		mux.Handle("/", spa(os.DirFS(c.static)))
	}
	return cors(c.origins, mux), nil
}

// spa liefert Dateien aus fsys; unbekannte Pfade ohne Dateiendung bekommen index.html (Routen des Routers).
func spa(fsys fs.FS) http.Handler {
	files := http.FileServerFS(fsys)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		if _, err := fs.Stat(fsys, p); err != nil && path.Ext(p) == "" {
			http.ServeFileFS(w, r, fsys, "index.html")
			return
		}
		if strings.HasPrefix(p, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	})
}

// cors erlaubt den Origins in allowed Connect-Aufrufe aus dem Browser (ohne Credentials).
func cors(allowed []string, next http.Handler) http.Handler {
	if len(allowed) == 0 {
		return next
	}
	all := slices.Contains(allowed, "*")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && (all || slices.Contains(allowed, origin)) {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Add("Vary", "Origin")
			h.Set("Access-Control-Expose-Headers", "Grpc-Status, Grpc-Message, Grpc-Status-Details-Bin")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Allow-Methods", "GET, POST")
				h.Set("Access-Control-Allow-Headers", "Content-Type, Connect-Protocol-Version, Connect-Timeout-Ms, Grpc-Timeout, X-Grpc-Web, X-User-Agent")
				h.Set("Access-Control-Max-Age", "7200")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	c, err := parseConfig(os.Args[1:])
	if err != nil {
		os.Exit(2)
	}
	st, err := store.Open(c.data)
	if err != nil {
		log.Fatal(err)
	}
	if err := seed(st); err != nil {
		log.Fatal(err)
	}
	h, err := handler(c, st)
	if err != nil {
		log.Fatal(err)
	}
	ln, err := net.Listen("tcp", c.addr)
	if err != nil {
		log.Fatal(err)
	}
	var protocols http.Protocols
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, Protocols: &protocols}
	slog.Info("flowit-server: listening", "url", "http://"+ln.Addr().String(), "data", c.data, "static", c.static)
	fmt.Printf("flowit-server: listening on http://%s\n", ln.Addr())

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
		_ = srv.Close()
	}()
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
