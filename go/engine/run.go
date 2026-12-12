package engine

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"unicode/utf16"

	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// State ist der Zustand eines Laufs.
type State string

const (
	// StateRunning: Der Lauf läuft (frei oder im Einzelschritt mit laufendem Node).
	StateRunning State = "running"
	// StatePaused: Einzelschritt, kein Node läuft, der Lauf wartet auf Step.
	StatePaused State = "paused"
	// StateDone: `run.end` oder `run.error` ist gesendet.
	StateDone State = "done"
)

// Run ist ein laufender oder beendeter Lauf. Alle Methoden sind nebenläufig sicher.
//
// Aufbau: Eine Lauf-Goroutine hält den Zustand und erzeugt alle Nachrichten; Node-Typen laufen in eigenen Goroutinen
// und melden Ergebnis, Fortschritt und Meldungen als Ereignisse zurück. Stop, Step und Resume setzen nur Wünsche und
// wecken die Lauf-Goroutine; sie blockieren nie (auch nicht aus OnMessage heraus).
type Run struct {
	id     string
	e      *Engine
	opts   RunOptions
	ctx    context.Context
	cancel context.CancelFunc
	events chan event
	wake   chan struct{}
	done   chan struct{} // geschlossen, wenn die letzte Nachricht zugestellt ist

	// mu schützt die Steuerfelder; die Lauf-Goroutine hält mu, während sie ein Ereignis verarbeitet.
	mu       sync.Mutex
	stopReq  bool
	stepMode bool
	credits  int
	running  int
	ended    bool
	begun    bool // begin ist gelaufen (vorher ist der Lauf nie `paused`)

	// Protokoll für History, Messages und Wait.
	logMu sync.Mutex
	logCh chan struct{} // wird bei jeder neuen Nachricht ersetzt (geschlossen = neue Nachricht oder Ende)
	log   []RunMessage
	last  RunMessage

	// Nur die Lauf-Goroutine:
	root     *level   // Wurzel-Ebene
	active   []*level // Ebenen, die gerade laufen (Stop schließt sie, innere zuerst)
	queue    []queued
	stopped  bool
	pending  []RunMessage
	tasks    map[int]task // laufende Node-Aufrufe nach Token
	nextTok  int          // nächstes Token für launch
	maxIter  int          // Höchstzahl der Durchläufe je Schleife
	maxDepth int          // höchste Verschachtelung der Unter-Flows
	resolver Resolver     // RunOptions.Resolver oder WithResolver (nil: subflow ist ein gewöhnlicher Node-Typ)
}

// queued ist ein bereiter Node in der Warteschlange: Eingänge stehen fest, k bekommt das Ergebnis. Eine Schleife
// (loop) läuft nicht als Node-Typ, sondern in der Lauf-Goroutine; sie braucht trotzdem einen Schritt.
type queued struct {
	lv   *level
	id   string
	in   Values
	via  string // Ziel-Handle der auslösenden Exec-Edge (Ports im Unter-Flow)
	k    func(Values, error)
	loop func()
}

// task ist ein laufender Node-Aufruf; k läuft in der Lauf-Goroutine, nachdem Ausgaben und Status gemeldet sind.
type task struct {
	lv      *level
	id      string
	k       func(Values, error)
	warned  bool         // Ctx.Warn wurde aufgerufen
	warn    string       // letzte Warnung
	counted bool         // zählt in Run.running (ein Subflow-Node nur bis zum Start seiner Ebene)
	sub     *subflowCall // Subflow-Node: Angaben bis zum Start der Ebene
}

type evKind int

const (
	evResult evKind = iota
	evProgress
	evMessage
	evWarn
	evResolved // Resolver eines Subflow-Nodes ist fertig (flow, err)
)

type event struct {
	kind     evKind
	tok      int
	out      Values
	err      error
	progress float64
	text     string
	flow     flowjson.Flow
}

// graph ist das vorbereitete Dokument eines Laufs.
type graph struct {
	nodes   []flowjson.Node
	byID    map[string]*flowjson.Node
	order   map[string]int
	edges   []flowjson.Edge // nur Edges mit bekannten Endpunkten, Dokumentreihenfolge
	ins     map[string][]int
	outs    map[string][]int
	pins    map[string]Pins
	control bool
}

