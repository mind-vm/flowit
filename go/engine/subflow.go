package engine

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Ebenen und Unter-Flows (FL-90, FL-91; JS-Vorbild `level` und `subflow` in `src/engine/engine.ts`).
//
//   - Ein Lauf besteht aus Ebenen: der Wurzel und je ausgeführtem Subflow-Node einer inneren Ebene mit eigenem Zustand
//     (Status, Edges, gezogene reine Nodes, Schleifen). Warteschlange, Einzelschritt, Stop und Nachrichten teilen sich
//     alle Ebenen; Nachrichten innerer Ebenen tragen `path` (IDs der Subflow-Nodes von der Wurzel).
//   - Ein Node vom Typ `subflow` (mit WithResolver oder RunOptions.Resolver) ist ein Schritt wie jeder Node: `running`, dann löst der Resolver
//     `data.flowId` auf (eigene Goroutine), die innere Ebene startet, und der Subflow-Node bleibt `running`, zählt aber
//     nicht mehr als laufend (State `paused` im Einzelschritt). Ende der Ebene: Ausgänge der `subflow-output`-Ports als
//     Ausgänge des Subflow-Nodes, erreichte Exec-Ports feuern seine Exec-Ausgänge; `error` innen → `subflow: <ids>`.
//   - Vor dem Auflösen: `data.flowId` fehlt → `missing flowId`; flowId schon auf dem Pfad → `cycle`; Tiefe über
//     maxDepth → `max depth`; Resolver-Fehler → `resolve: <Meldung>`.

// Eingebaute Subflow-Typen (FL-90).
const (
	// Subflow ist der Node-Typ eines Subflow-Nodes (mit WithResolver führt die Engine ihn selbst aus).
	Subflow = "subflow"
	// SubflowInput und SubflowOutput sind die Ports im Unter-Flow (Plugin `subflows`).
	SubflowInput  = "subflow-input"
	SubflowOutput = "subflow-output"
	// MaxDepth ist der Default für die höchste Verschachtelung der Unter-Flows.
	MaxDepth = 16
)

// Resolver liefert das Dokument eines Unter-Flows zu `data.flowId` eines Subflow-Nodes (FL-90). Er läuft in einer
// eigenen Goroutine; ctx endet bei Stop.
type Resolver func(ctx context.Context, flowID string) (flowjson.Flow, error)

// WithResolver lässt die Engine Nodes vom Typ `subflow` selbst ausführen: r löst `data.flowId` auf, der Unter-Flow
// läuft als eigene Ebene. Ein NodeType `subflow` wird dann nie aufgerufen; ohne Resolver ist `subflow` ein
// gewöhnlicher Node-Typ. RunOptions.Resolver ersetzt r für einen Lauf.
func WithResolver(r Resolver) Option {
	return func(e *Engine) { e.resolver = r }
}

// WithMaxDepth setzt die höchste Verschachtelung der Unter-Flows (Default MaxDepth); Werte < 1 lassen den Default.
// RunOptions.MaxDepth überschreibt sie je Lauf.
func WithMaxDepth(n int) Option {
	return func(e *Engine) {
		if n >= 1 {
			e.maxDepth = n
		}
	}
}

// Port ist ein Pin eines Port-Nodes (`subflow-input`/`subflow-output`): Inner = Handle im Unter-Flow, Outer = Pin am
// Subflow-Node, Exec = Exec-Pin.
type Port struct {
	Inner, Outer string
	Exec         bool
}

// SubflowPorts liefert die Pins eines Port-Nodes wie `portsOf` im Plugin `subflows` (JS: `subflowPorts`): ohne
// `data.pins` ein Pin (`out` bzw. `in`, außen die Node-ID, Exec bei `data.dataType: "exec"`), sonst je Eintrag dessen
// `id` (innen und außen).
func SubflowPorts(n flowjson.Node) []Port {
	if pins, ok := n.Data["pins"].([]any); ok {
		var out []Port
		for _, p := range pins {
			m, ok := p.(map[string]any)
			if !ok {
				continue
			}
			if id, ok := m["id"].(string); ok {
				out = append(out, Port{Inner: id, Outer: id, Exec: m["dataType"] == "exec"})
			}
		}
		return out
	}
	inner := "in"
	if n.Type == SubflowInput {
		inner = "out"
	}
	return []Port{{Inner: inner, Outer: n.ID, Exec: n.Data["dataType"] == "exec"}}
}

