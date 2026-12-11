package engine

import (
	"sort"

	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Pins sind die Exec-Pins eines Nodes in Pin-Reihenfolge.
type Pins struct {
	In  []string
	Out []string
}

// ExecPins liefert die Exec-Pins eines Nodes (`tests/engine-cases/README.md`, Abschnitt Exec-Pins; JS: `execPins`).
// Blueprint: `data.pins[]` mit `dataType: "exec"`, Richtung aus `kind` (`source` = Ausgang, sonst Eingang).
// Port-Nodes des Plugins `subflows` haben Pins ohne `kind`: `subflow-input` hat nur Ausgänge, `subflow-output` nur
// Eingänge; ohne `data.pins` ist es ein Pin `out` bzw. `in` mit `data.dataType`.
func ExecPins(n flowjson.Node) Pins {
	var r Pins
	var port *[]string
	switch n.Type {
	case "subflow-input":
		port = &r.Out
	case "subflow-output":
		port = &r.In
	}
	if pins, ok := n.Data["pins"].([]any); ok {
		for _, p := range pins {
			m, ok := p.(map[string]any)
			if !ok || m["dataType"] != "exec" {
				continue
			}
			id, ok := m["id"].(string)
			if !ok {
				continue
			}
			switch {
			case port != nil:
				*port = append(*port, id)
			case m["kind"] == "source":
				r.Out = append(r.Out, id)
			default:
				r.In = append(r.In, id)
			}
		}
	} else if port != nil && n.Data["dataType"] == "exec" {
		if port == &r.Out {
			r.Out = append(r.Out, "out")
		} else {
			r.In = append(r.In, "in")
		}
	}
	return r
}

// CycleNodes liefert die Nodes, die in einem Zyklus liegen (Tarjan; Selbstschleifen zählen), nach ID sortiert
// (Code-Einheiten bzw. Bytes; für die IDs der Fälle gleich). Edges mit unbekannten Endpunkten zählen nicht.
func CycleNodes(nodes []flowjson.Node, edges []flowjson.Edge) []string {
	known := make(map[string]bool, len(nodes))
	for _, n := range nodes {
		known[n.ID] = true
	}
	adj := map[string][]string{}
	for _, e := range edges {
		if known[e.Source] && known[e.Target] {
			adj[e.Source] = append(adj[e.Source], e.Target)
		}
	}
	idx := map[string]int{}
	low := map[string]int{}
	on := map[string]bool{}
	var stack, out []string
	i := 0
	var visit func(v string)
	visit = func(v string) {
		idx[v], low[v] = i, i
		i++
		stack = append(stack, v)
		on[v] = true
		self := false
		for _, w := range adj[v] {
			if w == v {
				self = true
			}
			if _, seen := idx[w]; !seen {
				visit(w)
				low[v] = min(low[v], low[w])
			} else if on[w] {
				low[v] = min(low[v], idx[w])
			}
		}
		if low[v] == idx[v] {
			var scc []string
			for {
				w := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				on[w] = false
				scc = append(scc, w)
				if w == v {
					break
				}
			}
			if len(scc) > 1 || self {
				out = append(out, scc...)
			}
		}
	}
	for _, n := range nodes {
		if _, seen := idx[n.ID]; !seen {
			visit(n.ID)
		}
	}
	sort.Strings(out)
	return out
}
