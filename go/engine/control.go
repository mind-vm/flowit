package engine

// Controlflow (`docs/runner.md`, Betriebsart Controlflow; JS-Vorbild `controlflow` in `src/engine/engine.ts`).
//
// Die Lauf-Goroutine ist eine Ereignisschleife; die `await`-Stellen der JS-Engine sind hier Fortsetzungen (Callbacks),
// die in der Lauf-Goroutine laufen, sobald das Ergebnis eines Node-Aufrufs da ist (handle → task.k). Daher braucht der
// Zustand keine weitere Sperre, und Einzelschritt und Stop wirken über dieselbe Warteschlange (enqueue/pump) wie im
// Dataflow.
//
//   - Start-Nodes (Exec-Ausgang, kein Exec-Eingang) feuern in Dokumentreihenfolge; ihre Ketten laufen parallel.
//   - fire: `queued`, Daten-Eingänge ziehen, ausführen, dann die Exec-Ausgänge in Pin-Reihenfolge feuern (ein Ausgang
//     mit Rückgabe false nicht); jede Edge eines Ausgangs löst ihr Ziel aus, und dessen Kette läuft ganz zu Ende, bevor
//     die nächste Edge dran ist (Tiefe zuerst).
//   - pullInputs: Daten-Edges in Dokumentreihenfolge, nacheinander. Quelle rein (ohne Exec-Pin): pull, höchstens eine
//     Auswertung je Lauf, spätere Zieher bekommen das gemerkte Ergebnis. Quelle Exec-Node: dessen letzte Ausgabe
//     (noch nicht gelaufen: Eingang fehlt).
//   - Scheitert ein gezogener reiner Node, wird der Ziehende `skipped`; die Kette endet dort.
//   - Am Ende (finish) werden nicht gelaufene Exec-Nachfolger von `error`- und `skipped`-Nodes `skipped`.

// pullState ist die eine Auswertung eines reinen Nodes je Lauf (JS: das gemerkte Promise in `pulls`).
type pullState struct {
	done    bool
	out     Values
	ok      bool
	waiters []func(Values, bool)
}

// pure: Node ohne Exec-Pin.
func (r *Run) pure(id string) bool {
	p := r.g.pins[id]
	return len(p.In)+len(p.Out) == 0
}

// isExec: Edge i ist eine Exec-Edge (ihr sourceHandle ist ein Exec-Ausgang der Quelle).
func (r *Run) isExec(i int) bool {
	e := r.g.edges[i]
	return contains(r.g.pins[e.Source].Out, e.SourceHandle)
}

// startControl feuert alle Start-Nodes; finish, sobald alle Ketten zu Ende sind.
func (r *Run) startControl() {
	r.pulls = map[string]*pullState{}
	r.lastOut = map[string]Values{}
	r.loops = map[string]*loopInfo{}
	r.looping = map[string]bool{}
	var entries []string
	for _, n := range r.g.nodes {
		if p := r.g.pins[n.ID]; len(p.Out) > 0 && len(p.In) == 0 {
			entries = append(entries, n.ID)
		}
		if kind := r.e.typeOf(n); (kind == LoopForEach || kind == LoopWhile) && !r.pure(n.ID) {
			r.loops[n.ID] = &loopInfo{kind: kind, deps: loopDeps(r.g, n.ID, kind == LoopWhile)}
		}
	}
	r.chains = len(entries)
	if r.chains == 0 {
		r.finish()
		return
	}
	for _, id := range entries {
		r.fire(id, r.chainDone)
	}
}

func (r *Run) chainDone([]string) {
	r.chains--
	if r.chains == 0 {
		r.finish()
	}
}

// fire löst einen Exec-Node aus; k läuft, wenn er und alle von ihm ausgelösten Ketten zu Ende sind (nicht nach dem
// Ende des Laufs), und bekommt die IDs der Nodes dieser Ketten, die `error` oder `skipped` wurden (für Schleifen).
func (r *Run) fire(id string, k func([]string)) {
	if r.ended {
		return
	}
	lp := r.loops[id]
	if lp != nil && lp.kind == LoopWhile {
		r.fresh(id)
	}
	r.set(id, StatusQueued)
	r.pullInputs(id, func(in Values, ok bool) {
		if r.ended {
			return
		}
		if !ok {
			r.set(id, StatusSkipped)
			r.settle(id, false)
			k([]string{id})
			return
		}
		if lp != nil {
			r.startLoop(id, lp.kind, in, k)
			return
		}
		r.enqueue(id, in, func(out Values, err error) {
			if err != nil {
				k([]string{id}) // die Kette endet am fehlerhaften Node
				return
			}
			r.lastOut[id] = out
			var next []int
			for _, pin := range r.g.pins[id].Out {
				if v, has := out[pin]; has && v == false {
					continue
				}
				for _, i := range r.g.outs[id] {
					if r.g.edges[i].SourceHandle == pin {
						next = append(next, i)
					}
				}
			}
			r.fireEach(next, nil, k)
		})
	})
}

