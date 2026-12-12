// Package ws ist die Server-Seite des Runner-Transports `websocket` (FL-85): eine Verbindung je Lauf. Der Client
// schickt zuerst `{"type":"run","flow":FlowJSON,"inputs":{…},"step":false}`, danach Befehle
// `{"type":"stop"|"step"|"resume","runId":"…"}`; der Server sendet jede RunMessage als Text-Frame (JSON) und schließt
// nach `run.end`/`run.error` mit 1000.
//
// Eigenes Go-Modul (`github.com/mind-vm/flowit/go/engine/ws`), weil die Standardbibliothek keinen WebSocket-Server hat:
// einzige Abhängigkeit ist github.com/coder/websocket; `engine` und `sse` bleiben ohne Abhängigkeiten.
//
// Origin: Browser-Verbindungen sind nur von der eigenen Origin erlaubt (Schutz vor Cross-Site-WebSocket-Hijacking);
// weitere Origins gibt Options.OriginPatterns frei. Anfragen ohne Origin-Header (keine Browser) sind erlaubt.
//
// Schließt der Client die Verbindung vor dem Ende, wird der Lauf gestoppt (der Runner meldet `connection closed`).
package ws

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Request ist der Startbefehl `{type:'run'}` (JS: `RunRequest`).
type Request struct {
	Flow   flowjson.Flow
	Inputs map[string]engine.Values
	Step   bool
	// RunID ist optional (Feld `runId` im Startbefehl); leer heißt: die Engine vergibt eine.
	RunID string
	// Resolver löst die Unter-Flows dieses Laufs auf (RunOptions.Resolver, Vorrang vor engine.WithResolver); nil: der
	// der Engine. Setzt Options.Prepare, z. B. mit engine.TakeBundle aus `flow.flows`.
	Resolver engine.Resolver
}

// RejectedRunID ist die `runId` der `run.error`-Nachricht, mit der ein ungültiger Startbefehl abgelehnt wird.
const RejectedRunID = "rejected"

// Options konfigurieren den Handler. Null-Werte sind sinnvolle Defaults.
type Options struct {
	// OriginPatterns gibt weitere Origins frei (Muster wie in coder/websocket: `localhost:5173`, `*.example.com`
	// oder mit Schema `http://127.0.0.1:5173`). Leer: nur die eigene Origin.
	OriginPatterns []string
	// ReadLimit begrenzt die Größe eines eingehenden Frames (Default 8 MiB; der Flow steckt im Startbefehl).
	ReadLimit int64
	// StartTimeout ist, wie lange der Handler auf den Startbefehl wartet (Default 30 s); danach schließt er.
	StartTimeout time.Duration
	// WriteTimeout begrenzt das Senden eines Frames (Default 10 s); läuft es ab, gilt der Client als weg.
	WriteTimeout time.Duration
	// Prepare prüft oder ändert den Startbefehl vor dem Lauf (z. B. Berechtigung, Flow aus eigener Quelle); ein Fehler
	// lehnt ihn ab (`run.error` mit dem Text). Optional.
	Prepare func(r *http.Request, req *Request) error
	// OnStart wird mit jedem gestarteten Lauf aufgerufen; optional.
	OnStart func(r *http.Request, run *engine.Run)
}

// Handler bedient den Transport `websocket` für eine Engine.
type Handler struct {
	e    *engine.Engine
	opts Options
}

// New legt einen Handler an.
func New(e *engine.Engine, opts Options) *Handler {
	if opts.ReadLimit == 0 {
		opts.ReadLimit = 8 << 20
	}
	if opts.StartTimeout == 0 {
		opts.StartTimeout = 30 * time.Second
	}
	if opts.WriteTimeout == 0 {
		opts.WriteTimeout = 10 * time.Second
	}
	return &Handler{e: e, opts: opts}
}

