package flowjson

import (
	"encoding/json"
	"testing"
)

const doc = `{
  "version": 1,
  "nodes": [
    { "id": "b", "type": "default", "position": { "x": 1, "y": 2 }, "data": { "op": "add", "values": { "a": 1 } }, "width": 120 },
    { "id": "a", "type": "custom", "position": { "x": 0, "y": 0 }, "data": "text" }
  ],
  "edges": [
    { "id": "e1", "source": "a", "sourceHandle": "out", "target": "b", "targetHandle": "in", "label": "x", "animated": true }
  ],
  "viewport": { "x": 0, "y": 0, "zoom": 1 }
}`

func TestParseKeepsOrderAndUnknownFields(t *testing.T) {
	f, err := Parse([]byte(doc))
	if err != nil {
		t.Fatal(err)
	}
	if f.Version != 1 || len(f.Nodes) != 2 || len(f.Edges) != 1 {
		t.Fatalf("unerwartet: %+v", f)
	}
	if f.Nodes[0].ID != "b" || f.Nodes[1].ID != "a" {
		t.Fatalf("Dokumentreihenfolge verloren: %s, %s", f.Nodes[0].ID, f.Nodes[1].ID)
	}
	if f.Nodes[0].Data["op"] != "add" || string(f.Nodes[0].Extra["width"]) != "120" {
		t.Fatalf("Node b: %+v", f.Nodes[0])
	}
	if f.Nodes[1].Data != nil || string(f.Nodes[1].Extra["data"]) != `"text"` {
		t.Fatalf("data ohne Objekt: %+v", f.Nodes[1])
	}
	e := f.Edges[0]
	if e.Source != "a" || e.SourceHandle != "out" || e.Target != "b" || e.TargetHandle != "in" {
		t.Fatalf("Edge: %+v", e)
	}
	if _, ok := f.Extra["viewport"]; !ok {
		t.Fatal("viewport fehlt in Extra")
	}
}

func TestRoundTrip(t *testing.T) {
	f, err := Parse([]byte(doc))
	if err != nil {
		t.Fatal(err)
	}
	out, err := json.Marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	var want, got any
	if err := json.Unmarshal([]byte(doc), &want); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(out, &got); err != nil {
		t.Fatal(err)
	}
	wb, _ := json.Marshal(want)
	gb, _ := json.Marshal(got)
	if string(wb) != string(gb) {
		t.Fatalf("Rundreise verändert das Dokument:\n%s\n%s", wb, gb)
	}
}

func TestEmptyFlowMarshalsArrays(t *testing.T) {
	out, err := json.Marshal(Flow{Version: 1})
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != `{"version":1,"nodes":[],"edges":[]}` {
		t.Fatalf("leerer Flow: %s", out)
	}
}

func TestParseErrors(t *testing.T) {
	for _, s := range []string{`[]`, `{"nodes": {}}`, `{"nodes": [{"id": 1}]}`, `{"edges": [{"source": true}]}`} {
		if _, err := Parse([]byte(s)); err == nil {
			t.Errorf("kein Fehler für %s", s)
		}
	}
}