func newGraph(flow flowjson.Flow) graph {
	g := graph{
		nodes: flow.Nodes,
		byID:  make(map[string]*flowjson.Node, len(flow.Nodes)),
		order: make(map[string]int, len(flow.Nodes)),
		ins:   map[string][]int{},
		outs:  map[string][]int{},
		pins:  make(map[string]Pins, len(flow.Nodes)),
	}
	for i := range flow.Nodes {
		n := &flow.Nodes[i]
		g.byID[n.ID] = n
		g.order[n.ID] = i
		p := ExecPins(*n)
		g.pins[n.ID] = p
		if len(p.In)+len(p.Out) > 0 {
			g.control = true
		}
	}
	for _, e := range flow.Edges {
		if g.byID[e.Source] != nil && g.byID[e.Target] != nil {
			i := len(g.edges)
			g.edges = append(g.edges, e)
			g.ins[e.Target] = append(g.ins[e.Target], i)
			g.outs[e.Source] = append(g.outs[e.Source], i)
		}
	}
	return g
}

func newRun(parent context.Context, e *Engine, flow flowjson.Flow, o RunOptions) *Run {
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithCancel(parent)
	id := o.RunID
	if id == "" {
		id = newRunID()
	}
	maxIter := e.maxIter
	if o.MaxIterations >= 1 {
		maxIter = o.MaxIterations
	}
	maxDepth := e.maxDepth
	if o.MaxDepth >= 1 {
		maxDepth = o.MaxDepth
	}
	resolver := e.resolver
	if o.Resolver != nil {
		resolver = o.Resolver
	}
	r := &Run{
		resolver: resolver,
		maxIter:  maxIter,
		maxDepth: maxDepth,
		id:       id, e: e, opts: o, ctx: ctx, cancel: cancel,
		events:   make(chan event, 64),
		wake:     make(chan struct{}, 1),
		done:     make(chan struct{}),
		logCh:    make(chan struct{}),
		stepMode: o.Step,
		tasks:    map[int]task{},
	}
	r.root = r.newLevel(flow, nil, nil, nil, r.rootEnd)
	return r
}

// --- Öffentliche Methoden ---------------------------------------------------------------------------------------

// ID ist die Lauf-ID (`runId` aller Nachrichten).
func (r *Run) ID() string { return r.id }

// State liefert den Zustand: `paused` heißt Einzelschritt, kein Node läuft und kein Schritt ist offen.
func (r *Run) State() State {
	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case r.ended:
		return StateDone
	case r.begun && r.stepMode && r.running == 0 && r.credits == 0:
		return StatePaused
	default:
		return StateRunning
	}
}

// Stop bricht ab: laufende und wartende Nodes werden `skipped`, Ende `run.error` mit `stopped`. Der Kontext der
// Node-Typen wird beendet; Ergebnisse, die danach eintreffen, werden verworfen.
func (r *Run) Stop() {
	r.mu.Lock()
	if !r.ended {
		r.stopReq = true
	}
	r.mu.Unlock()
	r.cancel()
	r.poke()
}

// Step schaltet in den Einzelschritt und lässt genau einen wartenden Node laufen (wartet keiner, den nächsten, der
// bereit wird).
func (r *Run) Step() {
	r.mu.Lock()
	if !r.ended {
		r.stepMode = true
		r.credits++
	}
	r.mu.Unlock()
	r.poke()
}

// Resume verlässt den Einzelschritt und läuft frei weiter.
func (r *Run) Resume() {
	r.mu.Lock()
	r.stepMode = false
	r.credits = 0
	r.mu.Unlock()
	r.poke()
}

// Done ist geschlossen, sobald die letzte Nachricht zugestellt ist.
func (r *Run) Done() <-chan struct{} { return r.done }

// Wait wartet auf das Ende und liefert die letzte Nachricht; bei `run.error` zusätzlich einen *RunError.
func (r *Run) Wait() (RunMessage, error) {
	<-r.done
	r.logMu.Lock()
	last := r.last
	r.logMu.Unlock()
	if last.Type == TypeRunError {
		return last, &RunError{RunID: r.id, Message: last.Message}
	}
	return last, nil
}

