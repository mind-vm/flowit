package engine_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

func parseFlow(t *testing.T, s string) flowjson.Flow {
	t.Helper()
	f, err := flowjson.Parse([]byte(s))
	if err != nil {
		t.Fatal(err)
	}
	return f
}

const twoNodes = `{"version":1,"nodes":[
  {"id":"a","type":"default","position":{"x":0,"y":0},"data":{"op":"src"}},
  {"id":"b","type":"default","position":{"x":0,"y":0},"data":{"op":"dst"}}
],"edges":[{"id":"e","source":"a","sourceHandle":"out","target":"b","targetHandle":"in"}]}`

func TestRunMessageJSON(t *testing.T) {
	p := 0.0
	cases := []struct {
		m    engine.RunMessage
		want string
	}{
		{engine.RunMessage{Type: "run.start", RunID: "r"}, `{"type":"run.start","runId":"r"}`},
		{engine.RunMessage{Type: "node.output", RunID: "r", ID: "n", Handle: "out"}, `{"type":"node.output","runId":"r","id":"n","handle":"out","value":null}`},
		{engine.RunMessage{Type: "node.output", RunID: "r", ID: "n", Handle: "out", Value: false}, `{"type":"node.output","runId":"r","id":"n","handle":"out","value":false}`},
		{engine.RunMessage{Type: "node.status", RunID: "r", ID: "n", Status: "running", Progress: &p}, `{"type":"node.status","runId":"r","id":"n","status":"running","progress":0}`},
		{engine.RunMessage{Type: "run.error", RunID: "r"}, `{"type":"run.error","runId":"r","message":""}`},
		{engine.RunMessage{Type: "edge.status", RunID: "r", ID: "e", Status: "done", Message: "x"}, `{"type":"edge.status","runId":"r","id":"e","status":"done"}`},
		// path (FL-91) nur an node.status, edge.status und node.output, leer nicht
		{engine.RunMessage{Type: "node.status", RunID: "r", ID: "n", Status: "done", Path: []string{"s1", "s2"}}, `{"type":"node.status","runId":"r","id":"n","status":"done","path":["s1","s2"]}`},
		{engine.RunMessage{Type: "edge.status", RunID: "r", ID: "e", Status: "done", Path: []string{"s"}}, `{"type":"edge.status","runId":"r","id":"e","status":"done","path":["s"]}`},
		{engine.RunMessage{Type: "node.output", RunID: "r", ID: "n", Handle: "out", Value: 1, Path: []string{"s"}}, `{"type":"node.output","runId":"r","id":"n","handle":"out","value":1,"path":["s"]}`},
		{engine.RunMessage{Type: "node.status", RunID: "r", ID: "n", Status: "done", Path: []string{}}, `{"type":"node.status","runId":"r","id":"n","status":"done"}`},
		{engine.RunMessage{Type: "run.end", RunID: "r", Path: []string{"s"}}, `{"type":"run.end","runId":"r"}`},
	}
	for _, c := range cases {
		b, err := json.Marshal(c.m)
		if err != nil || string(b) != c.want {
			t.Errorf("%+v: %s (%v), erwartet %s", c.m, b, err, c.want)
		}
		var back engine.RunMessage
		if err := json.Unmarshal(b, &back); err != nil || back.Valid() != nil {
			t.Errorf("%s: zurück %+v, %v", b, back, err)
		}
	}
	bad := []engine.RunMessage{
		{Type: "run.start"},
		{Type: "x", RunID: "r"},
		{Type: "node.status", RunID: "r", ID: "n", Status: "active"},
		{Type: "edge.status", RunID: "r", ID: "e", Status: "queued"},
		{Type: "node.output", RunID: "r", ID: "n"},
		{Type: "node.status", RunID: "r", ID: "n", Status: "running", Progress: ptr(1.5)},
		{Type: "edge.status", RunID: "r", ID: "e", Status: "done", Path: []string{"s", ""}},
	}
	for _, m := range bad {
		if m.Valid() == nil {
			t.Errorf("%+v gilt als gültig", m)
		}
	}
}

func ptr(f float64) *float64 { return &f }

