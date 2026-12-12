package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// pipelineFlow ist der Flow aus examples/pipeline/index.html mit dem Unter-Flow `prepare` im Feld `flows`, so wie ihn
// das Plugin `runner` mit der Option `resolve` an einen Server schickt. Innen gibt es eine Edge-ID der Wurzel (`x1`).
const pipelineFlow = `{"version":1,"nodes":[
 {"id":"start","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"start","pins":[{"id":"then","kind":"source","dataType":"exec"}]}},
 {"id":"source","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"source","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"then","kind":"source","dataType":"exec"},{"id":"rows","kind":"source","dataType":"array"}]}},
 {"id":"filter","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"filter","values":{"min":50},"pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"rows","kind":"target","dataType":"array"},{"id":"min","kind":"target","dataType":"number"},{"id":"then","kind":"source","dataType":"exec"},{"id":"rows","kind":"source","dataType":"array"}]}},
 {"id":"prep","type":"subflow","position":{"x":0,"y":0},"data":{"flowId":"prepare","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"rows","kind":"target","dataType":"array"},{"id":"then","kind":"source","dataType":"exec"},{"id":"out","kind":"source","dataType":"array"}]}},
 {"id":"aggr","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"aggregate","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"rows","kind":"target","dataType":"array"},{"id":"then","kind":"source","dataType":"exec"},{"id":"sums","kind":"source","dataType":"object"},{"id":"total","kind":"source","dataType":"number"}]}},
 {"id":"out","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"output","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"sums","kind":"target","dataType":"object"},{"id":"total","kind":"target","dataType":"number"}]}}
],"edges":[
 {"id":"x1","source":"start","sourceHandle":"then","target":"source","targetHandle":"exec"},
 {"id":"x2","source":"source","sourceHandle":"then","target":"filter","targetHandle":"exec"},
 {"id":"x3","source":"filter","sourceHandle":"then","target":"prep","targetHandle":"exec"},
 {"id":"x4","source":"prep","sourceHandle":"then","target":"aggr","targetHandle":"exec"},
 {"id":"x5","source":"aggr","sourceHandle":"then","target":"out","targetHandle":"exec"},
 {"id":"d1","source":"source","sourceHandle":"rows","target":"filter","targetHandle":"rows"},
 {"id":"d2","source":"filter","sourceHandle":"rows","target":"prep","targetHandle":"rows"},
 {"id":"d3","source":"prep","sourceHandle":"out","target":"aggr","targetHandle":"rows"},
 {"id":"d4","source":"aggr","sourceHandle":"sums","target":"out","targetHandle":"sums"},
 {"id":"d5","source":"aggr","sourceHandle":"total","target":"out","targetHandle":"total"}
],"flows":{"prepare":{"version":1,"nodes":[
 {"id":"in","type":"subflow-input","position":{"x":0,"y":0},"data":{"pins":[{"id":"exec","dataType":"exec"},{"id":"rows","dataType":"array"}]}},
 {"id":"norm","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"normalize","pins":[{"id":"rows","kind":"target","dataType":"array"},{"id":"out","kind":"source","dataType":"array"}]}},
 {"id":"enrich","type":"blueprint","position":{"x":0,"y":0},"data":{"op":"enrich","pins":[{"id":"exec","kind":"target","dataType":"exec"},{"id":"rows","kind":"target","dataType":"array"},{"id":"then","kind":"source","dataType":"exec"},{"id":"out","kind":"source","dataType":"array"}]}},
 {"id":"out","type":"subflow-output","position":{"x":0,"y":0},"data":{"pins":[{"id":"then","dataType":"exec"},{"id":"out","dataType":"array"}]}}
],"edges":[
 {"id":"x1","source":"in","sourceHandle":"exec","target":"enrich","targetHandle":"exec"},
 {"id":"s2","source":"in","sourceHandle":"rows","target":"norm","targetHandle":"rows"},
 {"id":"s3","source":"norm","sourceHandle":"out","target":"enrich","targetHandle":"rows"},
 {"id":"s4","source":"enrich","sourceHandle":"then","target":"out","targetHandle":"then"},
 {"id":"s5","source":"enrich","sourceHandle":"out","target":"out","targetHandle":"out"}
]}}}`

func at(m engine.RunMessage) string { return strings.Join(m.Path, "/") }

// checkPipeline prüft das Ergebnis: Summe 566,49 auf der Wurzel, Unter-Flow mit path ["prep"].
func checkPipeline(t *testing.T, msgs []engine.RunMessage) {
	t.Helper()
	var total any
	inner := map[string]bool{}
	for _, m := range msgs {
		if m.Type == engine.TypeNodeOutput && m.ID == "out" && m.Handle == "total" && at(m) == "" {
			total = m.Value
		}
		if at(m) == "prep" && m.Type == engine.TypeNodeStatus && m.Status == engine.StatusDone {
			inner[m.ID] = true
		}
	}
	if total != 566.49 {
		t.Fatalf("total = %v", total)
	}
	for _, id := range []string{"in", "norm", "enrich", "out"} {
		if !inner[id] {
			t.Fatalf("innen %s nicht done: %v", id, inner)
		}
	}
	if last := msgs[len(msgs)-1]; last.Type != engine.TypeRunEnd {
		t.Fatalf("%+v", last)
	}
}