// History liefert eine Kopie aller bisherigen Nachrichten.
func (r *Run) History() []RunMessage {
	r.logMu.Lock()
	defer r.logMu.Unlock()
	return append([]RunMessage(nil), r.log...)
}

// Messages liefert einen Kanal mit allen Nachrichten des Laufs von Anfang an (auch bereits gesendeten), in
// Protokollreihenfolge; er wird nach `run.end`/`run.error` geschlossen. Jeder Aufruf liefert einen eigenen Kanal.
// Der Lauf wartet nie auf Leser; ein Leser sollte bis zum Schließen lesen (sonst bleibt seine Goroutine stehen).
func (r *Run) Messages() <-chan RunMessage {
	ch := make(chan RunMessage)
	go func() {
		defer close(ch)
		for i := 0; ; {
			r.logMu.Lock()
			n, wait := len(r.log), r.logCh
			var m RunMessage
			if i < n {
				m = r.log[i]
			}
			r.logMu.Unlock()
			if i < n {
				ch <- m
				i++
				continue
			}
			select {
			case <-wait:
			case <-r.done:
				r.logMu.Lock()
				more := i < len(r.log)
				r.logMu.Unlock()
				if !more {
					return
				}
			}
		}
	}()
	return ch
}

// --- Lauf-Goroutine ---------------------------------------------------------------------------------------------

func (r *Run) poke() {
	select {
	case r.wake <- struct{}{}:
	default:
	}
}

// send meldet ein Ereignis einer Node-Goroutine; nach dem Ende des Laufs wird es verworfen.
func (r *Run) send(ev event) {
	select {
	case r.events <- ev:
	case <-r.done:
	}
}

func (r *Run) loop() {
	r.mu.Lock()
	r.begin()
	r.begun = true
	r.pump()
	r.mu.Unlock()
	r.flush()
	for {
		r.mu.Lock()
		ended := r.ended
		r.mu.Unlock()
		if ended {
			break
		}
		var ev *event
		select {
		case e := <-r.events:
			ev = &e
		case <-r.wake:
		case <-r.ctx.Done():
		}
		r.mu.Lock()
		if !r.ended && (r.stopReq || r.ctx.Err() != nil) {
			r.stopAll()
		} else if ev != nil {
			r.handle(*ev)
		}
		r.pump()
		r.mu.Unlock()
		r.flush()
	}
	r.cancel()
	close(r.done)
}

// flush stellt die gesammelten Nachrichten zu (Protokoll, Kanäle, OnMessage), ohne mu zu halten.
func (r *Run) flush() {
	list := r.pending
	r.pending = nil
	for _, m := range list {
		r.logMu.Lock()
		r.log = append(r.log, m)
		r.last = m
		close(r.logCh)
		r.logCh = make(chan struct{})
		r.logMu.Unlock()
		if r.opts.OnMessage != nil {
			r.opts.OnMessage(m)
		}
	}
}

func (r *Run) emit(m RunMessage) {
	m.RunID = r.id
	r.pending = append(r.pending, m)
}

// emit (Ebene): Nachricht mit `path` der Ebene (Wurzel: ohne).
func (l *level) emit(m RunMessage) {
	if len(l.path) > 0 {
		m.Path = l.path
	}
	l.Run.emit(m)
}

func (l *level) set(id, status string) {
	l.status[id] = status
	l.emit(RunMessage{Type: TypeNodeStatus, ID: id, Status: status})
}

func (l *level) setMsg(id, status, message string) {
	l.status[id] = status
	l.emit(RunMessage{Type: TypeNodeStatus, ID: id, Status: status, Message: message})
}

func (l *level) edge(i int, s string) {
	if l.edgeSt[i] == s {
		return
	}
	l.edgeSt[i] = s
	l.emit(RunMessage{Type: TypeEdgeStatus, ID: l.g.edges[i].ID, Status: s})
}

// settle: Eingehende aktive Edges enden mit dem Ergebnis des Ziels.
func (l *level) settle(id string, ok bool) {
	s := EdgeError
	if ok {
		s = EdgeDone
	}
	for _, i := range l.g.ins[id] {
		if l.edgeSt[i] == EdgeActive {
			l.edge(i, s)
		}
	}
}

