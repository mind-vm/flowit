// Package flowjson enthält die FlowJSON-Typen (Format-Version 1, `schema/flowit.schema.json`), soweit die Engine sie
// braucht: Nodes mit `id`, `type`, `position`, `data`, Edges mit Endpunkten und Handles.
//
// Nodes und Edges sind Slices, damit die Dokumentreihenfolge erhalten bleibt (die Semantik hängt an ihr). Felder, die
// diese Typen nicht kennen (z. B. `width`, `label`, `viewport`), bleiben beim Lesen in `Extra` erhalten und werden beim
// Schreiben wieder ausgegeben; sie stören das Lesen nie.
package flowjson

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
)

// Flow ist ein FlowJSON-Dokument.
type Flow struct {
	Version int    `json:"version"`
	Nodes   []Node `json:"nodes"`
	Edges   []Edge `json:"edges"`
	// Extra hält unbekannte Felder (z. B. `viewport`) als rohes JSON.
	Extra map[string]json.RawMessage `json:"-"`
}

// Position ist ein Punkt in Flow-Koordinaten.
type Position struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// Node ist ein Node des Dokuments.
type Node struct {
	ID       string   `json:"id"`
	Type     string   `json:"type"`
	Position Position `json:"position"`
	// Data ist die Nutzlast des Nodes, wenn sie ein JSON-Objekt ist (Zahlen als float64 wie bei encoding/json).
	// Ist `data` kein Objekt, bleibt Data nil und der Rohwert steht in Extra["data"].
	Data map[string]any `json:"data"`
	// Extra hält unbekannte Felder als rohes JSON.
	Extra map[string]json.RawMessage `json:"-"`
}

// Edge verbindet einen Ausgang (Handle) eines Nodes mit einem Eingang eines anderen.
type Edge struct {
	ID           string `json:"id"`
	Source       string `json:"source"`
	SourceHandle string `json:"sourceHandle"`
	Target       string `json:"target"`
	TargetHandle string `json:"targetHandle"`
	// Extra hält unbekannte Felder (z. B. `type`, `label`) als rohes JSON.
	Extra map[string]json.RawMessage `json:"-"`
}

// Parse liest ein FlowJSON-Dokument.
func Parse(b []byte) (Flow, error) {
	var f Flow
	err := json.Unmarshal(b, &f)
	return f, err
}

// UnmarshalJSON liest bekannte Felder und behält die übrigen in Extra.
func (f *Flow) UnmarshalJSON(b []byte) error {
	var v Flow
	extra, err := split(b, map[string]any{"version": &v.Version, "nodes": &v.Nodes, "edges": &v.Edges})
	if err != nil {
		return fmt.Errorf("flowjson: flow: %w", err)
	}
	v.Extra = extra
	*f = v
	return nil
}

// MarshalJSON schreibt bekannte Felder in fester Reihenfolge, danach Extra nach Schlüssel sortiert.
func (f Flow) MarshalJSON() ([]byte, error) {
	nodes, edges := f.Nodes, f.Edges
	if nodes == nil {
		nodes = []Node{}
	}
	if edges == nil {
		edges = []Edge{}
	}
	return join([]field{{"version", f.Version}, {"nodes", nodes}, {"edges", edges}}, f.Extra)
}

// UnmarshalJSON liest bekannte Felder und behält die übrigen in Extra.
func (n *Node) UnmarshalJSON(b []byte) error {
	var v Node
	var data json.RawMessage
	extra, err := split(b, map[string]any{"id": &v.ID, "type": &v.Type, "position": &v.Position, "data": &data})
	if err != nil {
		return fmt.Errorf("flowjson: node: %w", err)
	}
	if t := bytes.TrimSpace(data); len(t) > 0 && t[0] == '{' {
		if err := json.Unmarshal(t, &v.Data); err != nil {
			return fmt.Errorf("flowjson: node %q: data: %w", v.ID, err)
		}
	} else if len(t) > 0 {
		if extra == nil {
			extra = map[string]json.RawMessage{}
		}
		extra["data"] = data
	}
	v.Extra = extra
	*n = v
	return nil
}

// MarshalJSON schreibt bekannte Felder in fester Reihenfolge, danach Extra nach Schlüssel sortiert.
func (n Node) MarshalJSON() ([]byte, error) {
	fields := []field{{"id", n.ID}, {"type", n.Type}, {"position", n.Position}}
	extra := n.Extra
	if _, raw := extra["data"]; !raw || n.Data != nil {
		data := n.Data
		if data == nil {
			data = map[string]any{}
		}
		fields = append(fields, field{"data", data})
		if raw {
			extra = without(extra, "data")
		}
	}
	return join(fields, extra)
}

// UnmarshalJSON liest bekannte Felder und behält die übrigen in Extra.
func (e *Edge) UnmarshalJSON(b []byte) error {
	var v Edge
	extra, err := split(b, map[string]any{
		"id": &v.ID, "source": &v.Source, "sourceHandle": &v.SourceHandle,
		"target": &v.Target, "targetHandle": &v.TargetHandle,
	})
	if err != nil {
		return fmt.Errorf("flowjson: edge: %w", err)
	}
	v.Extra = extra
	*e = v
	return nil
}

// MarshalJSON schreibt bekannte Felder in fester Reihenfolge, danach Extra nach Schlüssel sortiert.
func (e Edge) MarshalJSON() ([]byte, error) {
	return join([]field{
		{"id", e.ID}, {"source", e.Source}, {"sourceHandle", e.SourceHandle},
		{"target", e.Target}, {"targetHandle", e.TargetHandle},
	}, e.Extra)
}

// split liest ein JSON-Objekt; bekannte Schlüssel landen in den Zielen, die übrigen im Ergebnis (nil, wenn keine).
func split(b []byte, known map[string]any) (map[string]json.RawMessage, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil, err
	}
	var extra map[string]json.RawMessage
	for k, v := range raw {
		if dst, ok := known[k]; ok {
			if err := json.Unmarshal(v, dst); err != nil {
				return nil, fmt.Errorf("%s: %w", k, err)
			}
			continue
		}
		if extra == nil {
			extra = map[string]json.RawMessage{}
		}
		extra[k] = v
	}
	return extra, nil
}

type field struct {
	key   string
	value any
}

// join schreibt ein JSON-Objekt aus festen Feldern und Extra (sortiert; feste Felder haben Vorrang).
func join(fields []field, extra map[string]json.RawMessage) ([]byte, error) {
	var buf bytes.Buffer
	buf.WriteByte('{')
	seen := map[string]bool{}
	write := func(k string, v any) error {
		if buf.Len() > 1 {
			buf.WriteByte(',')
		}
		kb, _ := json.Marshal(k)
		buf.Write(kb)
		buf.WriteByte(':')
		vb, err := json.Marshal(v)
		if err != nil {
			return fmt.Errorf("flowjson: %s: %w", k, err)
		}
		buf.Write(vb)
		return nil
	}
	for _, f := range fields {
		seen[f.key] = true
		if err := write(f.key, f.value); err != nil {
			return nil, err
		}
	}
	keys := make([]string, 0, len(extra))
	for k := range extra {
		if !seen[k] {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	for _, k := range keys {
		if err := write(k, extra[k]); err != nil {
			return nil, err
		}
	}
	buf.WriteByte('}')
	return buf.Bytes(), nil
}

func without(m map[string]json.RawMessage, key string) map[string]json.RawMessage {
	r := make(map[string]json.RawMessage, len(m))
	for k, v := range m {
		if k != key {
			r[k] = v
		}
	}
	return r
}
