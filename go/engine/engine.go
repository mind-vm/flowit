// Package engine führt FlowJSON-Dokumente nach der Semantik aus `docs/runner.md` aus und meldet den Lauf als
// RunMessage-Folge (Laufprotokoll FL-71). Es ist die Go-Fassung der JS-Referenz-Engine `src/engine/engine.ts`;
// beide prüfen sich gegen dieselben Konformitätsfälle `tests/engine-cases/*.json` (FL-79, FL-83).
//
// Beide Betriebsarten sind vollständig: Dataflow (Eingänge, Edge-Werte, Arrays bei mehreren Edges, fehlende Ausgänge,
// Fehler mit nachgelagert `skipped`) und Controlflow (Exec-Pins, auch an Subflow-Ports: Start-Nodes, Ketten Tiefe
// zuerst, Exec-Ausgänge in Pin-Reihenfolge, reine Nodes bei Bedarf und höchstens einmal je Lauf gezogen), jeweils mit
// Stop, Einzelschritt und Zyklen, die vor dem Start abgelehnt werden. Ctx.Warn lässt einen Node mit `warning` statt
// `done` enden (FL-87), sonst wie `done`. Schleifen über die eingebauten Typen `loop.for-each` und `loop.while`
// (FL-88), reine Nodes, die vom Durchlauf abhängen, je Durchlauf neu ausgewertet (FL-89, LoopDeps). Mit
// WithResolver führt die Engine Subflow-Nodes selbst aus: Der Unter-Flow läuft als eigene Ebene, deren Nachrichten
// `path` tragen (FL-90, FL-91).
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
	// Warn meldet eine Warnung (FL-87): Endet der Node ohne Fehler, endet er mit `warning` statt `done` (`message` =
	// letzte Warnung); Ausgänge fließen normal weiter. Jede Warnung geht zusätzlich an RunOptions.OnLog
	// (Argumente "warning", text).
	Warn(text string)
}

// NodeType führt einen Node aus. Rückgabe: Ausgänge nach Handle; ein Fehler macht den Node `error` (Meldung =
// err.Error()). Ein panic gilt als Fehler.
type NodeType func(ctx Ctx, in Values) (Values, error)

// NodeTypes ordnet Namen Node-Typen zu. Der Name eines Nodes ist `data.op` (falls Text), sonst `node.type`
// (änderbar mit WithTypeOf).
type NodeTypes map[string]NodeType

// Option konfiguriert eine Engine.
type Option func(*Engine)

// Eingebaute Schleifen-Typen (FL-88); der Namensraum `loop.` ist reserviert, gleichnamige NodeTypes werden nie
// aufgerufen.
const (
	LoopForEach = "loop.for-each"
	LoopWhile   = "loop.while"
	// MaxIterations ist der Default für die Höchstzahl der Durchläufe je Schleife.
	MaxIterations = 10000
)

// WithMaxIterations setzt die Höchstzahl der Durchläufe je Schleife (Default MaxIterations); Werte < 1 lassen den
// Default. RunOptions.MaxIterations überschreibt sie je Lauf.
func WithMaxIterations(n int) Option {
	return func(e *Engine) {
		if n >= 1 {
			e.maxIter = n
		}
	}
}

// WithTypeOf setzt eine eigene Zuordnung Node → Name in NodeTypes.
func WithTypeOf(f func(flowjson.Node) string) Option {
	return func(e *Engine) { e.typeOf = f }
}

// Engine führt Flows aus. Sie ist zustandslos zwischen Läufen und kann parallel mehrere Läufe starten.
type Engine struct {
	types    NodeTypes
	typeOf   func(flowjson.Node) string
	maxIter  int
	maxDepth int
	resolver Resolver
}

// New legt eine Engine an. Die Zuordnung types wird kopiert.
func New(types NodeTypes, opts ...Option) *Engine {
	e := &Engine{types: make(NodeTypes, len(types)), typeOf: defaultTypeOf, maxIter: MaxIterations, maxDepth: MaxDepth}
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
	// MaxIterations ist die Höchstzahl der Durchläufe je Schleife für diesen Lauf (< 1: Wert der Engine,
	// WithMaxIterations, Default MaxIterations).
	MaxIterations int
	// MaxDepth ist die höchste Verschachtelung der Unter-Flows für diesen Lauf (< 1: Wert der Engine, WithMaxDepth,
	// Default MaxDepth).
	MaxDepth int
	// Resolver löst Unter-Flows für diesen Lauf auf (FL-90) und hat Vorrang vor WithResolver; nil: Resolver der Engine.
	// Passt zu `start(flow, { resolve })` der JS-Engine, etwa für Unter-Flows, die ein Client mit dem Lauf schickt.
	Resolver Resolver
}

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
	tok  int // Token des Aufrufs (launch)
}

func (c nodeCtx) Context() context.Context { return c.r.ctx }
func (c nodeCtx) Node() flowjson.Node      { return *c.node }
func (c nodeCtx) NodeID() string           { return c.node.ID }
func (c nodeCtx) RunID() string            { return c.r.id }

func (c nodeCtx) Progress(p float64) {
	if p >= 0 && p <= 1 { // NaN fällt heraus
		c.r.send(event{kind: evProgress, tok: c.tok, progress: p})
	}
}

func (c nodeCtx) Message(text string) {
	c.r.send(event{kind: evMessage, tok: c.tok, text: text})
}

func (c nodeCtx) Log(args ...any) {
	if c.r.opts.OnLog != nil {
		c.r.opts.OnLog(c.node.ID, args)
	}
}

func (c nodeCtx) Warn(text string) {
	if c.r.opts.OnLog != nil {
		c.r.opts.OnLog(c.node.ID, []any{"warning", text})
	}
	c.r.send(event{kind: evWarn, tok: c.tok, text: text})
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
