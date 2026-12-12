package engine_test

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Randfälle des Controlflows über die Konformitätsfälle hinaus (`docs/runner.md`, Betriebsart Controlflow). Die
// Erwartungen entsprechen der JS-Referenz-Engine `src/engine/engine.ts`.

// cfNode baut einen Blueprint-Node mit Exec-Eingang `exec` (falls execIn) und Exec-Ausgängen outs; ohne Exec-Pins ist
// er rein. data ergänzt `data` (z. B. `values`, `ms`, `message`).
func cfNode(id, op string, execIn bool, outs []string, data map[string]any) map[string]any {
	d := map[string]any{"op": op}
	for k, v := range data {
		d[k] = v
	}
	var pins []any
	if execIn {
		pins = append(pins, map[string]any{"id": "exec", "kind": "target", "dataType": "exec"})
	}
	for _, o := range outs {
		pins = append(pins, map[string]any{"id": o, "kind": "source", "dataType": "exec"})
	}
	if pins != nil {
		d["pins"] = pins
	}
	return map[string]any{"id": id, "type": "blueprint", "position": map[string]any{"x": 0, "y": 0}, "data": d}
}

func cfEdge(id, src, sh, tgt, th string) map[string]any {
	return map[string]any{"id": id, "source": src, "sourceHandle": sh, "target": tgt, "targetHandle": th}
}

func cfFlow(t *testing.T, nodes, edges []map[string]any) flowjson.Flow {
	t.Helper()
	b, err := json.Marshal(map[string]any{"version": 1, "nodes": nodes, "edges": edges})
	if err != nil {
		t.Fatal(err)
	}
	return parseFlow(t, string(b))
}

// summary fasst einen Lauf zusammen: Reihenfolge der `running`, Endstatus je Node (mit Meldung), Ausgaben, Endstatus
// je Edge, letzte Nachricht.
type summary struct {
	running []string
	final   map[string]string
	outputs map[string]any
	edges   map[string]string
	end     string
}

func summarize(t *testing.T, msgs []engine.RunMessage) summary {
	t.Helper()
	s := summary{final: map[string]string{}, outputs: map[string]any{}, edges: map[string]string{}}
	for _, m := range msgs {
		if err := m.Valid(); err != nil {
			t.Errorf("ungültige Nachricht %+v: %v", m, err)
		}
		switch m.Type {
		case engine.TypeNodeStatus:
			if m.Status == engine.StatusRunning {
				if m.Message == "" && m.Progress == nil {
					s.running = append(s.running, m.ID)
				}
				continue
			}
			if m.Status != engine.StatusQueued {
				st := m.Status
				if m.Message != "" {
					st += ":" + m.Message
				}
				s.final[m.ID] = st
			}
		case engine.TypeNodeOutput:
			s.outputs[m.ID+"."+m.Handle] = m.Value
		case engine.TypeEdgeStatus:
			s.edges[m.ID] = m.Status
		case engine.TypeRunEnd:
			s.end = "run.end"
		case engine.TypeRunError:
			s.end = "run.error: " + m.Message
		}
	}
	if n := len(msgs); n > 0 && (msgs[n-1].Type == engine.TypeRunEnd || msgs[n-1].Type == engine.TypeRunError) {
		for id, st := range s.edges {
			if st == engine.EdgeActive {
				t.Errorf("Edge %s bleibt active", id)
			}
		}
	}
	return s
}

func runFlow(t *testing.T, types engine.NodeTypes, f flowjson.Flow, o engine.RunOptions) summary {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	msgs, err := engine.New(types).Run(ctx, f, o)
	var re *engine.RunError
	if err != nil && !errors.As(err, &re) {
		t.Fatal(err)
	}
	return summarize(t, msgs)
}

func wantEq(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s: %v, erwartet %v", what, got, want)
	}
}

