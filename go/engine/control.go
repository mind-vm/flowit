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
func (l *level) pure(id string) bool {
	p := l.g.pins[id]
	return len(p.In)+len(p.Out) == 0
}

// isExec: Edge i ist eine Exec-Edge (ihr sourceHandle ist ein Exec-Ausgang der Quelle).
func (l *level) isExec(i int) bool {
	e := l.g.edges[i]
	return contains(l.g.pins[e.Source].Out, e.SourceHandle)
}

// startControl feuert alle Start-Nodes; finish, sobald alle Ketten zu Ende sind. Im Unter-Flow startet ein
// `subflow-input` mit Exec-Pin nur, wenn er den auslösenden Pin trägt; nach den Ketten werden dort die reinen
// `subflow-output`-Ports gezogen (afterChains).
func (l *level) startControl() {
	l.pulls = map[string]*pullState{}
	l.lastOut = map[string]Values{}
	l.loops = map[string]*loopInfo{}
	l.looping = map[string]bool{}
	var entries []string
	for _, n := range l.g.nodes {
		if p := l.g.pins[n.ID]; len(p.Out) > 0 && len(p.In) == 0 && l.entry(n) {
			entries = append(entries, n.ID)
		}
		if kind := l.e.typeOf(n); (kind == LoopForEach || kind == LoopWhile) && !l.pure(n.ID) {
			l.loops[n.ID] = &loopInfo{kind: kind, deps: loopDeps(l.g, n.ID, kind == LoopWhile)}
		}
	}
	l.chains = len(entries)
	if l.chains == 0 {
		l.afterChains()
		return
	}
	for _, id := range entries {
		l.fire(id, "", l.chainDone)
	}
}

func (l *level) chainDone([]string) {
	l.chains--
	if l.chains == 0 {
		l.afterChains()
	}
}

// afterChains: im Unter-Flow die reinen `subflow-output`-Ports in Dokumentreihenfolge ziehen, dann finish.
func (l *level) afterChains() {
	var outs []string
	if l.port != nil {
		for _, n := range l.g.nodes {
			if n.Type == SubflowOutput && l.pure(n.ID) {
				outs = append(outs, n.ID)
			}
		}
	}
	var next func(i int)
	next = func(i int) {
		if l.ended {
			return
		}
		if i == len(outs) {
			l.finish()
			return
		}
		l.pull(outs[i], func(Values, bool) { next(i + 1) })
	}
	next(0)
}

// fire löst einen Exec-Node aus (via = Ziel-Handle der auslösenden Edge); k läuft, wenn er und alle von ihm
// ausgelösten Ketten zu Ende sind (nicht nach dem Ende des Laufs), und bekommt die IDs der Nodes dieser Ketten, die
// `error` oder `skipped` wurden (für Schleifen).
func (l *level) fire(id, via string, k func([]string)) {
	if l.ended {
		return
	}
	lp := l.loops[id]
	if lp != nil && lp.kind == LoopWhile {
		l.fresh(id)
	}
	l.set(id, StatusQueued)
	l.pullInputs(id, func(in Values, ok bool) {
		if l.ended {
			return
		}
		if !ok {
			l.set(id, StatusSkipped)
			l.settle(id, false)
			k([]string{id})
			return
		}
		if lp != nil {
			l.startLoop(id, lp.kind, in, k)
			return
		}
		l.enqueue(id, in, via, func(out Values, err error) {
			if err != nil {
				k([]string{id}) // die Kette endet am fehlerhaften Node
				return
			}
			l.lastOut[id] = out
			var next []int
			for _, pin := range l.g.pins[id].Out {
				if v, has := out[pin]; has && v == false {
					continue
				}
				for _, i := range l.g.outs[id] {
					if l.g.edges[i].SourceHandle == pin {
						next = append(next, i)
					}
				}
			}
			l.fireEach(next, nil, k)
		})
	})
}

// fireEach löst die Exec-Edges list nacheinander aus, jede erst, wenn die Kette der vorigen zu Ende ist; failed
// sammelt die gescheiterten Nodes der Ketten.
func (l *level) fireEach(list []int, failed []string, k func([]string)) {
	if l.ended {
		return
	}
	if len(list) == 0 {
		k(failed)
		return
	}
	i := list[0]
	l.edge(i, EdgeActive)
	l.fire(l.g.edges[i].Target, l.g.edges[i].TargetHandle, func(f []string) { l.fireEach(list[1:], append(failed, f...), k) })
}

// pullInputs zieht die Daten-Eingänge eines Nodes in Dokumentreihenfolge der Edges und setzt seine Eingänge zusammen;
// ok ist false, wenn ein gezogener reiner Vorgänger scheitert oder übersprungen wird.
func (l *level) pullInputs(id string, k func(Values, bool)) {
	vals := map[int]any{}
	list := l.g.ins[id]
	take := func(i int, out Values) {
		if v, ok := out[l.g.edges[i].SourceHandle]; ok {
			vals[i] = v
			l.edge(i, EdgeActive)
		}
	}
	var next func(j int)
	next = func(j int) {
		for ; j < len(list); j++ {
			i := list[j]
			if l.isExec(i) {
				continue
			}
			src := l.g.edges[i].Source
			if l.pure(src) {
				l.pull(src, func(out Values, ok bool) {
					if l.ended {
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
			take(i, l.lastOut[src])
		}
		k(l.gather(id, func(i int) (any, bool) {
			v, ok := vals[i]
			return v, ok
		}), true)
	}
	next(0)
}

// pull wertet einen reinen Node höchstens einmal je Lauf aus; k bekommt dessen Ausgaben (ok false bei Fehler oder
// `skipped`), auch wenn ihn mehrere ziehen.
func (l *level) pull(id string, k func(Values, bool)) {
	if p := l.pulls[id]; p != nil {
		if p.done {
			k(p.out, p.ok)
		} else {
			p.waiters = append(p.waiters, k)
		}
		return
	}
	p := &pullState{waiters: []func(Values, bool){k}}
	l.pulls[id] = p
	resolve := func(out Values, ok bool) {
		p.done, p.out, p.ok = true, out, ok
		ws := p.waiters
		p.waiters = nil
		for _, w := range ws {
			w(out, ok)
		}
	}
	l.set(id, StatusQueued)
	l.pullInputs(id, func(in Values, ok bool) {
		if l.ended {
			return
		}
		if !ok {
			l.set(id, StatusSkipped)
			l.settle(id, false)
			resolve(nil, false)
			return
		}
		l.enqueue(id, in, "", func(out Values, err error) { resolve(out, err == nil) })
	})
}

// skipExecSuccessors setzt alle Nodes auf `skipped`, die über Exec-Edges von einem `error`- oder `skipped`-Node
// erreichbar sind, nicht gelaufen sind und keinen Endstatus haben (Dokumentreihenfolge).
func (l *level) skipExecSuccessors() {
	seen := map[string]bool{}
	var todo []string
	for _, n := range l.g.nodes {
		if s := l.status[n.ID]; s == StatusError || s == StatusSkipped {
			todo = append(todo, n.ID)
		}
	}
	for len(todo) > 0 {
		id := todo[len(todo)-1]
		todo = todo[:len(todo)-1]
		for _, i := range l.g.outs[id] {
			if t := l.g.edges[i].Target; l.isExec(i) && !seen[t] {
				seen[t] = true
				todo = append(todo, t)
			}
		}
	}
	for _, n := range l.g.nodes {
		if seen[n.ID] && !l.ran[n.ID] && !terminal(l.status[n.ID]) {
			l.set(n.ID, StatusSkipped)
		}
	}
}
