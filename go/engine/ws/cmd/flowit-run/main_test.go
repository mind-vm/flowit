package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// demoFlow ist der Flow aus examples/runner/index.html (nur die für die Engine nötigen Felder).
const demoFlow = `{"version":1,"nodes":[
 {"id":"start","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"start","pins":[{"id":"then","kind":"source","dataType":"exec"}]}},
 {"id":"a","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"const","pins":[{"id":"value","kind":"target","dataType":"number"},{"id":"out","kind":"source","dataType":"number"}],"values":{"value":6}}},
 {"id":"b","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"const","pins":[{"id":"value","kind":"target","dataType":"number"},{"id":"out","kind":"source","dataType":"number"}],"values":{"value":7}}},
 {"id":"mul","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"mul","pins":[{"id":"x","kind":"target","dataType":"number"},{"id":"y","kind":"target","dataType":"number"},{"id":"out","kind":"source","dataType":"number"}]}},
 {"id":"slow","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"slow","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"value","kind":"target","dataType":"number"},{"id":"then","kind":"source","dataType":"exec"},{"id":"out","kind":"source","dataType":"number"}]}},
 {"id":"check","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"check","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"value","kind":"target","dataType":"number"},{"id":"limit","kind":"target","dataType":"number"},{"id":"then","kind":"source","dataType":"exec"},{"id":"out","kind":"source","dataType":"number"}],"values":{"limit":100}}},
 {"id":"show","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"show","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"value","kind":"target","dataType":"number"},{"id":"out","kind":"source","dataType":"number"}]}}
],"edges":[
 {"id":"x1","source":"start","sourceHandle":"then","target":"slow","targetHandle":"exec"},
 {"id":"x2","source":"slow","sourceHandle":"then","target":"check","targetHandle":"exec"},
 {"id":"x3","source":"check","sourceHandle":"then","target":"show","targetHandle":"exec"},
 {"id":"d1","source":"a","sourceHandle":"out","target":"mul","targetHandle":"x"},
 {"id":"d2","source":"b","sourceHandle":"out","target":"mul","targetHandle":"y"},
 {"id":"d3","source":"mul","sourceHandle":"out","target":"slow","targetHandle":"value"},
 {"id":"d4","source":"slow","sourceHandle":"out","target":"check","targetHandle":"value"},
 {"id":"d5","source":"check","sourceHandle":"out","target":"show","targetHandle":"value"}
]}`

func runDemo(t *testing.T, inputs map[string]engine.Values) ([]engine.RunMessage, error) {
	t.Helper()
	f, err := flowjson.Parse([]byte(demoFlow))
	if err != nil {
		t.Fatal(err)
	}
	return engine.New(demoTypes(time.Millisecond)).Run(context.Background(), f, engine.RunOptions{Inputs: inputs})
}

func output(msgs []engine.RunMessage, id string) any {
	for _, m := range msgs {
		if m.Type == engine.TypeNodeOutput && m.ID == id && m.Handle == "out" {
			return m.Value
		}
	}
	return nil
}

func TestDemoFlow(t *testing.T) {
	msgs, err := runDemo(t, nil)
	if err != nil {
		t.Fatal(err)
	}
	if v := output(msgs, "show"); v != 84.0 {
		t.Fatalf("show = %v", v)
	}
	if v := output(msgs, "mul"); v != 42.0 {
		t.Fatalf("mul = %v", v)
	}
	var progress int
	for _, m := range msgs {
		if m.ID == "slow" && m.Progress != nil {
			progress++
		}
	}
	if progress != 4 {
		t.Fatalf("Fortschritt %d", progress)
	}
}

func TestDemoFlowError(t *testing.T) {
	msgs, err := runDemo(t, map[string]engine.Values{"check": {"limit": 50.0}})
	var re *engine.RunError
	if !errors.As(err, &re) || re.Message != "failed: check" {
		t.Fatalf("%v", err)
	}
	var msg, show string
	for _, m := range msgs {
		if m.Type == engine.TypeNodeStatus && m.ID == "check" && m.Status == engine.StatusError {
			msg = m.Message
		}
		if m.Type == engine.TypeNodeStatus && m.ID == "show" {
			show = m.Status
		}
	}
	if msg != "84 ist größer als 50" || show != engine.StatusSkipped {
		t.Fatalf("%q %q", msg, show)
	}
}

func TestNumber(t *testing.T) {
	cases := map[any]string{3.5: "3.5", "7": "7", true: "1", nil: "0", "x": "NaN", "": "0", 2: "2"}
	for in, want := range cases {
		if got := jsString(number(in)); got != want {
			t.Errorf("%v: %s", in, got)
		}
	}
	if jsString(number([]any{})) != "NaN" {
		t.Error("Array")
	}
}