// Ein Exec-Ausgang, den die Rückgabe mit false belegt, feuert nicht; jeder andere Wert (auch fehlend) feuert.
func TestControlflowExecOutputFalse(t *testing.T) {
	types := engine.NodeTypes{
		"start": caseOps["start"],
		"print": caseOps["print"],
		"pick": func(engine.Ctx, engine.Values) (engine.Values, error) {
			return engine.Values{"a": false, "b": true, "c": 0.0}, nil // d fehlt
		},
	}
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("pick", "pick", true, []string{"a", "b", "c", "d"}, nil),
		cfNode("pa", "print", true, nil, nil),
		cfNode("pb", "print", true, nil, nil),
		cfNode("pc", "print", true, nil, nil),
		cfNode("pd", "print", true, nil, nil),
	}, []map[string]any{
		cfEdge("e0", "s", "then", "pick", "exec"),
		cfEdge("ea", "pick", "a", "pa", "exec"),
		cfEdge("eb", "pick", "b", "pb", "exec"),
		cfEdge("ec", "pick", "c", "pc", "exec"),
		cfEdge("ed", "pick", "d", "pd", "exec"),
	})
	s := runFlow(t, types, f, engine.RunOptions{})
	wantEq(t, "running", s.running, []string{"s", "pick", "pb", "pc", "pd"})
	if _, ok := s.final["pa"]; ok {
		t.Errorf("pa erscheint im Protokoll: %v", s.final)
	}
	if _, ok := s.edges["ea"]; ok {
		t.Errorf("ea erscheint im Protokoll")
	}
	// Exec-Ausgänge erscheinen nie als node.output.
	wantEq(t, "outputs", s.outputs, map[string]any{})
	wantEq(t, "end", s.end, "run.end")
}

// Mehrere Exec-Ausgänge feuern in Pin-Reihenfolge (nicht Edge-Reihenfolge), mehrere Edges eines Ausgangs in
// Dokumentreihenfolge, jede Kette ganz zu Ende (Tiefe zuerst) vor der nächsten.
func TestControlflowPinOrderDepthFirst(t *testing.T) {
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("seq", "sequence", true, []string{"then0", "then1", "then2"}, nil),
		cfNode("a", "print", true, []string{"then"}, nil),
		cfNode("a2", "delay", true, []string{"then"}, map[string]any{"ms": 20}),
		cfNode("a3", "print", true, nil, nil),
		cfNode("b", "print", true, nil, nil),
		cfNode("c1", "print", true, nil, nil),
		cfNode("c2", "print", true, nil, nil),
	}, []map[string]any{
		cfEdge("e0", "s", "then", "seq", "exec"),
		cfEdge("e-c1", "seq", "then2", "c1", "exec"),
		cfEdge("e-b", "seq", "then1", "b", "exec"),
		cfEdge("e-a", "seq", "then0", "a", "exec"),
		cfEdge("e-c2", "seq", "then2", "c2", "exec"),
		cfEdge("e-a2", "a", "then", "a2", "exec"),
		cfEdge("e-a3", "a2", "then", "a3", "exec"),
	})
	s := runFlow(t, caseOps, f, engine.RunOptions{})
	wantEq(t, "running", s.running, []string{"s", "seq", "a", "a2", "a3", "b", "c1", "c2"})
	wantEq(t, "end", s.end, "run.end")
	for _, id := range []string{"e0", "e-a", "e-a2", "e-a3", "e-b", "e-c1", "e-c2"} {
		wantEq(t, "edge "+id, s.edges[id], engine.EdgeDone)
	}
}

// Daten werden über mehrere Stufen reiner Nodes gezogen; jeder reine Node läuft höchstens einmal je Lauf, auch wenn
// ihn zwei Exec-Nodes ziehen. Ein Wert von einem Exec-Node ist dessen letzte Ausgabe; ein noch nicht gelaufener
// Exec-Node liefert nichts.
func TestControlflowPullMultiStage(t *testing.T) {
	var calls atomic.Int32
	types := engine.NodeTypes{}
	for k, v := range caseOps {
		types[k] = v
	}
	types["count"] = func(c engine.Ctx, in engine.Values) (engine.Values, error) {
		calls.Add(1)
		return caseOps["add"](c, in)
	}
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("x", "const", false, nil, map[string]any{"values": map[string]any{"value": 2}}),
		cfNode("y", "const", false, nil, map[string]any{"values": map[string]any{"value": 3}}),
		cfNode("sum", "count", false, nil, nil),
		cfNode("sq", "mul", false, nil, nil),
		cfNode("p1", "print", true, []string{"then"}, nil),
		cfNode("p2", "print", true, []string{"then"}, nil),
		cfNode("p3", "print", true, nil, nil),
		cfNode("late", "print", true, nil, map[string]any{"values": map[string]any{"value": "spät"}}),
	}, []map[string]any{
		cfEdge("e0", "s", "then", "p1", "exec"),
		cfEdge("e1", "p1", "then", "p2", "exec"),
		cfEdge("e2", "p2", "then", "p3", "exec"),
		cfEdge("x-sum", "x", "out", "sum", "a"),
		cfEdge("y-sum", "y", "out", "sum", "b"),
		cfEdge("sum-sq1", "sum", "out", "sq", "a"),
		cfEdge("sum-sq2", "sum", "out", "sq", "b"),
		cfEdge("sq-p1", "sq", "out", "p1", "value"),
		cfEdge("sum-p2", "sum", "out", "p2", "value"),
		// p3 zieht von late, einem Exec-Node, der nie läuft: Eingang fehlt, p3 liefert keinen Wert.
		cfEdge("late-p3", "late", "out", "p3", "value"),
	})
	s := runFlow(t, types, f, engine.RunOptions{})
	wantEq(t, "running", s.running, []string{"s", "x", "y", "sum", "sq", "p1", "p2", "p3"})
	wantEq(t, "outputs", s.outputs, map[string]any{
		"x.out": 2.0, "y.out": 3.0, "sum.out": 5.0, "sq.out": 25.0, "p1.out": 25.0, "p2.out": 5.0,
	})
	if n := calls.Load(); n != 1 {
		t.Errorf("sum lief %d-mal", n)
	}
	if _, ok := s.final["late"]; ok {
		t.Error("late erscheint im Protokoll")
	}
	if _, ok := s.edges["late-p3"]; ok {
		t.Error("late-p3 erscheint im Protokoll")
	}
	wantEq(t, "end", s.end, "run.end")
}