func TestBundleEngine(t *testing.T) {
	f, err := flowjson.Parse([]byte(pipelineFlow))
	if err != nil {
		t.Fatal(err)
	}
	r, err := engine.TakeBundle(&f)
	if err != nil || r == nil || f.Extra["flows"] != nil || f.Nodes[3].Data["flowId"] != "prepare" {
		t.Fatalf("%v %v", err, f.Nodes[3].Data)
	}
	e := engine.New(demoTypes(time.Millisecond), engine.WithResolver(noFlows))
	run := e.Start(context.Background(), f, engine.RunOptions{Resolver: r})
	if _, err := run.Wait(); err != nil {
		t.Fatal(err)
	}
	checkPipeline(t, run.History())
	// Ohne Bündel: Resolver der Engine (noFlows), der Subflow-Node endet mit error
	plain, _ := flowjson.Parse([]byte(strings.Replace(pipelineFlow, `,"flows":{"prepare"`, `,"other":{"prepare"`, 1)))
	if r, err := engine.TakeBundle(&plain); r != nil || err != nil {
		t.Fatalf("%v %v", r, err)
	}
	msgs, _ := e.Run(context.Background(), plain, engine.RunOptions{})
	if !slices.ContainsFunc(msgs, func(m engine.RunMessage) bool {
		return m.ID == "prep" && m.Status == engine.StatusError && m.Message == `resolve: unknown flow "prepare"`
	}) {
		t.Fatalf("%+v", msgs)
	}
}

func readSSE(t *testing.T, resp *http.Response) []engine.RunMessage {
	t.Helper()
	defer resp.Body.Close()
	var msgs []engine.RunMessage
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		if line, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
			var m engine.RunMessage
			if err := json.Unmarshal([]byte(line), &m); err != nil {
				t.Fatal(err)
			}
			msgs = append(msgs, m)
		}
	}
	return msgs
}

func TestServerPipeline(t *testing.T) {
	ts := httptest.NewServer(handler(config{slow: time.Millisecond}))
	defer ts.Close()

	// SSE aus der Query
	resp, err := http.Get(ts.URL + "/runs/stream?" + url.Values{"flow": {pipelineFlow}, "runId": {"q-1"}}.Encode())
	if err != nil {
		t.Fatal(err)
	}
	checkPipeline(t, readSSE(t, resp))

	// SSE per POST angelegt
	body, _ := json.Marshal(map[string]any{"runId": "p-1", "flow": json.RawMessage(pipelineFlow), "inputs": map[string]any{"aggr": map[string]any{"fail": true}}})
	resp, err = http.Post(ts.URL+"/runs/", "application/json", strings.NewReader(string(body)))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("POST %d", resp.StatusCode)
	}
	resp, err = http.Get(ts.URL + "/runs/stream?runId=p-1")
	if err != nil {
		t.Fatal(err)
	}
	msgs := readSSE(t, resp)
	if last := msgs[len(msgs)-1]; last.Type != engine.TypeRunError || last.Message != "failed: aggr" {
		t.Fatalf("%+v", last)
	}

	// WebSocket ohne runId: der Server vergibt eine
	c, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(ts.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	b, _ := json.Marshal(map[string]any{"type": "run", "flow": json.RawMessage(pipelineFlow)})
	_ = c.Write(context.Background(), websocket.MessageText, b)
	msgs = nil
	for {
		_, data, err := c.Read(context.Background())
		if err != nil {
			break
		}
		var m engine.RunMessage
		_ = json.Unmarshal(data, &m)
		msgs = append(msgs, m)
	}
	checkPipeline(t, msgs)
	if !slices.ContainsFunc(msgs, func(m engine.RunMessage) bool { return m.ID == "x1" && at(m) == "prep" }) {
		t.Fatal("innere Edge x1 ohne path")
	}

	// Unbekannter Unter-Flow: Subflow-Node error mit der ursprünglichen Flow-ID
	missing := strings.Replace(pipelineFlow, `"flows":{"prepare"`, `"flows":{"other"`, 1)
	resp, err = http.Get(ts.URL + "/runs/stream?" + url.Values{"flow": {missing}}.Encode())
	if err != nil {
		t.Fatal(err)
	}
	msgs = readSSE(t, resp)
	if !slices.ContainsFunc(msgs, func(m engine.RunMessage) bool {
		return m.ID == "prep" && m.Status == engine.StatusError && m.Message == `resolve: unknown flow "prepare"`
	}) {
		t.Fatalf("%+v", msgs)
	}

	// Kaputtes Bündel: 400 (GET und POST)
	bad := `{"version":1,"nodes":[],"edges":[],"flows":[1]}`
	resp, err = http.Get(ts.URL + "/runs/stream?" + url.Values{"flow": {bad}}.Encode())
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("GET %d", resp.StatusCode)
	}
	resp, err = http.Post(ts.URL+"/runs/", "application/json", strings.NewReader(`{"flow":`+bad+`}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("POST %d", resp.StatusCode)
	}
}
