package sse_test

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
	"github.com/mind-vm/flowit/go/engine/sse"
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

// started zählt gestartete, aborted abgebrochene block-Nodes.
type counters struct{ started, aborted atomic.Int32 }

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
			c.started.Add(1)
			<-ctx.Context().Done()
			c.aborted.Add(1)
			return nil, errors.New("abgebrochen")
		},
	}, engine.WithResolver(func(context.Context, string) (flowjson.Flow, error) {
		return flowjson.Parse([]byte(twice))
	}))
}

func streamURL(base string, flow string, extra url.Values) string {
	q := url.Values{"flow": {flow}}
	for k, v := range extra {
		q[k] = v
	}
	return base + "/runs/stream?" + q.Encode()
}

func setup(t *testing.T, opts sse.Options) (*httptest.Server, *sse.Server, *counters) {
	t.Helper()
	c := &counters{}
	srv := sse.New(newEngine(c), opts)
	mux := http.NewServeMux()
	mux.Handle("/runs/", http.StripPrefix("/runs", srv))
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	return ts, srv, c
}

// reader liest Ereignisse eines SSE-Stroms.
type reader struct {
	resp *http.Response
	sc   *bufio.Scanner
}

func open(t *testing.T, ctx context.Context, u string) *reader {
	t.Helper()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Accept", "text/event-stream")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return &reader{resp: resp, sc: bufio.NewScanner(resp.Body)}
}

// next liefert die nächste Nachricht, ok=false am Ende des Stroms. Mit comments kehrt es auch nach jeder
// Kommentarzeile zurück (leere Nachricht) und hängt sie an.
func (r *reader) next(t *testing.T, comments *[]string) (engine.RunMessage, bool) {
	t.Helper()
	for r.sc.Scan() {
		line := r.sc.Text()
		switch {
		case strings.HasPrefix(line, ":"):
			if comments != nil {
				*comments = append(*comments, line)
				return engine.RunMessage{}, true
			}
		case strings.HasPrefix(line, "data: "):
			var m engine.RunMessage
			if err := json.Unmarshal([]byte(line[6:]), &m); err != nil {
				t.Fatalf("%q: %v", line, err)
			}
			if err := m.Valid(); err != nil {
				t.Fatalf("%q: %v", line, err)
			}
			return m, true
		case line == "":
		default:
			t.Fatalf("unerwartete Zeile %q", line)
		}
	}
	return engine.RunMessage{}, false
}

func (r *reader) all(t *testing.T) []engine.RunMessage {
	t.Helper()
	var out []engine.RunMessage
	for {
		m, ok := r.next(t, nil)
		if !ok {
			return out
		}
		out = append(out, m)
	}
}

func (r *reader) until(t *testing.T, pred func(engine.RunMessage) bool) engine.RunMessage {
	t.Helper()
	for {
		m, ok := r.next(t, nil)
		if !ok {
			t.Fatal("Strom endete vorzeitig")
		}
		if pred(m) {
			return m
		}
	}
}

func post(t *testing.T, u string) int {
	t.Helper()
	resp, err := http.Post(u, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

func TestStreamRun(t *testing.T) {
	ts, srv, _ := setup(t, sse.Options{})
	r := open(t, context.Background(), streamURL(ts.URL, chain, url.Values{
		"inputs": {`{"a":{"value":21}}`}, "runId": {"r-1"},
	}))
	if ct := r.resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("Content-Type %q", ct)
	}
	if cc := r.resp.Header.Get("Cache-Control"); cc != "no-cache" {
		t.Fatalf("Cache-Control %q", cc)
	}
	msgs := r.all(t)
	if len(msgs) < 3 || msgs[0].Type != engine.TypeRunStart || msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatalf("Nachrichten %+v", msgs)
	}
	var out any
	for _, m := range msgs {
		if m.RunID != "r-1" {
			t.Fatalf("runId %q", m.RunID)
		}
		if m.Type == engine.TypeNodeOutput && m.ID == "b" {
			out = m.Value
		}
	}
	if out != 42.0 {
		t.Fatalf("Ausgabe b = %v", out)
	}
	waitFor(t, func() bool { return srv.Registry().Len() == 0 })
}

// path (FL-91) kommt unverändert im Strom an.
func TestStreamPath(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	checkPath(t, open(t, context.Background(), streamURL(ts.URL, nested, url.Values{
		"inputs": {`{"a":{"value":21}}`},
	})).all(t))
}

