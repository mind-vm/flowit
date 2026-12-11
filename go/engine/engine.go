// Package engine führt FlowJSON-Dokumente nach der Semantik aus `docs/runner.md` aus und meldet den Lauf als
// RunMessage-Folge (Laufprotokoll FL-71). Es ist die Go-Fassung der JS-Referenz-Engine `src/engine/engine.ts`;
// beide prüfen sich gegen dieselben Konformitätsfälle `tests/engine-cases/*.json` (FL-79, FL-83).
//
// Stand P46: Dataflow vollständig (Eingänge, Edge-Werte, Arrays bei mehreren Edges, fehlende Ausgänge, Fehler mit
// nachgelagert `skipped`, Zyklen vor dem Start abgelehnt), dazu Stop und Einzelschritt für Dataflow. Controlflow
// (Exec-Pins) folgt mit P47; bis dahin endet ein Lauf mit Exec-Pins sofort mit `run.error` und der Meldung
// ErrControlflowUnsupported.
//
// Nur Standardbibliothek. Node-Typen laufen je in einer eigenen Goroutine (unabhängige Nodes parallel); alle
// Nachrichten entstehen in einer Goroutine je Lauf und kommen in Protokollreihenfolge an.
package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strconv"
	"time"

	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Values sind Ein- oder Ausgänge eines Nodes: `{ [handleId]: Wert }`.
//
// Werte sind JSON-Werte in der Form von encoding/json (float64, string, bool, nil, []any, map[string]any); Node-Typen
// dürfen beliebige JSON-serialisierbare Go-Werte liefern, sie fließen unverändert über die Edges. Ein Schlüssel, der in
// den Ausgängen fehlt, heißt „kein Wert“ (JS: `undefined`); ein Schlüssel mit nil ist der Wert JSON null.
type Values map[string]any

// Ctx ist der Kontext eines laufenden Nodes (JS: `EngineContext`).
type Ctx interface {
	// Context wird bei Stop (oder Abbruch des Start-Kontexts) beendet; lange Arbeit sollte darauf hören.
	Context() context.Context
	// Node ist der Node im Dokument (z. B. für `data`).
	Node() flowjson.Node
	NodeID() string
	RunID() string
	// Progress meldet Fortschritt 0..1 (`node.status: running` mit `progress`); andere Werte werden ignoriert.
	Progress(p float64)
	// Message meldet einen Text am laufenden Node (`node.status: running` mit `message`).
	Message(text string)
	// Log schreibt frei an RunOptions.OnLog (nicht ins Laufprotokoll).
	Log(args ...any)
}

// NodeType führt einen Node aus. Rückgabe: Ausgänge nach Handle; ein Fehler macht den Node `error` (Meldung =
// err.Error()). Ein panic gilt als Fehler.
type NodeType func(ctx Ctx, in Values) (Values, error)

// NodeTypes ordnet Namen Node-Typen zu. Der Name eines Nodes ist `data.op` (falls Text), sonst `node.type`
// (änderbar mit WithTypeOf).
type NodeTypes map[string]NodeType

// Option konfiguriert eine Engine.
type Option func(*Engine)

// WithTypeOf setzt eine eigene Zuordnung Node → Name in NodeTypes.
func WithTypeOf(f func(flowjson.Node) string) Option {
	return func(e *Engine) { e.typeOf = f }
}

// Engine führt Flows aus. Sie ist zustandslos zwischen Läufen und kann parallel mehrere Läufe starten.
type Engine struct {
	types  NodeTypes
	typeOf func(flowjson.Node) string
}

// New legt eine Engine an. Die Zuordnung types wird kopiert.
func New(types NodeTypes, opts ...Option) *Engine {
	e := &Engine{types: make(NodeTypes, len(types)), typeOf: defaultTypeOf}
	for k, v := range types {
		e.types[k] = v
	}
	for _, o := range opts {
		o(e)
	}
	return e
}

func defaultTypeOf(n flowjson.Node) string {
	if op, ok := n.Data["op"].(string); ok {
		return op
	}
	return n.Type
}

// RunOptions sind die Optionen eines Laufs.
type RunOptions struct {
	// Inputs sind die Lauf-Eingaben `{ [nodeId]: { [handleId]: Wert } }`.
	Inputs map[string]Values
	// Step startet im Einzelschritt: Vor jedem `running` wartet der Lauf auf Run.Step.
	Step bool
	// RunID setzt eine eigene Lauf-ID (Default: zufällig).
	RunID string
	// OnMessage bekommt jede Nachricht in Protokollreihenfolge, aus der Lauf-Goroutine (nicht blockieren; Stop, Step,
	// Resume und State dürfen aufgerufen werden).
	OnMessage func(RunMessage)
	// OnLog ist das Ziel von Ctx.Log; wird aus den Node-Goroutinen aufgerufen, also ggf. parallel.
	OnLog func(nodeID string, args []any)
}

// ErrControlflowUnsupported ist die Meldung von `run.error` für Flows mit Exec-Pins, solange Controlflow fehlt (P47).
const ErrControlflowUnsupported = "unsupported: controlflow"

// Start startet einen Lauf und kehrt sofort zurück. Der Lauf endet mit `run.end` oder `run.error`; wird ctx beendet,
// bricht er ab wie mit Run.Stop (Meldung `stopped`). Das Dokument wird nicht verändert.
func (e *Engine) Start(ctx context.Context, flow flowjson.Flow, o RunOptions) *Run {
	r := newRun(ctx, e, flow, o)
	go r.loop()
	return r
}

// Run führt einen Lauf bis zum Ende aus und liefert alle Nachrichten. Endet der Lauf mit `run.error`, ist der Fehler
// ein *RunError mit dessen Meldung.
func (e *Engine) Run(ctx context.Context, flow flowjson.Flow, o RunOptions) ([]RunMessage, error) {
	r := e.Start(ctx, flow, o)
	_, err := r.Wait()
	return r.History(), err
}

// RunError ist das Ende eines Laufs mit `run.error`.
type RunError struct {
	RunID   string
	Message string
}

func (e *RunError) Error() string { return "flowit: run.error: " + e.Message }

func newRunID() string {
	var b [3]byte
	_, _ = rand.Read(b[:])
	return "run-" + strconv.FormatInt(time.Now().UnixMilli(), 36) + "-" + hex.EncodeToString(b[:])
}

// nodeCtx ist Ctx für einen Node eines Laufs.
type nodeCtx struct {
	r    *Run
	node *flowjson.Node
}

func (c nodeCtx) Context() context.Context { return c.r.ctx }
func (c nodeCtx) Node() flowjson.Node      { return *c.node }
func (c nodeCtx) NodeID() string           { return c.node.ID }
func (c nodeCtx) RunID() string            { return c.r.id }

func (c nodeCtx) Progress(p float64) {
	if p >= 0 && p <= 1 { // NaN fällt heraus
		c.r.send(event{kind: evProgress, node: c.node.ID, progress: p})
	}
}

func (c nodeCtx) Message(text string) {
	c.r.send(event{kind: evMessage, node: c.node.ID, text: text})
}

func (c nodeCtx) Log(args ...any) {
	if c.r.opts.OnLog != nil {
		c.r.opts.OnLog(c.node.ID, args)
	}
}

// call führt einen Node-Typ aus und fängt panics ab.
func call(t NodeType, ctx Ctx, in Values) (out Values, err error) {
	defer func() {
		if p := recover(); p != nil {
			out, err = nil, fmt.Errorf("panic: %v", p)
		}
	}()
	return t(ctx, in)
}
