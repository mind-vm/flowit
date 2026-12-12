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
	g       graph
	status  map[string]string
	edgeSt  []string
	values  map[int]any
	hasVal  map[int]bool
	dead    map[int]bool
	left    int
	queue   []queued
	stopped bool
	pending []RunMessage
	tasks   map[int]task    // laufende Node-Aufrufe nach Token
	nextTok int             // nächstes Token für launch
	ran     map[string]bool // Nodes, die mindestens einmal `running` waren

	// Nur Controlflow (control.go):
	pulls   map[string]*pullState // reine Nodes: höchstens eine Auswertung je Lauf (bzw. je Durchlauf, FL-89)
	lastOut map[string]Values     // letzte Ausgabe je Exec-Node
	chains  int                   // Ketten (Start-Nodes), die noch laufen
	loops   map[string]*loopInfo  // Schleifen-Nodes (FL-88)
	looping map[string]bool       // Schleifen, deren Durchläufe gerade laufen (bei Stop `skipped`)
	maxIter int                   // Höchstzahl der Durchläufe je Schleife
}

// queued ist ein bereiter Node in der Warteschlange: Eingänge stehen fest, k bekommt das Ergebnis. Eine Schleife
// (loop) läuft nicht als Node-Typ, sondern in der Lauf-Goroutine; sie braucht trotzdem einen Schritt.
type queued struct {
	id   string
	in   Values
	k    func(Values, error)
	loop func()
}

// task ist ein laufender Node-Aufruf; k läuft in der Lauf-Goroutine, nachdem Ausgaben und Status gemeldet sind.
type task struct {
	id     string
	k      func(Values, error)
	warned bool   // Ctx.Warn wurde aufgerufen
	warn   string // letzte Warnung
}

type evKind int

const (
	evResult evKind = iota
	evProgress
	evMessage
	evWarn
)

type event struct {
	kind     evKind
	tok      int
	out      Values
	err      error
	progress float64
	text     string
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
	g := newGraph(flow)
	maxIter := e.maxIter
	if o.MaxIterations >= 1 {
		maxIter = o.MaxIterations
	}
	return &Run{
		maxIter: maxIter,
		id:      id, e: e, opts: o, ctx: ctx, cancel: cancel,
		events:   make(chan event, 64),
		wake:     make(chan struct{}, 1),
		done:     make(chan struct{}),
		logCh:    make(chan struct{}),
		stepMode: o.Step,
		g:        g,
		status:   map[string]string{},
		edgeSt:   make([]string, len(g.edges)),
		values:   map[int]any{},
		hasVal:   map[int]bool{},
		dead:     map[int]bool{},
		tasks:    map[int]task{},
		ran:      map[string]bool{},
	}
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
			r.stopped = true
			r.finish()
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

func (r *Run) set(id, status string) {
	r.status[id] = status
	r.emit(RunMessage{Type: TypeNodeStatus, ID: id, Status: status})
}

func (r *Run) setMsg(id, status, message string) {
	r.status[id] = status
	r.emit(RunMessage{Type: TypeNodeStatus, ID: id, Status: status, Message: message})
}

func (r *Run) edge(i int, s string) {
	if r.edgeSt[i] == s {
		return
	}
	r.edgeSt[i] = s
	r.emit(RunMessage{Type: TypeEdgeStatus, ID: r.g.edges[i].ID, Status: s})
}

// settle: Eingehende aktive Edges enden mit dem Ergebnis des Ziels.
func (r *Run) settle(id string, ok bool) {
	s := EdgeError
	if ok {
		s = EdgeDone
	}
	for _, i := range r.g.ins[id] {
		if r.edgeSt[i] == EdgeActive {
			r.edge(i, s)
		}
	}
}

func terminal(s string) bool {
	return s == StatusDone || s == StatusWarning || s == StatusError || s == StatusSkipped
}

// begin: `run.start`, Zyklen prüfen, Betriebsart wählen.
func (r *Run) begin() {
	r.emit(RunMessage{Type: TypeRunStart})
	if cyc := CycleNodes(r.g.nodes, r.g.edges); len(cyc) > 0 {
		in := map[string]bool{}
		for _, id := range cyc {
			in[id] = true
		}
		for _, n := range r.g.nodes {
			if in[n.ID] {
				r.setMsg(n.ID, StatusError, "cycle")
			}
		}
		sortCode(cyc)
		r.end(RunMessage{Type: TypeRunError, Message: "cycle: " + strings.Join(cyc, ", ")})
		return
	}
	if r.g.control {
		r.startControl()
		return
	}
	r.left = len(r.g.nodes)
	if r.left == 0 {
		r.finish()
		return
	}
	for _, n := range r.g.nodes {
		if len(r.g.ins[n.ID]) == 0 {
			r.ready(n.ID)
		}
	}
}

func (r *Run) end(m RunMessage) {
	r.ended = true
	r.running = 0
	r.queue = nil
	r.emit(m)
}

// finish beendet den Lauf: bei Stop laufende/wartende Nodes `skipped`; im Dataflow alle übrigen `skipped`, im
// Controlflow nur die nicht gelaufenen Exec-Nachfolger von `error`- und `skipped`-Nodes (nicht ausgelöste Exec-Nodes
// und nicht gezogene reine Nodes erscheinen nicht im Protokoll); aktive Edges `error`; dann `run.end` oder
// `run.error`.
func (r *Run) finish() {
	if r.ended {
		return
	}
	if r.stopped {
		for _, n := range r.g.nodes {
			switch r.status[n.ID] {
			case StatusRunning:
				r.setMsg(n.ID, StatusSkipped, "stopped")
			case StatusQueued:
				if r.looping[n.ID] {
					r.setMsg(n.ID, StatusSkipped, "stopped")
				} else {
					r.set(n.ID, StatusSkipped)
				}
			default:
				if r.looping[n.ID] {
					r.setMsg(n.ID, StatusSkipped, "stopped")
				}
			}
		}
	}
	if r.g.control {
		r.skipExecSuccessors()
	} else {
		for _, n := range r.g.nodes {
			if !terminal(r.status[n.ID]) {
				r.set(n.ID, StatusSkipped)
			}
		}
	}
	for i := range r.g.edges {
		if r.edgeSt[i] == EdgeActive {
			r.edge(i, EdgeError)
		}
	}
	var failed []string
	for _, n := range r.g.nodes {
		if r.status[n.ID] == StatusError {
			failed = append(failed, n.ID)
		}
	}
	switch {
	case r.stopped:
		r.end(RunMessage{Type: TypeRunError, Message: "stopped"})
	case len(failed) > 0:
		sortCode(failed)
		r.end(RunMessage{Type: TypeRunError, Message: "failed: " + strings.Join(failed, ", ")})
	default:
		r.end(RunMessage{Type: TypeRunEnd})
	}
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
		r.launch(q)
	}
}