// Ein Fehler beendet nur seine Kette; ein unabhängiger Nachbarzweig läuft zu Ende. Scheitert ein gezogener reiner Node,
// wird der ziehende Exec-Node `skipped`, ebenso seine Exec-Nachfolger; andere Zieher des reinen Nodes ebenfalls.
func TestControlflowErrorKeepsNeighbour(t *testing.T) {
	f := cfFlow(t, []map[string]any{
		cfNode("s1", "start", false, []string{"then"}, nil),
		cfNode("f", "fail", true, []string{"then"}, map[string]any{"message": "kaputt"}),
		cfNode("after", "print", true, nil, nil),
		cfNode("s2", "start", false, []string{"then"}, nil),
		cfNode("slow", "delay", true, []string{"then"}, map[string]any{"ms": 30}),
		cfNode("ok", "print", true, nil, map[string]any{"values": map[string]any{"value": "ja"}}),
		cfNode("s3", "start", false, []string{"then"}, nil),
		cfNode("bad", "fail", false, nil, map[string]any{"message": "rein kaputt"}),
		cfNode("pull1", "print", true, []string{"then"}, nil),
		cfNode("pull2", "print", true, []string{"then"}, nil),
		cfNode("tail", "print", true, nil, nil),
	}, []map[string]any{
		cfEdge("e1", "s1", "then", "f", "exec"),
		cfEdge("e2", "f", "then", "after", "exec"),
		cfEdge("e3", "s2", "then", "slow", "exec"),
		cfEdge("e4", "slow", "then", "ok", "exec"),
		cfEdge("e5", "s3", "then", "pull1", "exec"),
		cfEdge("e6", "pull1", "then", "pull2", "exec"),
		cfEdge("e7", "pull2", "then", "tail", "exec"),
		cfEdge("bad-1", "bad", "out", "pull1", "value"),
		cfEdge("bad-2", "bad", "out", "pull2", "value"),
	})
	s := runFlow(t, caseOps, f, engine.RunOptions{})
	wantEq(t, "final", s.final, map[string]string{
		"s1": "done", "f": "error:kaputt", "after": "skipped",
		"s2": "done", "slow": "done", "ok": "done",
		"s3": "done", "bad": "error:rein kaputt", "pull1": "skipped", "pull2": "skipped", "tail": "skipped",
	})
	wantEq(t, "ok.out", s.outputs["ok.out"], "ja")
	wantEq(t, "edges", s.edges, map[string]string{
		"e1": "error", "e3": "done", "e4": "done", "e5": "error",
	})
	wantEq(t, "end", s.end, "run.error: failed: bad, f")
}

