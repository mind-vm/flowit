package ws_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
	"github.com/mind-vm/flowit/go/engine/ws"
)

const chain = `{"version":1,"nodes":[
  {"id":"a","type":"default","position":{"x":0,"y":0},"data":{"op":"src"}},
  {"id":"b","type":"default","position":{"x":0,"y":0},"data":{"op":"double"}}
],"edges":[{"id":"e","source":"a","sourceHandle":"out","target":"b","targetHandle":"in"}]}`

// twice ist der Unter-Flow jedes Subflow-Nodes (Resolver der Test-Engine): x → double → y.
const twice = `{"version":1,"nodes":[
  {"id":"x","type":"subflow-input","position":{"x":0,"y":0},"data":{}},
  {"id":"b","type":"default","position":{"x":0,"y":0},"data":{"op":"double"}},
  {"id":"y","type":"subflow-output","position":{"x":0,"y":0},"data":{}}
],"edges":[
  {"id":"e1","source":"x","sourceHandle":"out","target":"b","targetHandle":"in"},
  {"id":"e2","source":"b","sourceHandle":"out","target":"y","targetHandle":"in"}
]}`

// nested: a → Subflow-Node s (Unter-Flow twice); dieselben IDs b und e1 auf beiden Ebenen.
const nested = `{"version":1,"nodes":[
  {"id":"a","type":"default","position":{"x":0,"y":0},"data":{"op":"src"}},
  {"id":"s","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"twice"}},
  {"id":"b","type":"default","position":{"x":0,"y":0},"data":{"op":"double"}}
],"edges":[
  {"id":"e1","source":"a","sourceHandle":"out","target":"s","targetHandle":"x"},
  {"id":"e2","source":"s","sourceHandle":"y","target":"b","targetHandle":"in"}
]}`

// checkPath prüft die Nachrichten eines Laufs von nested: innere tragen path ["s"], Wurzel-Nachrichten keinen;
// b rechnet auf beiden Ebenen (innen 42, außen 84).
func checkPath(t *testing.T, msgs []engine.RunMessage) {
	t.Helper()
	inner, outer := 0, 0
	var bIn, bOut any
	for _, m := range msgs {
		switch {
		case len(m.Path) == 1 && m.Path[0] == "s":
			inner++
			if m.Type == engine.TypeNodeOutput && m.ID == "b" {
				bIn = m.Value
			}
		case len(m.Path) == 0:
			outer++
			if m.Type == engine.TypeNodeOutput && m.ID == "b" {
				bOut = m.Value
			}
		default:
			t.Fatalf("path %v", m.Path)
		}
	}
	if inner == 0 || bIn != 42.0 || bOut != 84.0 || msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatalf("inner %d, outer %d, b innen %v, außen %v: %+v", inner, outer, bIn, bOut, msgs)
	}
}

const blocking = `{"version":1,"nodes":[
  {"id":"w","type":"default","position":{"x":0,"y":0},"data":{"op":"block"}}
],"edges":[]}`

type counters struct{ aborted atomic.Int32 }

func newEngine(c *counters) *engine.Engine {
	return engine.New(engine.NodeTypes{
		"src": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			v, _ := in["value"].(float64)
			return engine.Values{"out": v}, nil
		},
		"double": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["in"].(float64) * 2}, nil
		},
		"block": func(ctx engine.Ctx, _ engine.Values) (engine.Values, error) {
			<-ctx.Context().Done()
			c.aborted.Add(1)
			return nil, errors.New("abgebrochen")
		},
	}, engine.WithResolver(func(context.Context, string) (flowjson.Flow, error) {
		return flowjson.Parse([]byte(twice))
	}))
}

func setup(t *testing.T, opts ws.Options) (*httptest.Server, *counters) {
	t.Helper()
	c := &counters{}
	ts := httptest.NewServer(ws.New(newEngine(c), opts))
	t.Cleanup(ts.Close)
	return ts, c
}

func dial(t *testing.T, ctx context.Context, ts *httptest.Server, origin string) *websocket.Conn {
	t.Helper()
	h := http.Header{}
	if origin != "" {
		h.Set("Origin", origin)
	}
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(ts.URL, "http"), &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return c
}

func send(t *testing.T, c *websocket.Conn, v any) {
	t.Helper()
	b, _ := json.Marshal(v)
	if err := c.Write(context.Background(), websocket.MessageText, b); err != nil {
		t.Fatal(err)
	}
}