func TestStreamGeneratesRunID(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	msgs := open(t, context.Background(), streamURL(ts.URL, chain, nil)).all(t)
	if len(msgs) == 0 || !strings.HasPrefix(msgs[0].RunID, "run-") {
		t.Fatalf("%+v", msgs)
	}
}

func TestInvalidRequests(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	cases := map[string]string{
		"ohne flow":     ts.URL + "/runs/stream",
		"flow kaputt":   streamURL(ts.URL, `{"nodes":`, nil),
		"inputs kaputt": streamURL(ts.URL, chain, url.Values{"inputs": {"[1"}}),
		"step kaputt":   streamURL(ts.URL, chain, url.Values{"step": {"ja"}}),
		"runId kaputt":  streamURL(ts.URL, chain, url.Values{"runId": {"a b"}}),
	}
	for name, u := range cases {
		resp, err := http.Get(u)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Errorf("%s: Status %d (%s)", name, resp.StatusCode, body)
		}
	}
	resp, _ := http.Post(ts.URL+"/runs/stream", "", nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("POST /stream: %d", resp.StatusCode)
	}
}

func TestCustomSource(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{Source: func(r *http.Request) (sse.Request, error) {
		return sse.Request{}, &sse.HTTPError{Status: http.StatusNotFound, Err: errors.New("no such flow")}
	}})
	resp, err := http.Get(ts.URL + "/runs/stream?id=x")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("Status %d", resp.StatusCode)
	}
}

func TestDuplicateRunID(t *testing.T) {
	ts, srv, _ := setup(t, sse.Options{})
	r := open(t, context.Background(), streamURL(ts.URL, blocking, url.Values{"runId": {"dup"}}))
	r.until(t, func(m engine.RunMessage) bool { return m.Status == engine.StatusRunning })
	resp, err := http.Get(streamURL(ts.URL, chain, url.Values{"runId": {"dup"}}))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("Status %d", resp.StatusCode)
	}
	if code := post(t, ts.URL+"/runs/dup/stop"); code != http.StatusNoContent {
		t.Fatalf("stop: %d", code)
	}
	last := r.all(t)
	if m := last[len(last)-1]; m.Type != engine.TypeRunError || m.Message != "stopped" {
		t.Fatalf("Ende %+v", m)
	}
	waitFor(t, func() bool { return srv.Registry().Len() == 0 })
}

func TestControlStepBeforeStream(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	// Der Runner ruft `control('step')` direkt nach dem Start auf, oft bevor der Strom steht.
	stepped := make(chan int, 1)
	go func() { stepped <- post(t, ts.URL+"/runs/s-1/step") }()
	time.Sleep(50 * time.Millisecond)
	r := open(t, context.Background(), streamURL(ts.URL, chain, url.Values{
		"inputs": {`{"a":{"value":1}}`}, "runId": {"s-1"}, "step": {"1"},
	}))
	if code := <-stepped; code != http.StatusNoContent {
		t.Fatalf("step: %d", code)
	}
	r.until(t, func(m engine.RunMessage) bool { return m.ID == "a" && m.Status == engine.StatusDone })
	// b wartet auf den nächsten Schritt
	if code := post(t, ts.URL+"/runs/s-1/resume"); code != http.StatusNoContent {
		t.Fatalf("resume: %d", code)
	}
	msgs := r.all(t)
	if m := msgs[len(msgs)-1]; m.Type != engine.TypeRunEnd {
		t.Fatalf("Ende %+v", m)
	}
}

func TestControlErrors(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{ControlWait: 20 * time.Millisecond})
	if code := post(t, ts.URL+"/runs/nope/stop"); code != http.StatusNotFound {
		t.Errorf("unbekannter Lauf: %d", code)
	}
	if code := post(t, ts.URL+"/runs/nope/jump"); code != http.StatusBadRequest {
		t.Errorf("unbekannter Befehl: %d", code)
	}
	resp, _ := http.Get(ts.URL + "/runs/nope/stop")
	resp.Body.Close()
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("GET auf Steuerung: %d", resp.StatusCode)
	}
}

func TestClientAbortStopsRun(t *testing.T) {
	var run atomic.Pointer[engine.Run]
	ts, srv, c := setup(t, sse.Options{OnStart: func(_ *http.Request, r *engine.Run) { run.Store(r) }})
	ctx, cancel := context.WithCancel(context.Background())
	r := open(t, ctx, streamURL(ts.URL, blocking, nil))
	r.until(t, func(m engine.RunMessage) bool { return m.Status == engine.StatusRunning })
	cancel()
	waitFor(t, func() bool { return c.aborted.Load() == 1 && srv.Registry().Len() == 0 })
	last, err := run.Load().Wait()
	if err == nil || last.Message != "stopped" {
		t.Fatalf("Ende %+v, %v", last, err)
	}
}