// Stop mitten in einer Kette: der laufende Node wird `skipped` mit `stopped`, nicht gelaufene Exec-Nachfolger
// `skipped`, aktive Edges `error`; ein spätes Ergebnis wird verworfen.
func TestControlflowStopInChain(t *testing.T) {
	release := make(chan struct{})
	types := engine.NodeTypes{
		"start": caseOps["start"],
		"print": caseOps["print"],
		"stubborn": func(engine.Ctx, engine.Values) (engine.Values, error) {
			<-release // hört absichtlich nicht auf den Kontext
			return engine.Values{"out": "spät"}, nil
		},
	}
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("p", "print", true, []string{"then"}, map[string]any{"values": map[string]any{"value": 1}}),
		cfNode("w", "stubborn", true, []string{"then"}, nil),
		cfNode("q", "print", true, []string{"then"}, nil),
		cfNode("r", "print", true, nil, nil),
	}, []map[string]any{
		cfEdge("e1", "s", "then", "p", "exec"),
		cfEdge("e2", "p", "then", "w", "exec"),
		cfEdge("e3", "w", "then", "q", "exec"),
		cfEdge("e4", "q", "then", "r", "exec"),
		cfEdge("p-w", "p", "out", "w", "in"),
	})
	var run *engine.Run
	started := make(chan struct{})
	run = engine.New(types).Start(context.Background(), f, engine.RunOptions{
		OnMessage: func(m engine.RunMessage) {
			if m.Type == engine.TypeNodeStatus && m.ID == "w" && m.Status == engine.StatusRunning {
				go func() { <-started; run.Stop() }()
			}
		},
	})
	close(started)
	if _, err := run.Wait(); err == nil || !strings.HasSuffix(err.Error(), "stopped") {
		t.Fatalf("Ende %v", err)
	}
	close(release)
	time.Sleep(20 * time.Millisecond) // spätes Ergebnis darf nichts mehr melden
	s := summarize(t, run.History())
	wantEq(t, "final", s.final, map[string]string{
		"s": "done", "p": "done", "w": "skipped:stopped", "q": "skipped", "r": "skipped",
	})
	wantEq(t, "edges", s.edges, map[string]string{"e1": "done", "e2": "error", "p-w": "error"})
	wantEq(t, "end", s.end, "run.error: stopped")
	if run.State() != engine.StateDone {
		t.Fatal(run.State())
	}
}

// Kontext-Abbruch wirkt im Controlflow wie Stop.
func TestControlflowContextCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	types := engine.NodeTypes{
		"start": caseOps["start"],
		"print": caseOps["print"],
		"wait": func(c engine.Ctx, _ engine.Values) (engine.Values, error) {
			cancel()
			<-c.Context().Done()
			return nil, c.Context().Err()
		},
	}
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("w", "wait", true, []string{"then"}, nil),
		cfNode("q", "print", true, nil, nil),
	}, []map[string]any{
		cfEdge("e1", "s", "then", "w", "exec"),
		cfEdge("e2", "w", "then", "q", "exec"),
	})
	msgs, err := engine.New(types).Run(ctx, f, engine.RunOptions{})
	if err == nil || !strings.HasSuffix(err.Error(), "stopped") {
		t.Fatalf("Ende %v", err)
	}
	s := summarize(t, msgs)
	wantEq(t, "final", s.final, map[string]string{"s": "done", "w": "skipped:stopped", "q": "skipped"})
}

// Einzelschritt im Controlflow: ein step() je ausgeführtem Node (auch gezogene reine Nodes), Reihenfolge wie im
// freien Lauf; Resume läuft frei weiter.
func TestControlflowStep(t *testing.T) {
	files, cases := loadCases(t)
	var f flowjson.Flow
	for i, c := range cases {
		if files[i] == "exec-order.json" {
			f = c.Flow
		}
	}
	if len(f.Nodes) == 0 {
		t.Fatal("exec-order nicht gefunden")
	}
	want := []string{"start", "seq", "x", "y", "sum", "p1", "p2", "p3"}
	r := engine.New(caseOps).Start(context.Background(), f, engine.RunOptions{Step: true})
	steps := 0
	deadline := time.Now().Add(5 * time.Second)
	for r.State() != engine.StateDone {
		if time.Now().After(deadline) {
			t.Fatal("Zeitüberschreitung")
		}
		if r.State() == engine.StatePaused {
			// Im Einzelschritt läuft nie mehr als ein Node: alle bisherigen running sind fertig.
			s := summarize(t, r.History())
			if len(s.running) != steps {
				t.Fatalf("nach %d Schritten %d running: %v", steps, len(s.running), s.running)
			}
			r.Step()
			steps++
			continue
		}
		time.Sleep(200 * time.Microsecond)
	}
	s := summarize(t, r.History())
	wantEq(t, "running", s.running, want)
	wantEq(t, "steps", steps, len(want))
	wantEq(t, "end", s.end, "run.end")

	// Zwei Schritte, dann Resume.
	r = engine.New(caseOps).Start(context.Background(), f, engine.RunOptions{Step: true})
	for i := 0; i < 2; {
		if r.State() == engine.StatePaused {
			r.Step()
			i++
		}
		time.Sleep(200 * time.Microsecond)
	}
	r.Resume()
	if _, err := r.Wait(); err != nil {
		t.Fatal(err)
	}
	wantEq(t, "running nach Resume", summarize(t, r.History()).running, want)
}