func TestMessagesChannelOnMessageAndHistoryAgree(t *testing.T) {
	e := engine.New(engine.NodeTypes{
		"src": func(c engine.Ctx, _ engine.Values) (engine.Values, error) {
			c.Progress(0.5)
			c.Progress(2) // ignoriert
			c.Message("halb")
			return engine.Values{"out": 1}, nil
		},
		"dst": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["in"]}, nil
		},
	})
	var cb []engine.RunMessage
	r := e.Start(context.Background(), parseFlow(t, twoNodes), engine.RunOptions{
		RunID:     "fix",
		OnMessage: func(m engine.RunMessage) { cb = append(cb, m) },
	})
	var ch []engine.RunMessage
	for m := range r.Messages() {
		ch = append(ch, m)
	}
	if _, err := r.Wait(); err != nil {
		t.Fatal(err)
	}
	h := r.History()
	if !reflect.DeepEqual(ch, h) || !reflect.DeepEqual(cb, h) {
		t.Fatalf("Kanal, Callback und History weichen ab:\n%v\n%v\n%v", ch, cb, h)
	}
	// Ein später geöffneter Kanal liefert alles noch einmal.
	n := 0
	for range r.Messages() {
		n++
	}
	if n != len(h) || r.State() != engine.StateDone || r.ID() != "fix" {
		t.Fatalf("Wiederholung %d/%d, Zustand %s, ID %s", n, len(h), r.State(), r.ID())
	}
	var prog, text bool
	for _, m := range h {
		if m.RunID != "fix" {
			t.Fatalf("runId %q", m.RunID)
		}
		if m.ID == "a" && m.Progress != nil && *m.Progress == 0.5 {
			prog = true
		}
		if m.ID == "a" && m.Message == "halb" && m.Status == engine.StatusRunning {
			text = true
		}
		if m.Progress != nil && *m.Progress == 2 {
			t.Fatal("progress 2 gemeldet")
		}
	}
	if !prog || !text {
		t.Fatalf("Zwischenstände fehlen: %v", h)
	}
}

func TestErrorsUnknownTypeAndPanic(t *testing.T) {
	e := engine.New(engine.NodeTypes{
		"src": func(engine.Ctx, engine.Values) (engine.Values, error) { panic("au") },
	})
	msgs, err := e.Run(context.Background(), parseFlow(t, twoNodes), engine.RunOptions{})
	var re *engine.RunError
	if !errors.As(err, &re) || re.Message != "failed: a" {
		t.Fatalf("Fehler %v", err)
	}
	want := map[string]string{"a": "error:panic: au", "b": "skipped:"}
	for _, m := range msgs {
		if m.Type == engine.TypeNodeStatus && terminalStatus(m.Status) {
			if got := m.Status + ":" + m.Message; got != want[m.ID] {
				t.Errorf("%s: %s, erwartet %s", m.ID, got, want[m.ID])
			}
		}
	}
	// Unbekannter Typ (b hat keinen Typ, a liefert einen Wert).
	e = engine.New(engine.NodeTypes{
		"src": func(engine.Ctx, engine.Values) (engine.Values, error) { return engine.Values{"out": nil}, nil },
	})
	msgs, err = e.Run(context.Background(), parseFlow(t, twoNodes), engine.RunOptions{})
	if err == nil || err.Error() != "flowit: run.error: failed: b" {
		t.Fatalf("Fehler %v", err)
	}
	found := false
	for _, m := range msgs {
		if m.ID == "b" && m.Status == engine.StatusError && m.Message == `unknown node type "dst"` {
			found = true
		}
		if m.Type == engine.TypeNodeOutput && m.Value != nil {
			t.Fatalf("null-Wert verändert: %+v", m)
		}
	}
	if !found {
		t.Fatalf("Meldung fehlt: %v", msgs)
	}
}

func terminalStatus(s string) bool {
	return s == engine.StatusDone || s == engine.StatusError || s == engine.StatusSkipped
}

func TestContextCancelStops(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	e := engine.New(engine.NodeTypes{
		"src": func(c engine.Ctx, _ engine.Values) (engine.Values, error) {
			cancel()
			<-c.Context().Done()
			return nil, c.Context().Err()
		},
		"dst": func(engine.Ctx, engine.Values) (engine.Values, error) { return nil, nil },
	})
	_, err := e.Run(ctx, parseFlow(t, twoNodes), engine.RunOptions{})
	if err == nil || !strings.HasSuffix(err.Error(), "stopped") {
		t.Fatalf("Fehler %v", err)
	}
}

