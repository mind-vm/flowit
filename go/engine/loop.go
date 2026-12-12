package engine

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
)

// Schleifen (FL-88, FL-89; JS-Vorbild `loop` und `loopDeps` in `src/engine/engine.ts`).
//
//   - `loop.for-each`: Daten-Eingang `items` (Liste), je Element ein Durchlauf mit den Daten-Ausgängen `index` und
//     `item` (je Durchlauf als `node.output`); `loop.while`: Daten-Eingang `cond`, vor jeder Prüfung neu gezogen.
//   - Jede Prüfung ist ein Lauf des Schleifen-Nodes (`queued` → `running` → `done`, ein Schritt im Einzelschritt, über
//     dieselbe Warteschlange wie Node-Typen), danach der Durchlauf über die Kette am Exec-Ausgang `body`. Die letzte
//     Prüfung endet `done` und feuert `done`. Eingehende Edges bleiben bis zum Ende der Schleife `active`.
//   - Mehr als maxIter Durchläufe → `error` mit `max iterations`. Scheitert ein Node im Körper (`error` oder
//     `skipped`), endet die nächste Prüfung mit `error` und `body: <ids>`. Bei Stop wird die Schleife `skipped`.

// loopInfo beschreibt einen Schleifen-Node: Art und die reinen Nodes, die je Durchlauf neu ausgewertet werden.
type loopInfo struct {
	kind string
	deps []string
}

// loopRun ist der Zustand einer laufenden Schleife.
type loopRun struct {
	id     string
	kind   string
	n      int      // Index der nächsten Prüfung bzw. Zahl der begonnenen Durchläufe
	in     Values   // Eingänge der letzten Prüfung
	items  []any    // for-each: Liste aus der ersten Prüfung
	failed []string // gescheiterte Nodes des letzten Durchlaufs
	k      func([]string)
}

// loopDeps liefert die reinen Nodes, die je Durchlauf der Schleife loop neu ausgewertet werden (FL-89): alle reinen
// Nodes, die über Daten-Edges (transitiv, nur über reine Nodes) von einem Daten-Ausgang der Schleife oder eines
// Exec-Nodes im Körper abhängen; bei `loop.while` zusätzlich alle reinen Nodes, von denen `cond` abhängt, und deren
// reine Nachfolger. Körper = alle Exec-Nodes, die über Exec-Edges vom Pin `body` erreichbar sind.
func loopDeps(g graph, loop string, whileLoop bool) []string {
	pure := func(id string) bool {
		p := g.pins[id]
		return len(p.In)+len(p.Out) == 0
	}
	exec := func(i int) bool {
		e := g.edges[i]
		return contains(g.pins[e.Source].Out, e.SourceHandle)
	}
	seeds := map[string]bool{loop: true}
	var todo []int
	for _, i := range g.outs[loop] {
		if g.edges[i].SourceHandle == "body" && exec(i) {
			todo = append(todo, i)
		}
	}
	for len(todo) > 0 {
		i := todo[len(todo)-1]
		todo = todo[:len(todo)-1]
		t := g.edges[i].Target
		if seeds[t] {
			continue
		}
		seeds[t] = true
		for _, j := range g.outs[t] {
			if exec(j) {
				todo = append(todo, j)
			}
		}
	}
	deps := map[string]bool{}
	var list []string
	add := func(id string) {
		deps[id] = true
		list = append(list, id)
	}
	if whileLoop {
		up := []string{loop}
		for len(up) > 0 {
			id := up[len(up)-1]
			up = up[:len(up)-1]
			for _, i := range g.ins[id] {
				if s := g.edges[i].Source; !exec(i) && pure(s) && !deps[s] {
					add(s)
					up = append(up, s)
				}
			}
		}
	}
	var down []string
	for id := range seeds {
		down = append(down, id)
	}
	down = append(down, list...)
	for len(down) > 0 {
		id := down[len(down)-1]
		down = down[:len(down)-1]
		for _, i := range g.outs[id] {
			if t := g.edges[i].Target; !exec(i) && pure(t) && !deps[t] {
				add(t)
				down = append(down, t)
			}
		}
	}
	return list
}

// fresh vergisst die gemerkten Ergebnisse der reinen Nodes, die vom Durchlauf der Schleife id abhängen.
func (l *level) fresh(id string) {
	if lp := l.loops[id]; lp != nil {
		for _, d := range lp.deps {
			delete(l.pulls, d)
		}
	}
}

// startLoop beginnt eine Schleife: Status `queued`, die Eingänge der ersten Prüfung sind gezogen.
func (l *level) startLoop(id, kind string, in Values, k func([]string)) {
	l.looping[id] = true
	l.loopEnqueue(&loopRun{id: id, kind: kind, in: in, k: k})
}