func runCmd(flow string, extra map[string]any) map[string]any {
	m := map[string]any{"type": "run", "flow": json.RawMessage(flow), "inputs": map[string]any{}, "step": false}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

// recv liest die nächste Nachricht; ok=false, wenn der Server schließt (closeStatus dann gesetzt).
func recv(t *testing.T, c *websocket.Conn) (engine.RunMessage, websocket.StatusCode, bool) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, data, err := c.Read(ctx)
	if err != nil {
		st := websocket.CloseStatus(err)
		if st == -1 {
			t.Fatalf("Lesen: %v", err)
		}
		return engine.RunMessage{}, st, false
	}
	var m engine.RunMessage
	if err := json.Unmarshal(data, &m); err != nil || m.Valid() != nil {
		t.Fatalf("%s: %v %v", data, err, m.Valid())
	}
	return m, 0, true
}

func readAll(t *testing.T, c *websocket.Conn) ([]engine.RunMessage, websocket.StatusCode) {
	t.Helper()
	var out []engine.RunMessage
	for {
		m, st, ok := recv(t, c)
		if !ok {
			return out, st
		}
		out = append(out, m)
	}
}

func until(t *testing.T, c *websocket.Conn, pred func(engine.RunMessage) bool) {
	t.Helper()
	for {
		m, _, ok := recv(t, c)
		if !ok {
			t.Fatal("Verbindung endete vorzeitig")
		}
		if pred(m) {
			return
		}
	}
}

func TestRun(t *testing.T) {
	ts, _ := setup(t, ws.Options{})
	c := dial(t, context.Background(), ts, "")
	send(t, c, runCmd(chain, map[string]any{"inputs": map[string]any{"a": map[string]any{"value": 21}}}))
	msgs, st := readAll(t, c)
	if st != websocket.StatusNormalClosure {
		t.Fatalf("Close %v", st)
	}
	if msgs[0].Type != engine.TypeRunStart || msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatalf("%+v", msgs)
	}
	for _, m := range msgs {
		if m.Type == engine.TypeNodeOutput && m.ID == "b" && m.Value != 42.0 {
			t.Fatalf("b = %v", m.Value)
		}
	}
}

// path (FL-91) kommt unverändert über den WebSocket an.
func TestPath(t *testing.T) {
	ts, _ := setup(t, ws.Options{})
	c := dial(t, context.Background(), ts, "")
	send(t, c, runCmd(nested, map[string]any{"inputs": map[string]any{"a": map[string]any{"value": 21}}}))
	msgs, _ := readAll(t, c)
	checkPath(t, msgs)
}

func TestStepResumeAndForeignRunID(t *testing.T) {
	ts, _ := setup(t, ws.Options{})
	c := dial(t, context.Background(), ts, "")
	// wie der Runner: Start und sofort `step` ohne runId (run.start ist noch nicht da)
	send(t, c, runCmd(chain, map[string]any{"step": true, "runId": "w-1"}))
	send(t, c, map[string]any{"type": "step"})
	until(t, c, func(m engine.RunMessage) bool { return m.ID == "a" && m.Status == engine.StatusDone })
	// fremde runId wird verworfen, kaputte Frames auch
	send(t, c, map[string]any{"type": "stop", "runId": "andere"})
	if err := c.Write(context.Background(), websocket.MessageText, []byte("{kaputt")); err != nil {
		t.Fatal(err)
	}
	send(t, c, map[string]any{"type": "resume", "runId": "w-1"})
	msgs, _ := readAll(t, c)
	last := msgs[len(msgs)-1]
	if last.Type != engine.TypeRunEnd || last.RunID != "w-1" {
		t.Fatalf("Ende %+v", last)
	}
}

func TestStop(t *testing.T) {
	ts, c0 := setup(t, ws.Options{})
	c := dial(t, context.Background(), ts, "")
	send(t, c, runCmd(blocking, nil))
	until(t, c, func(m engine.RunMessage) bool { return m.Status == engine.StatusRunning })
	send(t, c, map[string]any{"type": "stop"})
	msgs, _ := readAll(t, c)
	if last := msgs[len(msgs)-1]; last.Type != engine.TypeRunError || last.Message != "stopped" {
		t.Fatalf("Ende %+v", last)
	}
	if c0.aborted.Load() != 1 {
		t.Fatal("Node-Kontext nicht beendet")
	}
}