func TestStepResumeAndTypeOf(t *testing.T) {
	e := engine.New(engine.NodeTypes{
		"default": func(_ engine.Ctx, in engine.Values) (engine.Values, error) { return engine.Values{"out": 1}, nil },
	}, engine.WithTypeOf(func(n flowjson.Node) string { return n.Type }))
	r := e.Start(context.Background(), parseFlow(t, twoNodes), engine.RunOptions{Step: true})
	deadline := time.Now().Add(5 * time.Second)
	for r.State() != engine.StatePaused {
		if time.Now().After(deadline) {
			t.Fatal("kein paused")
		}
		time.Sleep(time.Millisecond)
	}
	r.Resume()
	if _, err := r.Wait(); err != nil {
		t.Fatal(err)
	}
	r.Stop() // nach dem Ende wirkungslos
	r.Step()
	if last := r.History()[len(r.History())-1]; last.Type != engine.TypeRunEnd {
		t.Fatalf("Ende %+v", last)
	}
}

func TestEmptyFlowEnds(t *testing.T) {
	msgs, err := engine.New(nil).Run(context.Background(), flowjson.Flow{Version: 1}, engine.RunOptions{})
	if err != nil || len(msgs) != 2 || msgs[1].Type != engine.TypeRunEnd {
		t.Fatalf("%v %v", msgs, err)
	}
}

func TestExecPinsAndCycles(t *testing.T) {
	n := func(typ, data string) flowjson.Node {
		var d map[string]any
		_ = json.Unmarshal([]byte(data), &d)
		return flowjson.Node{ID: "n", Type: typ, Data: d}
	}
	got := []engine.Pins{
		engine.ExecPins(n("blueprint", `{"pins":[{"id":"i","kind":"target","dataType":"exec"},{"id":"o","kind":"source","dataType":"exec"},{"id":"v","kind":"source","dataType":"number"}]}`)),
		engine.ExecPins(n("subflow-input", `{"pins":[{"id":"x","kind":"target","dataType":"exec"}]}`)),
		engine.ExecPins(n("subflow-output", `{"dataType":"exec"}`)),
		engine.ExecPins(n("subflow-input", `{"dataType":"exec"}`)),
		engine.ExecPins(n("default", `{"dataType":"exec"}`)),
	}
	want := []engine.Pins{
		{In: []string{"i"}, Out: []string{"o"}},
		{Out: []string{"x"}},
		{In: []string{"in"}},
		{Out: []string{"out"}},
		{},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%+v", got)
	}
	nodes := []flowjson.Node{{ID: "c"}, {ID: "b"}, {ID: "a"}, {ID: "s"}}
	edges := []flowjson.Edge{{Source: "a", Target: "b"}, {Source: "b", Target: "a"}, {Source: "s", Target: "s"}, {Source: "c", Target: "x"}}
	if c := engine.CycleNodes(nodes, edges); !reflect.DeepEqual(c, []string{"a", "b", "s"}) {
		t.Fatalf("Zyklus %v", c)
	}
}

func TestWarnLastMessageLogAndErrorWins(t *testing.T) {
	var mu sync.Mutex
	var logs []string
	e := engine.New(engine.NodeTypes{
		"twice": func(c engine.Ctx, _ engine.Values) (engine.Values, error) {
			c.Warn("eins")
			c.Warn("zwei")
			return engine.Values{"out": 1}, nil
		},
		"boom": func(c engine.Ctx, _ engine.Values) (engine.Values, error) {
			c.Warn("vorher")
			return nil, errors.New("kaputt")
		},
	})
	flow := parseFlow(t, `{"version":1,"nodes":[
  {"id":"t","type":"default","position":{"x":0,"y":0},"data":{"op":"twice"}},
  {"id":"b","type":"default","position":{"x":0,"y":0},"data":{"op":"boom"}}
],"edges":[]}`)
	msgs, err := e.Run(context.Background(), flow, engine.RunOptions{OnLog: func(id string, args []any) {
		mu.Lock()
		defer mu.Unlock()
		logs = append(logs, fmt.Sprint(append([]any{id}, args...)...))
	}})
	var re *engine.RunError
	if !errors.As(err, &re) || re.Message != "failed: b" {
		t.Fatalf("Ende: %v", err)
	}
	warnings := 0
	for _, m := range msgs {
		if m.Type != engine.TypeNodeStatus {
			continue
		}
		if m.Status == engine.StatusWarning {
			warnings++
			if m.ID != "t" || m.Message != "zwei" {
				t.Errorf("Warnung: %+v", m)
			}
		}
		if m.ID == "b" && m.Status == engine.StatusError && m.Message != "kaputt" {
			t.Errorf("Fehler: %+v", m)
		}
	}
	if warnings != 1 {
		t.Errorf("%d warning-Status, erwartet 1", warnings)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(logs) != 3 {
		t.Errorf("OnLog: %v", logs)
	}
}
