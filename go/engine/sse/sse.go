// Package sse ist die Server-Seite des Runner-Transports `sse` (FL-85): Ein GET startet einen Lauf und streamt jede
// RunMessage als Server-Sent Event (`data: {...}\n\n`); Stop, Einzelschritt und Weiterlaufen kommen als POST an einen
// Steuer-Endpunkt (Rückkanal `control` des Plugins `runner`). Nur Standardbibliothek.
//
// Routen relativ zum Einhängepunkt (z. B. `mux.Handle("/runs/", http.StripPrefix("/runs", srv))`):
//
//	GET  /stream?flow=<FlowJSON>&inputs=<JSON>&step=1&runId=<ID>   Lauf starten, Nachrichten streamen
//	POST /{runId}/{stop|step|resume}                               Lauf steuern (204, 404 unbekannt, 400 Befehl)
//
// Woher Flow und Eingaben kommen, bestimmt Options.Source (Default: Query-Parameter wie oben, siehe QuerySource).
//
// Die Lauf-ID kann der Client vorgeben (`runId`), weil der Runner seinen Rückkanal schon aufruft, bevor `run.start`
// angekommen ist (Einzelschritt ab dem ersten Node). Ein Steuerbefehl für eine noch unbekannte ID wartet bis zu
// Options.ControlWait darauf, dass der Strom den Lauf anlegt.
//
// Bricht der Client die Verbindung ab, wird der Lauf gestoppt: Der Runner wertet den Abbruch als Ende des Laufs
// (`connection lost`), niemand könnte ihn danach noch sehen oder steuern.
package sse

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sync"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Request ist das, was ein Lauf braucht (JS: `RunRequest` aus `src/plugins/runner/transports.ts`).
type Request struct {
	Flow   flowjson.Flow
	Inputs map[string]engine.Values
	Step   bool
	// RunID ist optional; leer heißt: die Engine vergibt eine.
	RunID string
}

// Source liest einen Request aus der HTTP-Anfrage. Ein Fehler wird mit 400 und seinem Text beantwortet; ein Fehler
// vom Typ *HTTPError mit dessen Status.
type Source func(r *http.Request) (Request, error)

// HTTPError ist ein Fehler aus Source mit eigenem HTTP-Status (z. B. 404 für einen unbekannten gespeicherten Flow).
type HTTPError struct {
	Status int
	Err    error
}

func (e *HTTPError) Error() string { return e.Err.Error() }
func (e *HTTPError) Unwrap() error { return e.Err }

// Options konfigurieren den Server. Null-Werte sind sinnvolle Defaults.
type Options struct {
	// Source liest Flow, Eingaben, Einzelschritt und Lauf-ID aus der Anfrage (Default: QuerySource).
	Source Source
	// Heartbeat ist der Abstand der Kommentarzeilen `: ping`, die Proxys die Verbindung offen halten lassen
	// (Default 15 s, negativ: aus).
	Heartbeat time.Duration
	// ControlWait ist, wie lange ein Steuerbefehl auf einen noch nicht angelegten Lauf wartet (Default 5 s,
	// negativ: gar nicht).
	ControlWait time.Duration
	// OnStart wird mit jedem gestarteten Lauf aufgerufen (z. B. für Logging); optional.
	OnStart func(r *http.Request, run *engine.Run)
}

// Server bedient den Transport `sse` für eine Engine. Er ist ein http.Handler; mehrere Läufe dürfen parallel laufen.
type Server struct {
	e    *engine.Engine
	opts Options
	mux  *http.ServeMux
	reg  Registry
}

// New legt einen Server an.
func New(e *engine.Engine, opts Options) *Server {
	if opts.Source == nil {
		opts.Source = QuerySource
	}
	if opts.Heartbeat == 0 {
		opts.Heartbeat = 15 * time.Second
	}
	if opts.ControlWait == 0 {
		opts.ControlWait = 5 * time.Second
	}
	s := &Server{e: e, opts: opts, mux: http.NewServeMux()}
	s.mux.HandleFunc("GET /stream", s.stream)
	s.mux.HandleFunc("POST /{runId}/{cmd}", s.control)
	return s
}

// ServeHTTP bedient `GET /stream` und `POST /{runId}/{cmd}`.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.mux.ServeHTTP(w, r) }