// portIn sind die Werte am Eingang einer inneren Ebene: Eingänge des Subflow-Nodes und der auslösende Exec-Pin.
type portIn struct {
	inputs Values
	via    string
}

// levelEnd ist das Ergebnis einer Ebene.
type levelEnd struct {
	failed []string // Nodes mit `error`, sortiert
	cycle  bool     // Zyklus vor dem Start
	out    Values   // Ausgaben der `subflow-output`-Ports nach Pin am Subflow-Node
	fired  map[string]bool
}

// level ist eine Ebene eines Laufs (Wurzel oder Unter-Flow). Alle Felder gehören der Lauf-Goroutine.
type level struct {
	*Run
	path   []string // Subflow-Node-IDs von der Wurzel (Wurzel: nil)
	flows  []string // Flow-IDs der aufgelösten Ebenen bis hier (Zyklen über Ebenen)
	port   *portIn  // nil = Wurzel
	onEnd  func(levelEnd)
	closed bool

	g      graph
	status map[string]string
	edgeSt []string
	values map[int]any
	hasVal map[int]bool
	dead   map[int]bool
	left   int
	ran    map[string]bool // Nodes, die mindestens einmal `running` waren

	// Unter-Flow: Ausgaben der `subflow-output`-Ports und erreichte Exec-Ports (nach Pin am Subflow-Node).
	portVals Values
	fired    map[string]bool

	// Nur Controlflow (control.go):
	pulls   map[string]*pullState // reine Nodes: höchstens eine Auswertung je Lauf (bzw. je Durchlauf, FL-89)
	lastOut map[string]Values     // letzte Ausgabe je Exec-Node
	chains  int                   // Ketten (Start-Nodes), die noch laufen
	loops   map[string]*loopInfo  // Schleifen-Nodes (FL-88)
	looping map[string]bool       // Schleifen, deren Durchläufe gerade laufen (bei Stop `skipped`)
}

func (r *Run) newLevel(flow flowjson.Flow, path, flows []string, port *portIn, onEnd func(levelEnd)) *level {
	g := newGraph(flow)
	return &level{
		Run: r, path: path, flows: flows, port: port, onEnd: onEnd,
		g:        g,
		status:   map[string]string{},
		edgeSt:   make([]string, len(g.edges)),
		values:   map[int]any{},
		hasVal:   map[int]bool{},
		dead:     map[int]bool{},
		ran:      map[string]bool{},
		portVals: Values{},
		fired:    map[string]bool{},
	}
}

// start: Zyklen prüfen (Zyklus-Nodes `error` mit `cycle`, Ende der Ebene), sonst Betriebsart wählen.
func (l *level) start() {
	if cyc := CycleNodes(l.g.nodes, l.g.edges); len(cyc) > 0 {
		in := map[string]bool{}
		for _, id := range cyc {
			in[id] = true
		}
		for _, n := range l.g.nodes {
			if in[n.ID] {
				l.setMsg(n.ID, StatusError, "cycle")
			}
		}
		sortCode(cyc)
		l.onEnd(levelEnd{failed: cyc, cycle: true})
		return
	}
	l.active = append(l.active, l)
	if l.g.control {
		l.startControl()
		return
	}
	l.left = len(l.g.nodes)
	if l.left == 0 {
		l.finish()
		return
	}
	for _, n := range l.g.nodes {
		if len(l.g.ins[n.ID]) == 0 {
			l.ready(n.ID)
		}
	}
}