func TestHeartbeat(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{Heartbeat: 10 * time.Millisecond})
	r := open(t, context.Background(), streamURL(ts.URL, blocking, url.Values{"runId": {"hb"}}))
	var comments []string
	for len(comments) < 2 {
		if _, ok := r.next(t, &comments); !ok {
			t.Fatal("Strom endete")
		}
	}
	if comments[0] != ": ping" {
		t.Fatalf("%q", comments)
	}
	post(t, ts.URL+"/runs/hb/stop")
	r.all(t)
}

func TestHeartbeatOffAndNoWait(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{Heartbeat: -1, ControlWait: -1})
	start := time.Now()
	if code := post(t, ts.URL+"/runs/x/stop"); code != http.StatusNotFound {
		t.Fatalf("%d", code)
	}
	if time.Since(start) > time.Second {
		t.Fatal("ControlWait < 0 soll nicht warten")
	}
	msgs := open(t, context.Background(), streamURL(ts.URL, chain, nil)).all(t)
	if msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatal(msgs)
	}
}

func TestValidRunID(t *testing.T) {
	for id, want := range map[string]bool{"a": true, "run-1.2:x_y": true, "": false, "a/b": false, strings.Repeat("x", 129): false} {
		if sse.ValidRunID(id) != want {
			t.Errorf("%q", id)
		}
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("Bedingung nicht erreicht")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// create legt einen Lauf per `POST /runs/` an und liefert Status und Body.
func create(t *testing.T, base, body string) (int, string) {
	t.Helper()
	resp, err := http.Post(base+"/runs/", "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

func get(t *testing.T, u string) int {
	t.Helper()
	resp, err := http.Get(u)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

func TestPostStart(t *testing.T) {
	var started atomic.Int32
	ts, srv, _ := setup(t, sse.Options{OnStart: func(*http.Request, *engine.Run) { started.Add(1) }})
	code, body := create(t, ts.URL, `{"runId":"p-1","flow":`+chain+`,"inputs":{"a":{"value":4}},"step":false}`)
	if code != http.StatusCreated || strings.TrimSpace(body) != `{"runId":"p-1"}` {
		t.Fatalf("POST: %d %s", code, body)
	}
	if srv.Pending() != 1 || started.Load() != 0 {
		t.Fatalf("angelegt, aber nicht gestartet: pending %d, started %d", srv.Pending(), started.Load())
	}
	msgs := open(t, context.Background(), ts.URL+"/runs/stream?runId=p-1").all(t)
	if srv.Pending() != 0 {
		t.Fatal("nicht abgeholt")
	}
	var out any
	for _, m := range msgs {
		if m.RunID != "p-1" {
			t.Fatalf("runId %q", m.RunID)
		}
		if m.Type == engine.TypeNodeOutput && m.ID == "b" {
			out = m.Value
		}
	}
	if out != 8.0 || msgs[len(msgs)-1].Type != engine.TypeRunEnd {
		t.Fatalf("%+v", msgs)
	}
	// Einmal abgeholt ist abgeholt: ein zweiter Strom kennt den Lauf nicht mehr.
	if code := get(t, ts.URL+"/runs/stream?runId=p-1"); code != http.StatusNotFound {
		t.Fatalf("zweiter Strom: %d", code)
	}
}

func TestPostStartGeneratesRunID(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	code, body := create(t, ts.URL, `{"flow":`+chain+`}`)
	var res struct{ RunID string }
	if err := json.Unmarshal([]byte(body), &res); err != nil || code != http.StatusCreated || !strings.HasPrefix(res.RunID, "run-") {
		t.Fatalf("%d %s", code, body)
	}
	msgs := open(t, context.Background(), ts.URL+"/runs/stream?runId="+res.RunID).all(t)
	if msgs[0].RunID != res.RunID {
		t.Fatalf("%+v", msgs[0])
	}
}

func TestPostStartStepBeforeStream(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	// Reihenfolge des Runners mit startUrl: POST läuft, `control('step')` kommt sofort, der Strom erst danach.
	stepped := make(chan int, 1)
	go func() { stepped <- post(t, ts.URL+"/runs/ps-1/step") }()
	if code, body := create(t, ts.URL, `{"runId":"ps-1","flow":`+chain+`,"step":true}`); code != http.StatusCreated {
		t.Fatalf("POST: %d %s", code, body)
	}
	time.Sleep(30 * time.Millisecond)
	r := open(t, context.Background(), ts.URL+"/runs/stream?runId=ps-1")
	if code := <-stepped; code != http.StatusNoContent {
		t.Fatalf("step: %d", code)
	}
	r.until(t, func(m engine.RunMessage) bool { return m.ID == "a" && m.Status == engine.StatusDone })
	if code := post(t, ts.URL+"/runs/ps-1/resume"); code != http.StatusNoContent {
		t.Fatalf("resume: %d", code)
	}
	msgs := r.all(t)
	if m := msgs[len(msgs)-1]; m.Type != engine.TypeRunEnd {
		t.Fatalf("Ende %+v", m)
	}
}

func TestPostStartExpires(t *testing.T) {
	var started atomic.Int32
	ts, srv, _ := setup(t, sse.Options{
		ClaimTimeout: 30 * time.Millisecond,
		ControlWait:  -1,
		OnStart:      func(*http.Request, *engine.Run) { started.Add(1) },
	})
	if code, _ := create(t, ts.URL, `{"runId":"exp","flow":`+chain+`}`); code != http.StatusCreated {
		t.Fatal(code)
	}
	// Angelegt, aber noch kein Strom: Steuerung kennt den Lauf nicht (er läuft ja nicht).
	if code := post(t, ts.URL+"/runs/exp/stop"); code != http.StatusNotFound {
		t.Fatalf("stop vor dem Strom: %d", code)
	}
	waitFor(t, func() bool { return srv.Pending() == 0 })
	if code := get(t, ts.URL+"/runs/stream?runId=exp"); code != http.StatusNotFound {
		t.Fatalf("Strom nach Verfall: %d", code)
	}
	if started.Load() != 0 {
		t.Fatal("verfallener Lauf wurde gestartet")
	}
	// Die ID ist danach wieder frei.
	if code, _ := create(t, ts.URL, `{"runId":"exp","flow":`+chain+`}`); code != http.StatusCreated {
		t.Fatalf("erneut anlegen: %d", code)
	}
}

func TestStreamWithoutPost(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{})
	if code := get(t, ts.URL+"/runs/stream?runId=never"); code != http.StatusNotFound {
		t.Fatalf("%d", code)
	}
}

func TestPostStartCollision(t *testing.T) {
	ts, srv, _ := setup(t, sse.Options{})
	if code, _ := create(t, ts.URL, `{"runId":"c-1","flow":`+blocking+`}`); code != http.StatusCreated {
		t.Fatal(code)
	}
	if code, _ := create(t, ts.URL, `{"runId":"c-1","flow":`+chain+`}`); code != http.StatusConflict {
		t.Fatalf("doppelt angelegt: %d", code)
	}
	r := open(t, context.Background(), ts.URL+"/runs/stream?runId=c-1")
	r.until(t, func(m engine.RunMessage) bool { return m.Status == engine.StatusRunning })
	if code, _ := create(t, ts.URL, `{"runId":"c-1","flow":`+chain+`}`); code != http.StatusConflict {
		t.Fatalf("ID in Lauf: %d", code)
	}
	if code := post(t, ts.URL+"/runs/c-1/stop"); code != http.StatusNoContent {
		t.Fatalf("stop: %d", code)
	}
	r.all(t)
	waitFor(t, func() bool { return srv.Registry().Len() == 0 })
	if code, _ := create(t, ts.URL, `{"runId":"c-1","flow":`+chain+`}`); code != http.StatusCreated {
		t.Fatalf("nach dem Ende: %d", code)
	}
}

func TestPostStartInvalid(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{MaxBody: 4096})
	cases := map[string]struct {
		body string
		want int
	}{
		"kein JSON":    {`{"flow":`, http.StatusBadRequest},
		"ohne flow":    {`{"runId":"x"}`, http.StatusBadRequest},
		"flow null":    {`{"flow":null}`, http.StatusBadRequest},
		"flow kaputt":  {`{"flow":{"nodes":1}}`, http.StatusBadRequest},
		"runId kaputt": {`{"runId":"a b","flow":` + chain + `}`, http.StatusBadRequest},
		"zu groß":      {`{"flow":` + chain + `,"inputs":{"a":{"value":"` + strings.Repeat("x", 5000) + `"}}}`, http.StatusRequestEntityTooLarge},
	}
	for name, c := range cases {
		if code, body := create(t, ts.URL, c.body); code != c.want {
			t.Errorf("%s: %d (%s)", name, code, body)
		}
	}
}

func TestPostStartPrepareAndOff(t *testing.T) {
	ts, _, _ := setup(t, sse.Options{Prepare: func(_ *http.Request, req *sse.Request) error {
		if req.RunID == "deny" {
			return &sse.HTTPError{Status: http.StatusForbidden, Err: errors.New("forbidden")}
		}
		req.Inputs = map[string]engine.Values{"a": {"value": 21.0}}
		return nil
	}})
	if code, _ := create(t, ts.URL, `{"runId":"deny","flow":`+chain+`}`); code != http.StatusForbidden {
		t.Fatalf("Prepare: %d", code)
	}
	if code, _ := create(t, ts.URL, `{"runId":"prep","flow":`+chain+`}`); code != http.StatusCreated {
		t.Fatal(code)
	}
	msgs := open(t, context.Background(), ts.URL+"/runs/stream?runId=prep").all(t)
	found := false
	for _, m := range msgs {
		if m.Type == engine.TypeNodeOutput && m.ID == "b" && m.Value == 42.0 {
			found = true
		}
	}
	if !found {
		t.Fatalf("Prepare-Eingaben nicht genutzt: %+v", msgs)
	}

	ts2, _, _ := setup(t, sse.Options{ClaimTimeout: -1})
	if code, _ := create(t, ts2.URL, `{"flow":`+chain+`}`); code != http.StatusNotFound {
		t.Fatalf("abgeschaltet: %d", code)
	}
}

// quadBundle ist nested mit eigenem Unter-Flow `twice` im Feld `flows` (x → double → double → y), so wie ihn das
// Plugin `runner` mit der Option `resolve` schickt.
var quadBundle = strings.TrimSuffix(strings.TrimSpace(nested), "}") + `,"flows":{"twice":` +
	strings.Replace(strings.Replace(twice,
		`{"id":"e2","source":"b"`, `{"id":"e3","source":"b","sourceHandle":"out","target":"c","targetHandle":"in"},
  {"id":"e2","source":"c"`, 1),
		`{"id":"y",`, `{"id":"c","type":"default","position":{"x":0,"y":0},"data":{"op":"double"}},
  {"id":"y",`, 1) + `}}`

// rootB liefert die Ausgabe von b auf der Wurzel.
func rootB(msgs []engine.RunMessage) any {
	for _, m := range msgs {
		if m.Type == engine.TypeNodeOutput && m.ID == "b" && len(m.Path) == 0 {
			return m.Value
		}
	}
	return nil
}

// Request.Resolver (aus Source bzw. Prepare) gilt je Lauf und hat Vorrang vor dem Resolver der Engine.
func TestRequestResolver(t *testing.T) {
	take := func(req *sse.Request) error {
		r, err := engine.TakeBundle(&req.Flow)
		req.Resolver = r
		return err
	}
	ts, _, _ := setup(t, sse.Options{
		Source: func(r *http.Request) (sse.Request, error) {
			req, err := sse.QuerySource(r)
			if err == nil {
				err = take(&req)
			}
			return req, err
		},
		Prepare: func(_ *http.Request, req *sse.Request) error { return take(req) },
	})
	in := url.Values{"inputs": {`{"a":{"value":21}}`}}
	if v := rootB(open(t, context.Background(), streamURL(ts.URL, quadBundle, in)).all(t)); v != 168.0 {
		t.Fatalf("GET mit Bündel: b = %v", v)
	}
	// ohne Bündel: Resolver der Engine
	if v := rootB(open(t, context.Background(), streamURL(ts.URL, nested, in)).all(t)); v != 84.0 {
		t.Fatalf("GET ohne Bündel: b = %v", v)
	}
	if code, body := create(t, ts.URL, `{"runId":"rb","flow":`+quadBundle+`,"inputs":{"a":{"value":21}}}`); code != http.StatusCreated {
		t.Fatalf("POST: %d %s", code, body)
	}
	if v := rootB(open(t, context.Background(), ts.URL+"/runs/stream?runId=rb").all(t)); v != 168.0 {
		t.Fatalf("POST mit Bündel: b = %v", v)
	}
}