// Registry liefert die laufenden Läufe dieses Servers (z. B. für eine eigene Steuerung).
func (s *Server) Registry() *Registry { return &s.reg }

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,128}$`)

// ValidRunID meldet, ob id als vom Client vorgegebene Lauf-ID erlaubt ist (1..128 Zeichen aus `A-Za-z0-9_.:-`).
func ValidRunID(id string) bool { return idPattern.MatchString(id) }

// QuerySource liest den Lauf aus Query-Parametern, so wie ihn eine `url(req)`-Funktion des Runners bauen kann:
// `flow` (FlowJSON, Pflicht), `inputs` (JSON-Objekt, optional), `step` (`1`/`true`), `runId` (optional).
func QuerySource(r *http.Request) (Request, error) {
	q := r.URL.Query()
	var req Request
	raw := q.Get("flow")
	if raw == "" {
		return req, errors.New("missing parameter flow")
	}
	f, err := flowjson.Parse([]byte(raw))
	if err != nil {
		return req, fmt.Errorf("invalid flow: %w", err)
	}
	req.Flow = f
	if in := q.Get("inputs"); in != "" {
		if err := json.Unmarshal([]byte(in), &req.Inputs); err != nil {
			return req, fmt.Errorf("invalid inputs: %w", err)
		}
	}
	switch q.Get("step") {
	case "", "0", "false":
	case "1", "true":
		req.Step = true
	default:
		return req, errors.New("invalid step: use 1 or 0")
	}
	req.RunID = q.Get("runId")
	return req, nil
}

func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	req, err := s.opts.Source(r)
	if err != nil {
		status := http.StatusBadRequest
		var he *HTTPError
		if errors.As(err, &he) && he.Status != 0 {
			status = he.Status
		}
		http.Error(w, err.Error(), status)
		return
	}
	if req.RunID != "" && !ValidRunID(req.RunID) {
		http.Error(w, "invalid runId", http.StatusBadRequest)
		return
	}
	rc := http.NewResponseController(w)

	// Der Lauf hängt am Request-Kontext: Abbruch des Clients stoppt ihn (Meldung `stopped`).
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	run := s.e.Start(ctx, req.Flow, engine.RunOptions{Inputs: req.Inputs, Step: req.Step, RunID: req.RunID})
	if !s.reg.add(run) {
		run.Stop()
		drain(run.Messages())
		http.Error(w, "runId already in use", http.StatusConflict)
		return
	}
	defer s.reg.remove(run)
	if s.opts.OnStart != nil {
		s.opts.OnStart(r, run)
	}

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no") // nginx: nicht puffern
	w.WriteHeader(http.StatusOK)
	ok := rc.Flush() == nil

	var tick <-chan time.Time
	if s.opts.Heartbeat > 0 {
		t := time.NewTicker(s.opts.Heartbeat)
		defer t.Stop()
		tick = t.C
	}
	msgs := run.Messages()
	for {
		select {
		case m, more := <-msgs:
			if !more {
				return
			}
			if !ok {
				continue // Client weg: Lauf ist gestoppt, Rest nur abholen
			}
			b, err := json.Marshal(m)
			if err == nil {
				_, err = fmt.Fprintf(w, "data: %s\n\n", b)
			}
			if err == nil {
				err = rc.Flush()
			}
			if err != nil {
				ok = false
				cancel()
			}
		case <-tick:
			if ok {
				if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil || rc.Flush() != nil {
					ok = false
					cancel()
				}
			}
		}
	}
}

func drain(ch <-chan engine.RunMessage) {
	for range ch {
	}
}

func (s *Server) control(w http.ResponseWriter, r *http.Request) {
	id, cmd := r.PathValue("runId"), r.PathValue("cmd")
	var apply func(*engine.Run)
	switch cmd {
	case "stop":
		apply = (*engine.Run).Stop
	case "step":
		apply = (*engine.Run).Step
	case "resume":
		apply = (*engine.Run).Resume
	default:
		http.Error(w, "unknown command (stop, step, resume)", http.StatusBadRequest)
		return
	}
	run := s.reg.wait(r.Context(), id, s.opts.ControlWait)
	if run == nil {
		http.Error(w, "unknown run", http.StatusNotFound)
		return
	}
	apply(run)
	w.WriteHeader(http.StatusNoContent)
}

// Registry hält die laufenden Läufe nach Lauf-ID. Der Null-Wert ist bereit. Ein Lauf ist eingetragen, solange sein
// Strom offen ist.
type Registry struct {
	mu      sync.Mutex
	runs    map[string]*engine.Run
	changed chan struct{} // wird bei jedem Eintrag geschlossen und ersetzt
}

// Get liefert den Lauf mit dieser ID oder nil.
func (g *Registry) Get(id string) *engine.Run {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.runs[id]
}

// Len ist die Zahl der eingetragenen Läufe.
func (g *Registry) Len() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.runs)
}

func (g *Registry) add(run *engine.Run) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.runs == nil {
		g.runs = map[string]*engine.Run{}
	}
	if _, dup := g.runs[run.ID()]; dup {
		return false
	}
	g.runs[run.ID()] = run
	if g.changed != nil {
		close(g.changed)
		g.changed = nil
	}
	return true
}

func (g *Registry) remove(run *engine.Run) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.runs[run.ID()] == run {
		delete(g.runs, run.ID())
	}
}

// wait liefert den Lauf mit dieser ID; ist er noch nicht eingetragen, wartet es bis zu d darauf.
func (g *Registry) wait(ctx context.Context, id string, d time.Duration) *engine.Run {
	var timeout <-chan time.Time
	if d > 0 {
		t := time.NewTimer(d)
		defer t.Stop()
		timeout = t.C
	}
	for {
		g.mu.Lock()
		run := g.runs[id]
		if run != nil || d <= 0 {
			g.mu.Unlock()
			return run
		}
		if g.changed == nil {
			g.changed = make(chan struct{})
		}
		ch := g.changed
		g.mu.Unlock()
		select {
		case <-ch:
		case <-timeout:
			return g.Get(id)
		case <-ctx.Done():
			return nil
		}
	}
}