// fireEach löst die Exec-Edges list nacheinander aus, jede erst, wenn die Kette der vorigen zu Ende ist; failed
// sammelt die gescheiterten Nodes der Ketten.
func (r *Run) fireEach(list []int, failed []string, k func([]string)) {
	if r.ended {
		return
	}
	if len(list) == 0 {
		k(failed)
		return
	}
	i := list[0]
	r.edge(i, EdgeActive)
	r.fire(r.g.edges[i].Target, func(f []string) { r.fireEach(list[1:], append(failed, f...), k) })
}

// pullInputs zieht die Daten-Eingänge eines Nodes in Dokumentreihenfolge der Edges und setzt seine Eingänge zusammen;
// ok ist false, wenn ein gezogener reiner Vorgänger scheitert oder übersprungen wird.
func (r *Run) pullInputs(id string, k func(Values, bool)) {
	vals := map[int]any{}
	list := r.g.ins[id]
	take := func(i int, out Values) {
		if v, ok := out[r.g.edges[i].SourceHandle]; ok {
			vals[i] = v
			r.edge(i, EdgeActive)
		}
	}
	var next func(j int)
	next = func(j int) {
		for ; j < len(list); j++ {
			i := list[j]
			if r.isExec(i) {
				continue
			}
			src := r.g.edges[i].Source
			if r.pure(src) {
				r.pull(src, func(out Values, ok bool) {
					if r.ended {
						return
					}
					if !ok {
						k(nil, false)
						return
					}
					take(i, out)
					next(j + 1)
				})
				return
			}
			take(i, r.lastOut[src])
		}
		k(r.gather(id, func(i int) (any, bool) {
			v, ok := vals[i]
			return v, ok
		}), true)
	}
	next(0)
}

// pull wertet einen reinen Node höchstens einmal je Lauf aus; k bekommt dessen Ausgaben (ok false bei Fehler oder
// `skipped`), auch wenn ihn mehrere ziehen.
func (r *Run) pull(id string, k func(Values, bool)) {
	if p := r.pulls[id]; p != nil {
		if p.done {
			k(p.out, p.ok)
		} else {
			p.waiters = append(p.waiters, k)
		}
		return
	}
	p := &pullState{waiters: []func(Values, bool){k}}
	r.pulls[id] = p
	resolve := func(out Values, ok bool) {
		p.done, p.out, p.ok = true, out, ok
		ws := p.waiters
		p.waiters = nil
		for _, w := range ws {
			w(out, ok)
		}
	}
	r.set(id, StatusQueued)
	r.pullInputs(id, func(in Values, ok bool) {
		if r.ended {
			return
		}
		if !ok {
			r.set(id, StatusSkipped)
			r.settle(id, false)
			resolve(nil, false)
			return
		}
		r.enqueue(id, in, func(out Values, err error) { resolve(out, err == nil) })
	})
}

// skipExecSuccessors setzt alle Nodes auf `skipped`, die über Exec-Edges von einem `error`- oder `skipped`-Node
// erreichbar sind, nicht gelaufen sind und keinen Endstatus haben (Dokumentreihenfolge).
func (r *Run) skipExecSuccessors() {
	seen := map[string]bool{}
	var todo []string
	for _, n := range r.g.nodes {
		if s := r.status[n.ID]; s == StatusError || s == StatusSkipped {
			todo = append(todo, n.ID)
		}
	}
	for len(todo) > 0 {
		id := todo[len(todo)-1]
		todo = todo[:len(todo)-1]
		for _, i := range r.g.outs[id] {
			if t := r.g.edges[i].Target; r.isExec(i) && !seen[t] {
				seen[t] = true
				todo = append(todo, t)
			}
		}
	}
	for _, n := range r.g.nodes {
		if seen[n.ID] && !r.ran[n.ID] && !terminal(r.status[n.ID]) {
			r.set(n.ID, StatusSkipped)
		}
	}
}
