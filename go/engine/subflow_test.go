package engine_test

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Randfälle der Subflow-Ausführung (FL-90, FL-91) über die Konformitätsfälle hinaus; Erwartungen wie in
// `src/engine/engine.test.ts` („Subflows“).

// double: x → mul(k=2) → y.
const doubleFlow = `{"version":1,"nodes":[
  {"id":"x","type":"subflow-input","position":{"x":0,"y":0},"data":{"dataType":"number"}},
  {"id":"dbl","type":"default","position":{"x":0,"y":0},"data":{"op":"mul","values":{"k":2}}},
  {"id":"y","type":"subflow-output","position":{"x":0,"y":0},"data":{"dataType":"number"}}
],"edges":[
  {"id":"e1","source":"x","sourceHandle":"out","target":"dbl","targetHandle":"in"},
  {"id":"e2","source":"dbl","sourceHandle":"out","target":"y","targetHandle":"in"}
]}`

// rootFlow: a(5) → s(double) → z.
const rootFlow = `{"version":1,"nodes":[
  {"id":"a","type":"default","position":{"x":0,"y":0},"data":{"op":"const","values":{"value":5}}},
  {"id":"s","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"double"}},
  {"id":"z","type":"default","position":{"x":0,"y":0},"data":{"op":"mul"}}
],"edges":[
  {"id":"r1","source":"a","sourceHandle":"out","target":"s","targetHandle":"x"},
  {"id":"r2","source":"s","sourceHandle":"y","target":"z","targetHandle":"in"}
]}`

func subTypes() engine.NodeTypes {
	t := engine.NodeTypes{}
	for k, v := range caseOps {
		t[k] = v
	}
	t["subflow"] = func(engine.Ctx, engine.Values) (engine.Values, error) { return engine.Values{"y": "host"}, nil }
	return t
}

func resolverOf(t *testing.T, flows map[string]string) engine.Resolver {
	return func(_ context.Context, id string) (flowjson.Flow, error) {
		s, ok := flows[id]
		if !ok {
			return flowjson.Flow{}, errors.New("no " + id)
		}
		return parseFlow(t, s), nil
	}
}

func output(msgs []engine.RunMessage, id, handle string) any {
	for _, m := range msgs {
		if m.Type == engine.TypeNodeOutput && m.ID == id && m.Handle == handle && len(m.Path) == 0 {
			return m.Value
		}
	}
	return nil
}

func statusMsg(msgs []engine.RunMessage, id, status string) *engine.RunMessage {
	for i, m := range msgs {
		if m.Type == engine.TypeNodeStatus && m.ID == id && m.Status == status {
			return &msgs[i]
		}
	}
	return nil
}