func terminal(s string) bool {
	return s == StatusDone || s == StatusWarning || s == StatusError || s == StatusSkipped
}

// begin: `run.start`, dann die Wurzel-Ebene.
func (r *Run) begin() {
	r.emit(RunMessage{Type: TypeRunStart})
	r.root.start()
}

// rootEnd beendet den Lauf mit dem Ergebnis der Wurzel-Ebene.
func (r *Run) rootEnd(res levelEnd) {
	switch {
	case res.cycle:
		r.end(RunMessage{Type: TypeRunError, Message: "cycle: " + strings.Join(res.failed, ", ")})
	case len(res.failed) > 0:
		r.end(RunMessage{Type: TypeRunError, Message: "failed: " + strings.Join(res.failed, ", ")})
	default:
		r.end(RunMessage{Type: TypeRunEnd})
	}
}

// stopAll bricht ab: alle laufenden Ebenen schließen (innere zuerst), Ende `run.error` mit `stopped`.
func (r *Run) stopAll() {
	r.stopped = true
	for i := len(r.active) - 1; i >= 0; i-- {
		if i < len(r.active) {
			r.active[i].finish()
		}
	}
	r.end(RunMessage{Type: TypeRunError, Message: "stopped"})
}

func (r *Run) end(m RunMessage) {
	r.ended = true
	r.running = 0
	r.queue = nil
	r.emit(m)
}

// finish beendet die Ebene: bei Stop laufende/wartende Nodes `skipped`; im Dataflow alle übrigen `skipped`, im
// Controlflow nur die nicht gelaufenen Exec-Nachfolger von `error`- und `skipped`-Nodes (nicht ausgelöste Exec-Nodes
// und nicht gezogene reine Nodes erscheinen nicht im Protokoll); aktive Edges `error`; dann (nicht nach Stop) onEnd
// mit den Nodes, die `error` sind.
func (l *level) finish() {
	if l.closed || (l.ended && !l.stopped) {
		return
	}
	l.closed = true
	if i := slices.Index(l.active, l); i >= 0 {
		l.active = slices.Delete(l.active, i, i+1)
	}
	if l.stopped {
		for _, n := range l.g.nodes {
			switch l.status[n.ID] {
			case StatusRunning:
				l.setMsg(n.ID, StatusSkipped, "stopped")
			case StatusQueued:
				if l.looping[n.ID] {
					l.setMsg(n.ID, StatusSkipped, "stopped")
				} else {
					l.set(n.ID, StatusSkipped)
				}
			default:
				if l.looping[n.ID] {
					l.setMsg(n.ID, StatusSkipped, "stopped")
				}
			}
		}
	}
	if l.g.control {
		l.skipExecSuccessors()
	} else {
		for _, n := range l.g.nodes {
			if !terminal(l.status[n.ID]) {
				l.set(n.ID, StatusSkipped)
			}
		}
	}
	for i := range l.g.edges {
		if l.edgeSt[i] == EdgeActive {
			l.edge(i, EdgeError)
		}
	}
	if l.stopped {
		return
	}
	var failed []string
	for _, n := range l.g.nodes {
		if l.status[n.ID] == StatusError {
			failed = append(failed, n.ID)
		}
	}
	sortCode(failed)
	l.onEnd(levelEnd{failed: failed, out: l.portVals, fired: l.fired})
}

// pump startet bereite Nodes (im Einzelschritt nur so viele, wie Schritte offen sind).
func (r *Run) pump() {
	for !r.ended && len(r.queue) > 0 {
		if r.stepMode {
			if r.credits == 0 {
				return
			}
			r.credits--
		}
		q := r.queue[0]
		r.queue = r.queue[1:]
		if q.loop != nil {
			q.loop()
			continue
		}
		q.lv.launch(q)
	}
}

// enqueue stellt einen Node mit feststehenden Eingängen in die Warteschlange (der Status `queued` ist schon gemeldet);
// pump startet ihn, im Einzelschritt erst mit einem Schritt. k bekommt das Ergebnis; via ist das Ziel-Handle der
// auslösenden Exec-Edge (sonst leer).
func (l *level) enqueue(id string, in Values, via string, k func(Values, error)) {
	l.queue = append(l.queue, queued{lv: l, id: id, in: in, via: via, k: k})
}