func TestParseConfig(t *testing.T) {
	t.Setenv("FLOWIT_RUN_SLOW", "5ms")
	c, err := parseConfig([]string{"-addr", "127.0.0.1:0", "-allow-origin", " http://a:1/ ,http://b:2"})
	if err != nil {
		t.Fatal(err)
	}
	if c.addr != "127.0.0.1:0" || c.slow != 5*time.Millisecond || strings.Join(c.origins, "|") != "http://a:1|http://b:2" {
		t.Fatalf("%+v", c)
	}
	t.Setenv("FLOWIT_RUN_SLOW", "lang")
	if _, err := parseConfig(nil); err == nil {
		t.Fatal("ungültige Dauer")
	}
}

func TestServer(t *testing.T) {
	ts := httptest.NewServer(handler(config{origins: []string{"http://vite:5353"}, slow: time.Millisecond}))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	var health map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&health)
	resp.Body.Close()
	if health["service"] != "flowit-run" {
		t.Fatalf("%v", health)
	}

	// SSE mit CORS
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/runs/stream?"+url.Values{"flow": {demoFlow}}.Encode(), nil)
	req.Header.Set("Origin", "http://vite:5353")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body := new(strings.Builder)
	_, _ = io.Copy(body, resp.Body)
	resp.Body.Close()
	if resp.Header.Get("Access-Control-Allow-Origin") != "http://vite:5353" || !strings.Contains(body.String(), `"type":"run.end"`) {
		t.Fatalf("%v\n%s", resp.Header, body)
	}

	// SSE-Start per POST (Option `startUrl` des Runners), dann der Strom mit runId
	b0, _ := json.Marshal(map[string]any{"runId": "post-1", "flow": json.RawMessage(demoFlow), "inputs": map[string]any{}, "step": false})
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/runs/", strings.NewReader(string(b0)))
	req.Header.Set("Origin", "http://vite:5353")
	req.Header.Set("Content-Type", "application/json")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated || resp.Header.Get("Access-Control-Allow-Origin") != "http://vite:5353" {
		t.Fatalf("POST /runs/: %d %v", resp.StatusCode, resp.Header)
	}
	resp, err = http.Get(ts.URL + "/runs/stream?runId=post-1")
	if err != nil {
		t.Fatal(err)
	}
	body.Reset()
	_, _ = io.Copy(body, resp.Body)
	resp.Body.Close()
	if !strings.Contains(body.String(), `{"type":"run.end","runId":"post-1"}`) {
		t.Fatalf("Strom nach POST: %s", body)
	}

	// Preflight und fremde Origin
	req, _ = http.NewRequest(http.MethodOptions, ts.URL+"/runs/", nil)
	req.Header.Set("Origin", "http://vite:5353")
	resp, _ = http.DefaultClient.Do(req)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent || resp.Header.Get("Access-Control-Allow-Headers") != "Content-Type" {
		t.Fatalf("Preflight POST /runs/ %d %v", resp.StatusCode, resp.Header)
	}
	req, _ = http.NewRequest(http.MethodOptions, ts.URL+"/runs/x/stop", nil)
	req.Header.Set("Origin", "http://vite:5353")
	resp, _ = http.DefaultClient.Do(req)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent || resp.Header.Get("Access-Control-Allow-Methods") == "" {
		t.Fatalf("Preflight %d %v", resp.StatusCode, resp.Header)
	}
	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/healthz", nil)
	req.Header.Set("Origin", "http://evil:1")
	resp, _ = http.DefaultClient.Do(req)
	resp.Body.Close()
	if resp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("fremde Origin bekommt CORS")
	}

	// WebSocket von der freigegebenen Origin
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	c, _, err := websocket.Dial(context.Background(), wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"http://vite:5353"}}})
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	b, _ := json.Marshal(map[string]any{"type": "run", "flow": json.RawMessage(demoFlow), "inputs": map[string]any{}, "step": false})
	_ = c.Write(context.Background(), websocket.MessageText, b)
	var last engine.RunMessage
	for {
		_, data, err := c.Read(context.Background())
		if err != nil {
			break
		}
		_ = json.Unmarshal(data, &last)
	}
	if last.Type != engine.TypeRunEnd {
		t.Fatalf("%+v", last)
	}
	if _, resp, err := websocket.Dial(context.Background(), wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"http://evil:1"}}}); err == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatal("fremde Origin per WebSocket")
	}
}

func TestServerAllowAll(t *testing.T) {
	ts := httptest.NewServer(handler(config{origins: []string{"*"}, slow: time.Millisecond}))
	defer ts.Close()
	c, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(ts.URL, "http")+"/ws",
		&websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"http://irgendwo:1"}}})
	if err != nil {
		t.Fatal(err)
	}
	c.CloseNow()
}