func TestSubflowWithoutAndWithResolver(t *testing.T) {
	root := parseFlow(t, rootFlow)
	plain, _ := engine.New(subTypes()).Run(context.Background(), root, engine.RunOptions{})
	if v := output(plain, "s", "y"); v != "host" {
		t.Fatalf("ohne Resolver: s.y = %v", v)
	}
	var calls []string
	e := engine.New(subTypes(), engine.WithResolver(func(ctx context.Context, id string) (flowjson.Flow, error) {
		calls = append(calls, id)
		return parseFlow(t, doubleFlow), nil
	}))
	msgs, err := e.Run(context.Background(), root, engine.RunOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(calls, []string{"double"}) || output(msgs, "s", "y") != 10.0 || output(msgs, "z", "out") != 10.0 {
		t.Fatalf("calls %v, s.y %v, z.out %v", calls, output(msgs, "s", "y"), output(msgs, "z", "out"))
	}
	inner := map[string]bool{"x": true, "dbl": true, "y": true, "e1": true, "e2": true}
	for _, m := range msgs {
		want := []string(nil)
		if inner[m.ID] {
			want = []string{"s"}
		}
		if !reflect.DeepEqual(m.Path, want) {
			t.Errorf("%+v: path %v, erwartet %v", m, m.Path, want)
		}
	}
}

func TestSubflowRunOptionsResolver(t *testing.T) {
	root := parseFlow(t, rootFlow)
	triple := strings.Replace(doubleFlow, `"k":2`, `"k":3`, 1)
	// Nur je Lauf: ohne WithResolver führt RunOptions.Resolver den Subflow-Node aus.
	msgs, err := engine.New(subTypes()).Run(context.Background(), root,
		engine.RunOptions{Resolver: resolverOf(t, map[string]string{"double": doubleFlow})})
	if err != nil || output(msgs, "s", "y") != 10.0 {
		t.Fatalf("nur RunOptions: %v, s.y = %v", err, output(msgs, "s", "y"))
	}
	// Vorrang vor WithResolver; ein Lauf ohne RunOptions.Resolver nimmt weiter den der Engine.
	e := engine.New(subTypes(), engine.WithResolver(resolverOf(t, map[string]string{"double": doubleFlow})))
	msgs, err = e.Run(context.Background(), root, engine.RunOptions{Resolver: resolverOf(t, map[string]string{"double": triple})})
	if err != nil || output(msgs, "s", "y") != 15.0 {
		t.Fatalf("Vorrang: %v, s.y = %v", err, output(msgs, "s", "y"))
	}
	msgs, err = e.Run(context.Background(), root, engine.RunOptions{})
	if err != nil || output(msgs, "s", "y") != 10.0 {
		t.Fatalf("Engine-Resolver: %v, s.y = %v", err, output(msgs, "s", "y"))
	}
}

func TestSubflowInputsOnlyAtRoot(t *testing.T) {
	e := engine.New(subTypes(), engine.WithResolver(resolverOf(t, map[string]string{"double": doubleFlow})))
	f := parseFlow(t, `{"version":1,"nodes":[{"id":"s","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"double"}}],"edges":[]}`)
	msgs, err := e.Run(context.Background(), f, engine.RunOptions{Inputs: map[string]engine.Values{"s": {"x": 3.0}, "dbl": {"k": 100.0}}})
	if err != nil || output(msgs, "s", "y") != 6.0 {
		t.Fatalf("%v, s.y = %v", err, output(msgs, "s", "y"))
	}
}

func TestSubflowResolveErrors(t *testing.T) {
	e := engine.New(subTypes(), engine.WithResolver(func(_ context.Context, id string) (flowjson.Flow, error) {
		if id == "boom" {
			panic("kaputt")
		}
		return flowjson.Flow{}, errors.New("no " + id)
	}))
	f := parseFlow(t, `{"version":1,"nodes":[
	  {"id":"a","type":"subflow","position":{"x":0,"y":0},"data":{}},
	  {"id":"b","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"gone"}},
	  {"id":"c","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"boom"}}
	],"edges":[]}`)
	msgs, err := e.Run(context.Background(), f, engine.RunOptions{})
	want := map[string]string{"a": "missing flowId", "b": "resolve: no gone", "c": "resolve: panic: kaputt"}
	for id, w := range want {
		if m := statusMsg(msgs, id, engine.StatusError); m == nil || m.Message != w {
			t.Errorf("%s: %+v, erwartet %q", id, m, w)
		}
	}
	var re *engine.RunError
	if !errors.As(err, &re) || re.Message != "failed: a, b, c" {
		t.Fatalf("%v", err)
	}
}

func TestSubflowInnerCycle(t *testing.T) {
	e := engine.New(subTypes(), engine.WithResolver(resolverOf(t, map[string]string{"cyc": `{"version":1,"nodes":[
	  {"id":"p","type":"default","position":{"x":0,"y":0},"data":{"op":"const"}},
	  {"id":"q","type":"default","position":{"x":0,"y":0},"data":{"op":"const"}}
	],"edges":[
	  {"id":"e1","source":"p","sourceHandle":"out","target":"q","targetHandle":"in"},
	  {"id":"e2","source":"q","sourceHandle":"out","target":"p","targetHandle":"in"}
	]}`})))
	f := parseFlow(t, `{"version":1,"nodes":[{"id":"s","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"cyc"}}],"edges":[]}`)
	msgs, _ := e.Run(context.Background(), f, engine.RunOptions{})
	if m := statusMsg(msgs, "p", engine.StatusError); m == nil || m.Message != "cycle" || !reflect.DeepEqual(m.Path, []string{"s"}) {
		t.Errorf("p: %+v", m)
	}
	if m := statusMsg(msgs, "s", engine.StatusError); m == nil || m.Message != "subflow: p, q" {
		t.Errorf("s: %+v", m)
	}
}

func TestSubflowMaxDepthOptions(t *testing.T) {
	chain := func(_ context.Context, id string) (flowjson.Flow, error) {
		n := len(id)
		return parseFlow(t, `{"version":1,"nodes":[{"id":"r","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"`+strings.Repeat("f", n+1)+`"}}],"edges":[]}`), nil
	}
	root, _ := chain(context.Background(), "")
	depth := func(e *engine.Engine, o engine.RunOptions) int {
		msgs, _ := e.Run(context.Background(), root, o)
		for _, m := range msgs {
			if m.Message == "max depth" {
				return len(m.Path)
			}
		}
		return -1
	}
	if d := depth(engine.New(subTypes(), engine.WithResolver(chain)), engine.RunOptions{}); d != engine.MaxDepth {
		t.Errorf("Default: %d", d)
	}
	e3 := engine.New(subTypes(), engine.WithResolver(chain), engine.WithMaxDepth(3))
	if d := depth(e3, engine.RunOptions{}); d != 3 {
		t.Errorf("WithMaxDepth(3): %d", d)
	}
	if d := depth(e3, engine.RunOptions{MaxDepth: 1}); d != 1 {
		t.Errorf("RunOptions.MaxDepth 1: %d", d)
	}
}

// Im Einzelschritt ist der Lauf `paused`, während der Subflow-Node `running` ist und ein innerer Node wartet.
func TestSubflowStepPausedWhileInnerLevelRuns(t *testing.T) {
	e := engine.New(subTypes(), engine.WithResolver(func(_ context.Context, _ string) (flowjson.Flow, error) {
		time.Sleep(5 * time.Millisecond) // Auflösen dauert: in der Zeit nicht paused
		return parseFlow(t, doubleFlow), nil
	}))
	run := e.Start(context.Background(), parseFlow(t, rootFlow), engine.RunOptions{Step: true})
	var seen []string
	for run.State() != engine.StateDone {
		if run.State() != engine.StatePaused {
			time.Sleep(200 * time.Microsecond)
			continue
		}
		st := map[string]string{}
		var order []string
		for _, m := range run.History() {
			if m.Type == engine.TypeNodeStatus {
				k := strings.Join(append(append([]string{}, m.Path...), m.ID), "/")
				if _, ok := st[k]; !ok {
					order = append(order, k)
				}
				st[k] = m.Status
			}
		}
		var running []string
		for _, k := range order {
			if st[k] == engine.StatusRunning {
				running = append(running, k)
			}
		}
		seen = append(seen, strings.Join(running, ","))
		run.Step()
	}
	if want := []string{"", "", "s", "s", "s", ""}; !reflect.DeepEqual(seen, want) {
		t.Fatalf("running je Pause %q, erwartet %q", seen, want)
	}
}

func TestSubflowStopWhileResolving(t *testing.T) {
	started := make(chan struct{})
	e := engine.New(subTypes(), engine.WithResolver(func(ctx context.Context, _ string) (flowjson.Flow, error) {
		close(started)
		<-ctx.Done()
		return parseFlow(t, doubleFlow), nil
	}))
	run := e.Start(context.Background(), parseFlow(t, rootFlow), engine.RunOptions{})
	<-started
	run.Stop()
	if _, err := run.Wait(); err == nil || !strings.Contains(err.Error(), "stopped") {
		t.Fatalf("%v", err)
	}
	msgs := run.History()
	if m := statusMsg(msgs, "s", engine.StatusSkipped); m == nil || m.Message != "stopped" {
		t.Errorf("s: %+v", m)
	}
	for _, m := range msgs {
		if len(m.Path) > 0 {
			t.Errorf("innere Nachricht nach Stop: %+v", m)
		}
	}
}

func TestSubflowPorts(t *testing.T) {
	n := func(typ string, data map[string]any) flowjson.Node {
		return flowjson.Node{ID: "a", Type: typ, Data: data}
	}
	cases := []struct {
		n    flowjson.Node
		want []engine.Port
	}{
		{n("subflow-input", map[string]any{"dataType": "exec"}), []engine.Port{{Inner: "out", Outer: "a", Exec: true}}},
		{n("subflow-output", nil), []engine.Port{{Inner: "in", Outer: "a"}}},
		{n("subflow-input", map[string]any{"pins": []any{map[string]any{"id": "run", "dataType": "exec"}, map[string]any{"id": "v"}, 3.0}}),
			[]engine.Port{{Inner: "run", Outer: "run", Exec: true}, {Inner: "v", Outer: "v"}}},
	}
	for _, c := range cases {
		if got := engine.SubflowPorts(c.n); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%+v: %+v, erwartet %+v", c.n, got, c.want)
		}
	}
}