// launch setzt einen Node auf `running` und führt seinen Typ in einer eigenen Goroutine aus. Jeder Aufruf bekommt ein
// eigenes Token, damit ein Exec-Node, den zwei Ketten auslösen, zweimal laufen kann. Ports im Unter-Flow und
// Subflow-Nodes (mit Resolver) sind eingebaut (subflow.go).
func (l *level) launch(q queued) {
	id, in := q.id, q.in
	node := l.g.byID[id]
	tok := l.nextTok
	l.nextTok++
	l.tasks[tok] = task{lv: l, id: id, k: q.k, counted: true}
	l.ran[id] = true
	l.running++
	l.set(id, StatusRunning)
	name := l.e.typeOf(*node)
	switch {
	case l.port != nil && node.Type == SubflowInput:
		l.reply(tok, l.portIn(node), nil)
		return
	case l.port != nil && node.Type == SubflowOutput:
		l.reply(tok, l.portOut(node, in, q.via), nil)
		return
	case name == Subflow && l.resolver != nil:
		l.startSubflow(tok, node, in, q.via)
		return
	}
	t := l.e.types[name]
	ctx := nodeCtx{r: l.Run, node: node, tok: tok}
	go func() {
		var out Values
		var err error
		if t == nil {
			err = fmt.Errorf("unknown node type %q", name)
		} else {
			out, err = call(t, ctx, in)
		}
		l.send(event{kind: evResult, tok: tok, out: out, err: err})
	}()
}

// reply meldet ein Ergebnis, das schon feststeht, wie das eines Node-Typs (über die Ereignisschleife).
func (l *level) reply(tok int, out Values, err error) {
	go l.send(event{kind: evResult, tok: tok, out: out, err: err})
}

// handle verarbeitet ein Ereignis eines Node-Aufrufs.
func (r *Run) handle(ev event) {
	t, ok := r.tasks[ev.tok]
	if r.ended || !ok {
		return // nach Stop oder Ende verworfen
	}
	switch ev.kind {
	case evProgress:
		p := ev.progress
		t.lv.status[t.id] = StatusRunning
		t.lv.emit(RunMessage{Type: TypeNodeStatus, ID: t.id, Status: StatusRunning, Progress: &p})
	case evMessage:
		t.lv.setMsg(t.id, StatusRunning, ev.text)
	case evWarn:
		t.warned, t.warn = true, ev.text
		r.tasks[ev.tok] = t
	case evResolved:
		t.lv.resolved(ev.tok, ev.flow, ev.err)
	case evResult:
		t.lv.result(ev.tok, ev.out, ev.err)
	}
}

// result beendet einen Node-Aufruf: Fehler → `error` (Meldung = Fehlertext); sonst `node.output` je Daten-Ausgang
// (nach Handle sortiert, Exec-Ausgänge nie), `done` (nach Ctx.Warn `warning` mit der letzten Warnung als `message`);
// danach eingehende aktive Edges abschließen (`done` auch bei `warning`) und die Fortsetzung der Betriebsart aufrufen.
func (l *level) result(tok int, out Values, err error) {
	t := l.tasks[tok]
	delete(l.tasks, tok)
	if t.counted {
		l.running--
	}
	id := t.id
	if err != nil {
		l.setMsg(id, StatusError, err.Error())
		l.settle(id, false)
		t.k(nil, err)
		return
	}
	exec := l.g.pins[id].Out
	handles := make([]string, 0, len(out))
	for h := range out {
		if !contains(exec, h) {
			handles = append(handles, h)
		}
	}
	sortCode(handles)
	for _, h := range handles {
		l.emit(RunMessage{Type: TypeNodeOutput, ID: id, Handle: h, Value: out[h]})
	}
	if t.warned {
		l.setMsg(id, StatusWarning, t.warn)
	} else {
		l.set(id, StatusDone)
	}
	l.settle(id, true)
	t.k(out, nil)
}

// --- Dataflow ---------------------------------------------------------------------------------------------------

func (l *level) fin() {
	l.left--
	if l.left == 0 {
		l.finish()
	}
}