// enqueue stellt einen Node mit feststehenden Eingängen in die Warteschlange (der Status `queued` ist schon gemeldet);
// pump startet ihn, im Einzelschritt erst mit einem Schritt. k bekommt das Ergebnis.
func (r *Run) enqueue(id string, in Values, k func(Values, error)) {
	r.queue = append(r.queue, queued{id: id, in: in, k: k})
}

// launch setzt einen Node auf `running` und führt seinen Typ in einer eigenen Goroutine aus. Jeder Aufruf bekommt ein
// eigenes Token, damit ein Exec-Node, den zwei Ketten auslösen, zweimal laufen kann.
func (r *Run) launch(q queued) {
	id, in := q.id, q.in
	node := r.g.byID[id]
	tok := r.nextTok
	r.nextTok++
	r.tasks[tok] = task{id: id, k: q.k}
	r.ran[id] = true
	r.running++
	r.set(id, StatusRunning)
	name := r.e.typeOf(*node)
	t := r.e.types[name]
	ctx := nodeCtx{r: r, node: node, tok: tok}
	go func() {
		var out Values
		var err error
		if t == nil {
			err = fmt.Errorf("unknown node type %q", name)
		} else {
			out, err = call(t, ctx, in)
		}
		r.send(event{kind: evResult, tok: tok, out: out, err: err})
	}()
}