// command ist ein eingehender Frame.
type command struct {
	Type   string                   `json:"type"`
	RunID  string                   `json:"runId"`
	Flow   json.RawMessage          `json:"flow"`
	Inputs map[string]engine.Values `json:"inputs"`
	Step   bool                     `json:"step"`
}

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,128}$`)

func parseStart(data []byte) (Request, error) {
	var c command
	if err := json.Unmarshal(data, &c); err != nil {
		return Request{}, fmt.Errorf("invalid request: %w", err)
	}
	if c.Type != "run" {
		return Request{}, fmt.Errorf("invalid request: expected type \"run\", got %q", c.Type)
	}
	if len(c.Flow) == 0 || string(c.Flow) == "null" {
		return Request{}, errors.New("invalid request: missing flow")
	}
	f, err := flowjson.Parse(c.Flow)
	if err != nil {
		return Request{}, fmt.Errorf("invalid flow: %w", err)
	}
	if c.RunID != "" && !idPattern.MatchString(c.RunID) {
		return Request{}, errors.New("invalid request: invalid runId")
	}
	return Request{Flow: f, Inputs: c.Inputs, Step: c.Step, RunID: c.RunID}, nil
}

// ServeHTTP nimmt die WebSocket-Verbindung an und führt genau einen Lauf aus.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: h.opts.OriginPatterns})
	if err != nil {
		return // Accept hat schon geantwortet (z. B. 403 bei fremder Origin)
	}
	defer c.CloseNow()
	c.SetReadLimit(h.opts.ReadLimit)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	sctx, scancel := context.WithTimeout(ctx, h.opts.StartTimeout)
	typ, data, err := c.Read(sctx)
	scancel()
	if err != nil {
		return // Client weg, zu großer Frame oder Zeit abgelaufen (coder/websocket schließt dann die Verbindung)
	}
	var req Request
	if typ != websocket.MessageText {
		err = errors.New("invalid request: expected a text frame")
	} else {
		req, err = parseStart(data)
	}
	if err == nil && h.opts.Prepare != nil {
		err = h.opts.Prepare(r, &req)
	}
	if err != nil {
		h.reject(ctx, c, err)
		return
	}

	run := h.e.Start(ctx, req.Flow, engine.RunOptions{Inputs: req.Inputs, Step: req.Step, RunID: req.RunID, Resolver: req.Resolver})
	if h.opts.OnStart != nil {
		h.opts.OnStart(r, run)
	}

	// Befehle lesen, bis die Verbindung endet; ein Lesefehler (Client weg) stoppt den Lauf.
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		for {
			_, data, err := c.Read(ctx)
			if err != nil {
				cancel()
				return
			}
			var cmd command
			if json.Unmarshal(data, &cmd) != nil || (cmd.RunID != "" && cmd.RunID != run.ID()) {
				continue // ungültig oder fremder Lauf: verwerfen
			}
			switch cmd.Type {
			case "stop":
				run.Stop()
			case "step":
				run.Step()
			case "resume":
				run.Resume()
			}
		}
	}()

	alive := true
	for m := range run.Messages() {
		if !alive {
			continue // Client weg: Lauf ist gestoppt, Rest nur abholen
		}
		if err := h.write(ctx, c, m); err != nil {
			alive = false
			cancel()
		}
	}
	if alive {
		_ = c.Close(websocket.StatusNormalClosure, "run ended")
	}
	cancel()
	<-readDone
}

func (h *Handler) write(ctx context.Context, c *websocket.Conn, m engine.RunMessage) error {
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	wctx, cancel := context.WithTimeout(ctx, h.opts.WriteTimeout)
	defer cancel()
	return c.Write(wctx, websocket.MessageText, b)
}

// reject meldet einen ungültigen Startbefehl als `run.error` (der Runner zeigt die Meldung) und schließt mit 1008.
func (h *Handler) reject(ctx context.Context, c *websocket.Conn, err error) {
	msg := err.Error()
	_ = h.write(ctx, c, engine.RunMessage{Type: engine.TypeRunError, RunID: RejectedRunID, Message: msg})
	reason := msg
	if len(reason) > 120 { // Close-Grund: höchstens 123 Bytes, an einer Zeichengrenze kürzen
		reason = strings.ToValidUTF8(reason[:120], "")
	}
	_ = c.Close(websocket.StatusPolicyViolation, reason)
}
