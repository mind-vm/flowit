// Command flowit-run ist ein Beispielserver für die Go-Engine: Er führt Flows der Runner-Demo (`examples/runner/`)
// und der Pipeline-Demo (`examples/pipeline/`) aus und bedient beide Server-Transporte des Plugins `runner`.
// Unter-Flows (Subflow-Nodes, FL-90) löst er aus dem Feld `flows` des mitgeschickten Flows auf (Runner-Option
// `resolve`): engine.TakeBundle macht daraus den Resolver des Laufs (Feld Resolver in sse.Request/ws.Request), jeder
// Lauf sieht nur seine eigenen.
//
//	GET  /healthz                         {"service":"flowit-run","transports":["sse","websocket"]}
//	POST /runs/                                       Transport `sse`: Lauf per POST anlegen (Runner-Option `startUrl`)
//	GET  /runs/stream?runId=…                         Transport `sse`: angelegten Lauf streamen
//	GET  /runs/stream?flow=…&inputs=…&step=1&runId=…   Transport `sse`: Lauf aus der Query (Paket sse, QuerySource)
//	POST /runs/{runId}/{stop|step|resume}             Rückkanal `control` für `sse`
//	GET  /ws                                          Transport `websocket` (Paket ws)
//
// Flags (oder Umgebungsvariablen):
//
//	-addr          FLOWIT_RUN_ADDR          Adresse (Default 127.0.0.1:8787; Port 0 = frei wählen)
//	-allow-origin  FLOWIT_RUN_ALLOW_ORIGIN  Origins, die per CORS bzw. WebSocket zugreifen dürfen, Komma-getrennt
//	                                        (z. B. http://localhost:5317), `*` = alle (nur zum Entwickeln)
//	-slow          FLOWIT_RUN_SLOW          Dauer eines Teilschritts des Node-Typs `slow` (Default 400ms)
//
// Nach dem Start schreibt der Server eine Zeile `flowit-run: listening on http://HOST:PORT` auf stdout.
//
//	go run ./go/engine/ws/cmd/flowit-run -allow-origin http://localhost:5317
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
	"github.com/mind-vm/flowit/go/engine/sse"
	"github.com/mind-vm/flowit/go/engine/ws"
)

// config sind die Einstellungen des Servers.
type config struct {
	addr    string
	origins []string
	slow    time.Duration
}

func env(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

func parseConfig(args []string) (config, error) {
	fs := flag.NewFlagSet("flowit-run", flag.ContinueOnError)
	addr := fs.String("addr", env("FLOWIT_RUN_ADDR", "127.0.0.1:8787"), "Adresse host:port")
	origins := fs.String("allow-origin", env("FLOWIT_RUN_ALLOW_ORIGIN", ""), "erlaubte Origins, Komma-getrennt, * = alle")
	slowDef, err := time.ParseDuration(env("FLOWIT_RUN_SLOW", "400ms"))
	if err != nil {
		return config{}, fmt.Errorf("FLOWIT_RUN_SLOW: %w", err)
	}
	slow := fs.Duration("slow", slowDef, "Dauer eines Teilschritts von slow")
	if err := fs.Parse(args); err != nil {
		return config{}, err
	}
	c := config{addr: *addr, slow: *slow}
	for _, o := range strings.Split(*origins, ",") {
		if o = strings.TrimRight(strings.TrimSpace(o), "/"); o != "" {
			c.origins = append(c.origins, o)
		}
	}
	return c, nil
}

// noFlows ist der Resolver der Engine für Läufe ohne Bündel: Ein Subflow-Node endet mit `resolve: unknown flow …`
// (statt als unbekannter Node-Typ). Läufe mit Bündel nutzen dessen Resolver (RunOptions.Resolver hat Vorrang).
func noFlows(_ context.Context, id string) (flowjson.Flow, error) {
	return flowjson.Flow{}, fmt.Errorf("unknown flow %q", id)
}

// handler baut die Routen des Servers.
func handler(c config) http.Handler {
	e := engine.New(demoTypes(c.slow), engine.WithResolver(noFlows))
	logStart := func(r *http.Request, run *engine.Run) {
		log.Printf("Lauf %s gestartet (%s)", run.ID(), r.URL.Path)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"service": "flowit-run", "transports": []string{"sse", "websocket"}})
	})
	mux.Handle("/runs/", http.StripPrefix("/runs", sse.New(e, sse.Options{
		OnStart: logStart,
		// Lauf aus der Query bzw. per POST angelegt: Unter-Flows aus `flow.flows` als Resolver des Laufs.
		Source: func(r *http.Request) (sse.Request, error) {
			req, err := sse.QuerySource(r)
			if err == nil {
				req.Resolver, err = engine.TakeBundle(&req.Flow)
			}
			return req, err
		},
		Prepare: func(_ *http.Request, req *sse.Request) (err error) {
			req.Resolver, err = engine.TakeBundle(&req.Flow)
			return err
		},
	})))
	wsOpts := ws.Options{
		OnStart:        logStart,
		OriginPatterns: c.origins,
		Prepare: func(_ *http.Request, req *ws.Request) (err error) {
			req.Resolver, err = engine.TakeBundle(&req.Flow)
			return err
		},
	}
	if slices.Contains(c.origins, "*") {
		wsOpts.OriginPatterns = []string{"*"}
	}
	mux.Handle("GET /ws", ws.New(e, wsOpts))
	return cors(c.origins, mux)
}

// cors erlaubt den Origins in allowed den Zugriff auf Strom und Steuerung (EventSource und fetch ohne Credentials).
func cors(allowed []string, next http.Handler) http.Handler {
	all := slices.Contains(allowed, "*")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && (all || slices.Contains(allowed, origin)) {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Add("Vary", "Origin")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Allow-Methods", "GET, POST")
				h.Set("Access-Control-Allow-Headers", "Content-Type")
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
	ln, err := net.Listen("tcp", c.addr)
	if err != nil {
		log.Fatal(err)
	}
	srv := &http.Server{Handler: handler(c), ReadHeaderTimeout: 10 * time.Second}
	fmt.Printf("flowit-run: listening on http://%s\n", ln.Addr())

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx) // offene Ströme: nach der Frist hart schließen
		_ = srv.Close()
	}()
	if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