// Zyklen über Exec-Kanten (auch Selbstschleife) werden vor dem Start abgelehnt; kein Node läuft.
func TestControlflowExecCycle(t *testing.T) {
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("a", "print", true, []string{"then"}, nil),
		cfNode("b", "print", true, []string{"then"}, nil),
		cfNode("self", "print", true, []string{"then"}, nil),
	}, []map[string]any{
		cfEdge("e0", "s", "then", "a", "exec"),
		cfEdge("e1", "a", "then", "b", "exec"),
		cfEdge("e2", "b", "then", "a", "exec"),
		cfEdge("e3", "self", "then", "self", "exec"),
	})
	s := runFlow(t, caseOps, f, engine.RunOptions{})
	wantEq(t, "running", s.running, []string(nil))
	wantEq(t, "final", s.final, map[string]string{"a": "error:cycle", "b": "error:cycle", "self": "error:cycle"})
	wantEq(t, "end", s.end, "run.error: cycle: a, b, self")
}

// Subflow-Ports im Ein-Pin-Format (`data.dataType: "exec"`, Handle `out` bzw. `in`); ein Exec-Node, den zwei Ketten
// auslösen, läuft zweimal.
func TestControlflowSubflowPortsSinglePin(t *testing.T) {
	port := func(id, typ, op string, data map[string]any) map[string]any {
		d := map[string]any{"op": op}
		for k, v := range data {
			d[k] = v
		}
		return map[string]any{"id": id, "type": typ, "position": map[string]any{"x": 0, "y": 0}, "data": d}
	}
	f := cfFlow(t, []map[string]any{
		port("go", "subflow-input", "start", map[string]any{"dataType": "exec"}),
		port("go2", "subflow-input", "start", map[string]any{"dataType": "exec"}),
		port("val", "subflow-input", "const", map[string]any{"dataType": "number"}),
		cfNode("show", "print", true, []string{"then"}, nil),
		port("ret", "subflow-output", "sink", map[string]any{"dataType": "exec"}),
	}, []map[string]any{
		cfEdge("e1", "go", "out", "show", "exec"),
		cfEdge("e2", "go2", "out", "show", "exec"),
		cfEdge("v", "val", "out", "show", "value"),
		cfEdge("e3", "show", "then", "ret", "in"),
	})
	s := runFlow(t, caseOps, f, engine.RunOptions{Inputs: map[string]engine.Values{"val": {"value": 7.0}}})
	count := map[string]int{}
	for _, id := range s.running {
		count[id]++
	}
	wantEq(t, "running", count, map[string]int{"go": 1, "go2": 1, "val": 1, "show": 2, "ret": 2})
	wantEq(t, "final", s.final, map[string]string{"go": "done", "go2": "done", "val": "done", "show": "done", "ret": "done"})
	wantEq(t, "show.out", s.outputs["show.out"], 7.0)
	wantEq(t, "end", s.end, "run.end")
}

// Ohne Start-Node läuft im Controlflow nichts; der Lauf endet sofort mit run.end.
func TestControlflowWithoutStartNode(t *testing.T) {
	f := cfFlow(t, []map[string]any{
		cfNode("p", "print", true, nil, nil),
		cfNode("x", "const", false, nil, nil),
	}, nil)
	s := runFlow(t, caseOps, f, engine.RunOptions{})
	wantEq(t, "running", s.running, []string(nil))
	wantEq(t, "final", s.final, map[string]string{})
	wantEq(t, "end", s.end, "run.end")
}

// --- Schleifen (FL-88, FL-89) -------------------------------------------------------------------------------------

func loopFlow(t *testing.T, kind string, values map[string]any) flowjson.Flow {
	t.Helper()
	return cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("l", kind, true, []string{"body", "done"}, map[string]any{"values": values}),
		cfNode("w", "count", true, []string{"then"}, nil),
	}, []map[string]any{
		cfEdge("e1", "s", "then", "l", "exec"),
		cfEdge("e2", "l", "body", "w", "exec"),
	})
}