// loopEnqueue stellt die nächste Prüfung in die Warteschlange (im Einzelschritt ein Schritt).
func (l *level) loopEnqueue(st *loopRun) {
	l.queue = append(l.queue, queued{lv: l, id: st.id, loop: func() { l.loopCheck(st) }})
}

// loopCheck ist eine Prüfung: `running`, dann Ende der Schleife oder `done` und Durchlauf über `body`.
func (l *level) loopCheck(st *loopRun) {
	if l.ended {
		return
	}
	id := st.id
	l.ran[id] = true
	l.set(id, StatusRunning)
	if len(st.failed) > 0 {
		seen := map[string]bool{}
		var ids []string
		for _, f := range st.failed {
			if !seen[f] {
				seen[f] = true
				ids = append(ids, f)
			}
		}
		sortCode(ids)
		l.loopEnd(st, StatusError, "body: "+strings.Join(ids, ", "))
		return
	}
	if st.kind == LoopForEach {
		if st.n == 0 {
			items, ok := toList(st.in["items"])
			if !ok {
				l.loopEnd(st, StatusError, "items is not an array")
				return
			}
			if len(items) > l.maxIter {
				l.loopEnd(st, StatusError, "max iterations")
				return
			}
			st.items = items
		}
		if st.n >= len(st.items) {
			l.loopEnd(st, StatusDone, "")
			return
		}
		l.fresh(id)
		out := Values{"index": float64(st.n), "item": st.items[st.n]}
		l.emit(RunMessage{Type: TypeNodeOutput, ID: id, Handle: "index", Value: out["index"]})
		l.emit(RunMessage{Type: TypeNodeOutput, ID: id, Handle: "item", Value: out["item"]})
		l.lastOut[id] = out
	} else {
		if !truthy(st.in["cond"]) {
			l.loopEnd(st, StatusDone, "")
			return
		}
		if st.n >= l.maxIter {
			l.loopEnd(st, StatusError, "max iterations")
			return
		}
	}
	l.set(id, StatusDone)
	l.fireEach(l.execOuts(id, "body"), nil, func(failed []string) {
		if l.ended {
			return
		}
		st.failed = failed
		st.n++
		l.loopNext(st)
	})
}

// loopNext bereitet die nächste Prüfung vor: `queued`, bei while `cond` neu ziehen (nicht nach einem Fehler im Körper).
func (l *level) loopNext(st *loopRun) {
	l.set(st.id, StatusQueued)
	if st.kind != LoopWhile || len(st.failed) > 0 {
		l.loopEnqueue(st)
		return
	}
	l.fresh(st.id)
	l.pullInputs(st.id, func(in Values, ok bool) {
		if l.ended {
			return
		}
		if !ok {
			l.loopEnd(st, StatusSkipped, "")
			return
		}
		st.in = in
		l.loopEnqueue(st)
	})
}

// loopEnd beendet die Schleife: Status, eingehende Edges, bei `done` die Kette am Pin `done`.
func (l *level) loopEnd(st *loopRun, status, msg string) {
	delete(l.looping, st.id)
	if msg != "" {
		l.setMsg(st.id, status, msg)
	} else {
		l.set(st.id, status)
	}
	l.settle(st.id, status == StatusDone)
	if status == StatusDone {
		l.fireEach(l.execOuts(st.id, "done"), nil, st.k)
		return
	}
	st.k([]string{st.id})
}

// execOuts: Exec-Edges am Ausgang pin von id (Dokumentreihenfolge).
func (l *level) execOuts(id, pin string) []int {
	var list []int
	for _, i := range l.g.outs[id] {
		if l.g.edges[i].SourceHandle == pin && l.isExec(i) {
			list = append(list, i)
		}
	}
	return list
}

// truthy entspricht JS-Truthiness auf JSON-Werten: false, 0, NaN, "", nil und fehlend sind falsch.
func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case float64:
		return x != 0 && !math.IsNaN(x)
	case float32:
		return x != 0 && !math.IsNaN(float64(x))
	case int:
		return x != 0
	case int64:
		return x != 0
	case json.Number:
		f, err := x.Float64()
		return err == nil && f != 0
	default:
		return true
	}
}

// toList liefert einen Wert als Liste: []any direkt, andere Slices und Arrays (z. B. []string aus einem Node-Typ)
// elementweise; sonst ok false.
func toList(v any) ([]any, bool) {
	if l, ok := v.([]any); ok {
		return l, true
	}
	rv := reflect.ValueOf(v)
	if !rv.IsValid() || (rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array) {
		return nil, false
	}
	l := make([]any, rv.Len())
	for i := range l {
		l[i] = rv.Index(i).Interface()
	}
	return l, true
}