func TestClientCloseStopsRun(t *testing.T) {
	var run atomic.Pointer[engine.Run]
	ts, cnt := setup(t, ws.Options{OnStart: func(_ *http.Request, r *engine.Run) { run.Store(r) }})
	c := dial(t, context.Background(), ts, "")
	send(t, c, runCmd(blocking, nil))
	until(t, c, func(m engine.RunMessage) bool { return m.Status == engine.StatusRunning })
	c.CloseNow()
	last, err := run.Load().Wait()
	if err == nil || last.Message != "stopped" {
		t.Fatalf("Ende %+v %v", last, err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for cnt.aborted.Load() != 1 {
		if time.Now().After(deadline) {
			t.Fatal("Node-Kontext nicht beendet")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestInvalidStart(t *testing.T) {
	ts, _ := setup(t, ws.Options{Prepare: func(_ *http.Request, req *ws.Request) error {
		if len(req.Flow.Nodes) > 1 {
			return errors.New("zu groß")
		}
		return nil
	}})
	cases := map[string]any{
		"falscher Typ":     map[string]any{"type": "stop"},
		"ohne flow":        map[string]any{"type": "run"},
		"flow kaputt":      map[string]any{"type": "run", "flow": "x"},
		"runId kaputt":     runCmd(blocking, map[string]any{"runId": "a b"}),
		"kein JSON":        nil,
		"Prepare lehnt ab": runCmd(chain, nil),
	}
	for name, v := range cases {
		c := dial(t, context.Background(), ts, "")
		if v == nil {
			_ = c.Write(context.Background(), websocket.MessageText, []byte("hallo"))
		} else {
			send(t, c, v)
		}
		msgs, st := readAll(t, c)
		if len(msgs) != 1 || msgs[0].Type != engine.TypeRunError || msgs[0].RunID != ws.RejectedRunID || st != websocket.StatusPolicyViolation {
			t.Errorf("%s: %+v, %v", name, msgs, st)
		}
	}
	c := dial(t, context.Background(), ts, "")
	_ = c.Write(context.Background(), websocket.MessageBinary, []byte(`{"type":"run"}`))
	if msgs, _ := readAll(t, c); len(msgs) != 1 || !strings.Contains(msgs[0].Message, "text frame") {
		t.Errorf("binär: %+v", msgs)
	}
}

func TestStartTimeoutAndReadLimit(t *testing.T) {
	ts, _ := setup(t, ws.Options{StartTimeout: 30 * time.Millisecond, ReadLimit: 64})
	c := dial(t, context.Background(), ts, "")
	start := time.Now()
	if _, _, err := c.Read(context.Background()); err == nil || time.Since(start) > 2*time.Second {
		t.Errorf("Timeout: %v nach %v", err, time.Since(start))
	}
	c = dial(t, context.Background(), ts, "")
	send(t, c, runCmd(chain, nil)) // größer als 64 Bytes
	_, st := readAll(t, c)
	if st != websocket.StatusMessageTooBig {
		t.Errorf("ReadLimit: %v", st)
	}
}

func TestOrigin(t *testing.T) {
	ts, _ := setup(t, ws.Options{})
	// gleiche Origin: erlaubt
	c := dial(t, context.Background(), ts, ts.URL)
	send(t, c, runCmd(chain, nil))
	if msgs, _ := readAll(t, c); msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatal(msgs)
	}
	// fremde Origin: 403
	_, resp, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(ts.URL, "http"),
		&websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"http://evil.example"}}})
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("fremde Origin: %v %v", err, resp)
	}
	// freigegeben per OriginPatterns
	ts2, _ := setup(t, ws.Options{OriginPatterns: []string{"http://good.example:5173"}})
	c = dial(t, context.Background(), ts2, "http://good.example:5173")
	send(t, c, runCmd(chain, nil))
	if msgs, _ := readAll(t, c); msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatal(msgs)
	}
	_, resp, err = websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(ts2.URL, "http"),
		&websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"http://good.example:9999"}}})
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("anderer Port: %v %v", err, resp)
	}
}

// Request.Resolver (aus Prepare) gilt je Lauf und hat Vorrang vor dem Resolver der Engine.
func TestRequestResolver(t *testing.T) {
	ts, _ := setup(t, ws.Options{Prepare: func(_ *http.Request, req *ws.Request) error {
		r, err := engine.TakeBundle(&req.Flow)
		req.Resolver = r
		return err
	}})
	// nested mit eigenem Unter-Flow `twice` (x → double → double → y) im Feld `flows`
	quad := strings.Replace(strings.Replace(twice,
		`{"id":"e2","source":"b"`, `{"id":"e3","source":"b","sourceHandle":"out","target":"c","targetHandle":"in"},
  {"id":"e2","source":"c"`, 1),
		`{"id":"y",`, `{"id":"c","type":"default","position":{"x":0,"y":0},"data":{"op":"double"}},
  {"id":"y",`, 1)
	bundle := strings.TrimSuffix(strings.TrimSpace(nested), "}") + `,"flows":{"twice":` + quad + `}}`
	for flow, want := range map[string]float64{bundle: 168, nested: 84} {
		c := dial(t, context.Background(), ts, "")
		send(t, c, runCmd(flow, map[string]any{"inputs": map[string]any{"a": map[string]any{"value": 21}}}))
		msgs, _ := readAll(t, c)
		var got any
		for _, m := range msgs {
			if m.Type == engine.TypeNodeOutput && m.ID == "b" && len(m.Path) == 0 {
				got = m.Value
			}
		}
		if got != want {
			t.Fatalf("b = %v, erwartet %v: %+v", got, want, msgs)
		}
	}
}