// entry: Darf der Start-Node n feuern? Im Unter-Flow ein `subflow-input` mit Exec-Pin nur mit dem auslösenden Pin.
func (l *level) entry(n flowjson.Node) bool {
	if l.port == nil || n.Type != SubflowInput {
		return true
	}
	for _, p := range SubflowPorts(n) {
		if p.Exec && p.Outer == l.port.via {
			return true
		}
	}
	return false
}

// portIn: `subflow-input` (innere Ebene) liefert die Eingänge des Subflow-Nodes; ein Exec-Pin feuert nur, wenn er der
// auslösende ist (sonst false).
func (l *level) portIn(n *flowjson.Node) Values {
	out := Values{}
	for _, p := range SubflowPorts(*n) {
		if p.Exec {
			out[p.Inner] = p.Outer == l.port.via
		} else if v, ok := l.port.inputs[p.Outer]; ok {
			out[p.Inner] = v
		}
	}
	return out
}

// portOut: `subflow-output` (innere Ebene) merkt seine Eingänge und den erreichten Exec-Pin für den Subflow-Node.
func (l *level) portOut(n *flowjson.Node, in Values, via string) Values {
	for _, p := range SubflowPorts(*n) {
		if p.Exec {
			if via == p.Inner {
				l.fired[p.Outer] = true
			}
		} else if v, ok := in[p.Inner]; ok {
			l.portVals[p.Outer] = v
		}
	}
	return Values{}
}

// subflowCall sind die Angaben eines Subflow-Nodes zwischen startSubflow und resolved.
type subflowCall struct {
	flowID string
	in     Values
	via    string
}

// startSubflow prüft flowId, Zyklus und Tiefe und ruft den Resolver in einer eigenen Goroutine (Ergebnis: resolved).
func (l *level) startSubflow(tok int, n *flowjson.Node, in Values, via string) {
	flowID, _ := n.Data["flowId"].(string)
	switch {
	case flowID == "":
		l.reply(tok, nil, errors.New("missing flowId"))
		return
	case slices.Contains(l.flows, flowID):
		l.reply(tok, nil, errors.New("cycle"))
		return
	case len(l.path) >= l.maxDepth:
		l.reply(tok, nil, errors.New("max depth"))
		return
	}
	t := l.tasks[tok]
	t.sub = &subflowCall{flowID: flowID, in: in, via: via}
	l.tasks[tok] = t
	resolve, ctx := l.resolver, l.ctx
	go func() {
		f, err := safeResolve(resolve, ctx, flowID)
		l.send(event{kind: evResolved, tok: tok, flow: f, err: err})
	}()
}

func safeResolve(r Resolver, ctx context.Context, flowID string) (f flowjson.Flow, err error) {
	defer func() {
		if p := recover(); p != nil {
			err = fmt.Errorf("panic: %v", p)
		}
	}()
	return r(ctx, flowID)
}

// resolved startet die innere Ebene oder meldet den Fehler des Resolvers. Danach zählt der Subflow-Node nicht mehr
// als laufend; endet die Ebene, wird sein Ergebnis wie das eines Node-Typs gemeldet (result).
func (l *level) resolved(tok int, f flowjson.Flow, err error) {
	t := l.tasks[tok]
	if err != nil {
		l.result(tok, nil, fmt.Errorf("resolve: %s", err.Error()))
		return
	}
	call := t.sub
	t.counted = false
	l.tasks[tok] = t
	l.running--
	path := append(slices.Clip(l.path), t.id)
	flows := append(slices.Clip(l.flows), call.flowID)
	child := l.newLevel(f, path, flows, &portIn{inputs: call.in, via: call.via}, func(res levelEnd) {
		if len(res.failed) > 0 {
			l.result(tok, nil, errors.New("subflow: "+strings.Join(res.failed, ", ")))
			return
		}
		out := Values{}
		for k, v := range res.out {
			out[k] = v
		}
		for _, pin := range l.g.pins[t.id].Out {
			out[pin] = res.fired[pin]
		}
		l.result(tok, out, nil)
	})
	child.start()
}