// handle verarbeitet ein Ereignis eines Node-Aufrufs. Ergebnis: Fehler → `error` (Meldung = Fehlertext); sonst
// `node.output` je Daten-Ausgang (nach Handle sortiert, Exec-Ausgänge nie), `done` (nach Ctx.Warn `warning` mit der
// letzten Warnung als `message`); danach eingehende aktive Edges abschließen (`done` auch bei `warning`) und die
// Fortsetzung der Betriebsart aufrufen.
func (r *Run) handle(ev event) {
	t, ok := r.tasks[ev.tok]
	if r.ended || !ok {
		return // nach Stop oder Ende verworfen
	}
	switch ev.kind {
	case evProgress:
		p := ev.progress
		r.status[t.id] = StatusRunning
		r.emit(RunMessage{Type: TypeNodeStatus, ID: t.id, Status: StatusRunning, Progress: &p})
	case evMessage:
		r.setMsg(t.id, StatusRunning, ev.text)
	case evWarn:
		t.warned, t.warn = true, ev.text
		r.tasks[ev.tok] = t
	case evResult:
		delete(r.tasks, ev.tok)
		r.running--
		id := t.id
		if ev.err != nil {
			r.setMsg(id, StatusError, ev.err.Error())
			r.settle(id, false)
			t.k(nil, ev.err)
			return
		}
		exec := r.g.pins[id].Out
		handles := make([]string, 0, len(ev.out))
		for h := range ev.out {
			if !contains(exec, h) {
				handles = append(handles, h)
			}
		}
		sortCode(handles)
		for _, h := range handles {
			r.emit(RunMessage{Type: TypeNodeOutput, ID: id, Handle: h, Value: ev.out[h]})
		}
		if t.warned {
			r.setMsg(id, StatusWarning, t.warn)
		} else {
			r.set(id, StatusDone)
		}
		r.settle(id, true)
		t.k(ev.out, nil)
	}
}

// --- Dataflow ---------------------------------------------------------------------------------------------------

func (r *Run) fin() {
	r.left--
	if r.left == 0 {
		r.finish()
	}
}

// ready stellt einen Node in die Warteschlange (`queued`); die Eingänge stehen jetzt fest.
func (r *Run) ready(id string) {
	if _, seen := r.status[id]; seen {
		return
	}
	r.set(id, StatusQueued)
	r.enqueue(id, r.gather(id, r.edgeValue), func(out Values, _ error) {
		// Fehler: out ist nil, alle Ausgänge fehlen, die Ziele werden `skipped`.
		r.distribute(id, out)
		r.fin()
	})
}

// edgeValue ist der Wert einer Edge im Dataflow.
func (r *Run) edgeValue(i int) (any, bool) {
	return r.values[i], r.hasVal[i]
}

func (r *Run) skip(id string) {
	if _, seen := r.status[id]; seen {
		return
	}
	r.set(id, StatusSkipped)
	r.settle(id, false)
	r.distribute(id, nil)
	r.fin()
}

// distribute verteilt die Ausgänge eines beendeten Nodes: Wert → Edge `active`, sonst ist die Edge tot; danach werden
// die Ziele in Dokumentreihenfolge geprüft (ein toter Eingang → `skipped`, alle Eingänge da → `queued`).
func (r *Run) distribute(id string, out Values) {
	list := r.g.outs[id]
	for _, i := range list {
		v, ok := out[r.g.edges[i].SourceHandle]
		if !ok {
			r.dead[i] = true
			continue
		}
		r.values[i] = v
		r.hasVal[i] = true
		r.edge(i, EdgeActive)
	}
	var targets []string
	seen := map[string]bool{}
	for _, i := range list {
		t := r.g.edges[i].Target
		if !seen[t] {
			seen[t] = true
			targets = append(targets, t)
		}
	}
	slices.SortStableFunc(targets, func(a, b string) int { return r.g.order[a] - r.g.order[b] })
	for _, t := range targets {
		anyDead, all := false, true
		for _, i := range r.g.ins[t] {
			anyDead = anyDead || r.dead[i]
			all = all && r.hasVal[i]
		}
		switch {
		case anyDead:
			r.skip(t)
		case all:
			r.ready(t)
		}
	}
}

// gather setzt die Eingänge zusammen: Inline-Werte `data.values`, dann Lauf-Eingaben, dann Edge-Werte am Ziel-Handle;
// mehrere Edges mit Wert auf denselben Eingang ergeben ein Array in Dokumentreihenfolge der Edges. value liefert den
// Wert einer eingehenden Edge (Index in g.edges) oder false, wenn sie keinen trägt.
func (r *Run) gather(id string, value func(int) (any, bool)) Values {
	in := Values{}
	if vals, ok := r.g.byID[id].Data["values"].(map[string]any); ok {
		for k, v := range vals {
			in[k] = v
		}
	}
	for k, v := range r.opts.Inputs[id] {
		in[k] = v
	}
	var list []int
	var vals []any
	count := map[string]int{}
	for _, i := range r.g.ins[id] {
		if v, ok := value(i); ok {
			list = append(list, i)
			vals = append(vals, v)
			count[r.g.edges[i].TargetHandle]++
		}
	}
	arrays := map[string][]any{}
	for j, i := range list {
		h := r.g.edges[i].TargetHandle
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