// ready stellt einen Node in die Warteschlange (`queued`); die Eingänge stehen jetzt fest.
func (l *level) ready(id string) {
	if _, seen := l.status[id]; seen {
		return
	}
	l.set(id, StatusQueued)
	l.enqueue(id, l.gather(id, l.edgeValue), "", func(out Values, _ error) {
		// Fehler: out ist nil, alle Ausgänge fehlen, die Ziele werden `skipped`.
		l.distribute(id, out)
		l.fin()
	})
}

// edgeValue ist der Wert einer Edge im Dataflow.
func (l *level) edgeValue(i int) (any, bool) {
	return l.values[i], l.hasVal[i]
}

func (l *level) skip(id string) {
	if _, seen := l.status[id]; seen {
		return
	}
	l.set(id, StatusSkipped)
	l.settle(id, false)
	l.distribute(id, nil)
	l.fin()
}

// distribute verteilt die Ausgänge eines beendeten Nodes: Wert → Edge `active`, sonst ist die Edge tot; danach werden
// die Ziele in Dokumentreihenfolge geprüft (ein toter Eingang → `skipped`, alle Eingänge da → `queued`).
func (l *level) distribute(id string, out Values) {
	list := l.g.outs[id]
	for _, i := range list {
		v, ok := out[l.g.edges[i].SourceHandle]
		if !ok {
			l.dead[i] = true
			continue
		}
		l.values[i] = v
		l.hasVal[i] = true
		l.edge(i, EdgeActive)
	}
	var targets []string
	seen := map[string]bool{}
	for _, i := range list {
		t := l.g.edges[i].Target
		if !seen[t] {
			seen[t] = true
			targets = append(targets, t)
		}
	}
	slices.SortStableFunc(targets, func(a, b string) int { return l.g.order[a] - l.g.order[b] })
	for _, t := range targets {
		anyDead, all := false, true
		for _, i := range l.g.ins[t] {
			anyDead = anyDead || l.dead[i]
			all = all && l.hasVal[i]
		}
		switch {
		case anyDead:
			l.skip(t)
		case all:
			l.ready(t)
		}
	}
}

// gather setzt die Eingänge zusammen: Inline-Werte `data.values`, dann Lauf-Eingaben, dann Edge-Werte am Ziel-Handle;
// mehrere Edges mit Wert auf denselben Eingang ergeben ein Array in Dokumentreihenfolge der Edges. value liefert den
// Wert einer eingehenden Edge (Index in g.edges) oder false, wenn sie keinen trägt.
func (l *level) gather(id string, value func(int) (any, bool)) Values {
	in := Values{}
	if vals, ok := l.g.byID[id].Data["values"].(map[string]any); ok {
		for k, v := range vals {
			in[k] = v
		}
	}
	if l.port == nil { // Lauf-Eingaben nur auf der Wurzel
		for k, v := range l.opts.Inputs[id] {
			in[k] = v
		}
	}
	var list []int
	var vals []any
	count := map[string]int{}
	for _, i := range l.g.ins[id] {
		if v, ok := value(i); ok {
			list = append(list, i)
			vals = append(vals, v)
			count[l.g.edges[i].TargetHandle]++
		}
	}
	arrays := map[string][]any{}
	for j, i := range list {
		h := l.g.edges[i].TargetHandle
		if count[h] > 1 {
			arrays[h] = append(arrays[h], vals[j])
			in[h] = arrays[h]
		} else {
			in[h] = vals[j]
		}
	}
	return in
}

// --- Hilfen -----------------------------------------------------------------------------------------------------

func contains(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}

// lessCode vergleicht nach UTF-16-Code-Einheiten wie JS (`a < b`); für BMP-Text gleich dem Byte-Vergleich.
func lessCode(a, b string) bool {
	ua, ub := utf16.Encode([]rune(a)), utf16.Encode([]rune(b))
	for i := 0; i < len(ua) && i < len(ub); i++ {
		if ua[i] != ub[i] {
			return ua[i] < ub[i]
		}
	}
	return len(ua) < len(ub)
}

func sortCode(l []string) {
	slices.SortStableFunc(l, func(a, b string) int {
		switch {
		case lessCode(a, b):
			return -1
		case lessCode(b, a):
			return 1
		}
		return 0
	})
}