func loopTypes(calls *atomic.Int32) engine.NodeTypes {
	return engine.NodeTypes{
		"start": caseOps["start"],
		"count": func(engine.Ctx, engine.Values) (engine.Values, error) {
			calls.Add(1)
			return engine.Values{}, nil
		},
		engine.LoopForEach: func(engine.Ctx, engine.Values) (engine.Values, error) {
			return nil, errors.New("nie aufgerufen")
		},
	}
}

// maxIterations: Default, WithMaxIterations und RunOptions; for-each prüft die Länge vor dem ersten Durchlauf.
func TestLoopMaxIterations(t *testing.T) {
	f := loopFlow(t, engine.LoopForEach, map[string]any{"items": []any{1.0, 2.0, 3.0, 4.0, 5.0}})
	run := func(opts []engine.Option, o engine.RunOptions) (summary, int32) {
		var calls atomic.Int32
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		msgs, _ := engine.New(loopTypes(&calls), opts...).Run(ctx, f, o)
		return summarize(t, msgs), calls.Load()
	}
	s, n := run(nil, engine.RunOptions{})
	wantEq(t, "Default", s.final["l"], "done")
	wantEq(t, "Aufrufe", n, int32(5))
	s, n = run([]engine.Option{engine.WithMaxIterations(4)}, engine.RunOptions{})
	wantEq(t, "Grenze 4", s.final["l"], "error:max iterations")
	wantEq(t, "Aufrufe", n, int32(0))
	wantEq(t, "Körper", s.final["w"], "skipped")
	s, _ = run([]engine.Option{engine.WithMaxIterations(4)}, engine.RunOptions{MaxIterations: 5})
	wantEq(t, "Lauf-Option", s.final["l"], "done")
	s, _ = run([]engine.Option{engine.WithMaxIterations(0)}, engine.RunOptions{MaxIterations: -1})
	wantEq(t, "ungültig = Default", s.final["l"], "done")
}

// while mit Default-Grenze und leerem Körper: 10000 Durchläufe ohne Stapelüberlauf, dann error.
func TestLoopWhileDefaultLimit(t *testing.T) {
	var calls atomic.Int32
	f := cfFlow(t, []map[string]any{
		cfNode("s", "start", false, []string{"then"}, nil),
		cfNode("l", engine.LoopWhile, true, []string{"body", "done"}, map[string]any{"values": map[string]any{"cond": true}}),
	}, []map[string]any{cfEdge("e1", "s", "then", "l", "exec")})
	s := runFlow(t, loopTypes(&calls), f, engine.RunOptions{})
	wantEq(t, "Schleife", s.final["l"], "error:max iterations")
	wantEq(t, "Ende", s.end, "run.error: failed: l")
}

// items: kein Array → error; andere Slices aus Go-Node-Typen zählen als Liste; der eingebaute Typ geht vor NodeTypes.
func TestLoopItems(t *testing.T) {
	var calls atomic.Int32
	s := runFlow(t, loopTypes(&calls), loopFlow(t, engine.LoopForEach, map[string]any{"items": "abc"}), engine.RunOptions{})
	wantEq(t, "kein Array", s.final["l"], "error:items is not an array")
	f := loopFlow(t, engine.LoopForEach, nil)
	s = runFlow(t, loopTypes(&calls), f, engine.RunOptions{Inputs: map[string]engine.Values{"l": {"items": []string{"a", "b"}}}})
	wantEq(t, "[]string", s.final["l"], "done")
	wantEq(t, "item", s.outputs["l.item"], "b")
	wantEq(t, "index", s.outputs["l.index"], 1.0)
}

// Einzelschritt: Jede Prüfung der Schleife ist ein Schritt, jeder Körper-Node je Durchlauf einer; dazwischen ist der
// Lauf paused.
func TestLoopStep(t *testing.T) {
	var calls atomic.Int32
	f := loopFlow(t, engine.LoopForEach, map[string]any{"items": []any{1.0, 2.0, 3.0}})
	r := engine.New(loopTypes(&calls)).Start(context.Background(), f, engine.RunOptions{Step: true})
	steps := 0
	deadline := time.Now().Add(5 * time.Second)
	for r.State() != engine.StateDone && time.Now().Before(deadline) {
		if r.State() == engine.StatePaused {
			r.Step()
			steps++
			continue
		}
		time.Sleep(200 * time.Microsecond)
	}
	wantEq(t, "Schritte", steps, 8)
	s := summarize(t, r.History())
	wantEq(t, "running", strings.Join(s.running, ","), "s,l,w,l,w,l,w,l")
}
