package engine_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// Konformitätsfälle `tests/engine-cases/*.json` gegen die Go-Engine (FL-83). Die Dateien werden direkt gelesen (kein
// Kopieren); Format, Optionen und Vergleichsregeln stehen in `tests/engine-cases/README.md`, JS-Vorbild ist
// `src/engine/cases.ts`.

const casesDir = "../../tests/engine-cases"

type caseOptions struct {
	Step          bool   `json:"step"`
	Steps         *int   `json:"steps"`
	StopAt        string `json:"stopAt"`
	MaxIterations int    `json:"maxIterations"`
	MaxDepth      int    `json:"maxDepth"`
}

type engineCase struct {
	Name        string                   `json:"name"`
	Description string                   `json:"description"`
	Flow        flowjson.Flow            `json:"flow"`
	Flows       map[string]flowjson.Flow `json:"flows"`
	Inputs      map[string]engine.Values `json:"inputs"`
	Options     *caseOptions             `json:"options"`
	Expect      []json.RawMessage        `json:"expect"`
}

// msg ist eine Nachricht in JSON-Form (Vergleich feldweise über kanonisches JSON).
type msg map[string]any

func (m msg) str(k string) string { s, _ := m[k].(string); return s }

// level ist die Ebene einer Nachricht (FL-91): `path` mit "/" verbunden, Wurzel leer.
func (m msg) level() string {
	l, _ := m["path"].([]any)
	s := make([]string, len(l))
	for i, v := range l {
		s[i], _ = v.(string)
	}
	return strings.Join(s, "/")
}

// normalize: `path: []` ist die Wurzel wie ein fehlendes `path`.
func normalize(l []msg) []msg {
	out := make([]msg, len(l))
	for i, m := range l {
		if p, ok := m["path"].([]any); ok && len(p) == 0 {
			c := msg{}
			for k, v := range m {
				if k != "path" {
					c[k] = v
				}
			}
			m = c
		}
		out[i] = m
	}
	return out
}

func loadCases(t *testing.T) (files []string, cases []engineCase) {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(casesDir, "*.json"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("keine Fälle unter %s: %v", casesDir, err)
	}
	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		var c engineCase
		if err := json.Unmarshal(b, &c); err != nil {
			t.Fatalf("%s: %v", p, err)
		}
		files = append(files, filepath.Base(p))
		cases = append(cases, c)
	}
	return files, cases
}

func TestConformanceCases(t *testing.T) {
	files, cases := loadCases(t)
	if len(files) < 8 {
		t.Fatalf("nur %d Fälle", len(files))
	}
	names := map[string]bool{}
	re := regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*\.json$`)
	for i, f := range files {
		if !re.MatchString(f) {
			t.Errorf("Dateiname %s entspricht nicht dem README", f)
		}
		if names[cases[i].Name] {
			t.Errorf("Name doppelt: %s", cases[i].Name)
		}
		names[cases[i].Name] = true
	}
	for i, f := range files {
		c := cases[i]
		t.Run(strings.TrimSuffix(f, ".json"), func(t *testing.T) {
			if c.Inputs == nil {
				t.Fatal("inputs fehlt")
			}
			exp := expectOf(t, c)
			actual, steps := runCase(t, c)
			for _, m := range actual {
				if err := m.Valid(); err != nil {
					t.Errorf("ungültige Nachricht %+v: %v", m, err)
				}
			}
			for _, e := range checkCase(c, exp, toMsgs(t, actual), steps) {
				t.Error(e)
			}
		})
	}
}

// expectOf liest `expect`, prüft jede Nachricht gegen Valid und den Platzhalter `$run`.
func expectOf(t *testing.T, c engineCase) []msg {
	t.Helper()
	var out []msg
	for _, raw := range c.Expect {
		var m engine.RunMessage
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatalf("expect: %v", err)
		}
		if err := m.Valid(); err != nil {
			t.Errorf("expect %s: %v", raw, err)
		}
		if m.RunID != "$run" {
			t.Errorf("expect %s: runId ist nicht $run", raw)
		}
		var g msg
		if err := json.Unmarshal(raw, &g); err != nil {
			t.Fatal(err)
		}
		out = append(out, g)
	}
	return out
}

// runCase führt einen Fall aus: `stopAt` ruft Stop asynchron nach `running` des Nodes, `step` ruft Step, sobald der
// Lauf `paused` ist, bis er endet.
func runCase(t *testing.T, c engineCase) ([]engine.RunMessage, int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	o := caseOptions{}
	if c.Options != nil {
		o = *c.Options
	}
	var run *engine.Run
	started := make(chan struct{})
	opts := engine.RunOptions{Inputs: c.Inputs, Step: o.Step, MaxIterations: o.MaxIterations, MaxDepth: o.MaxDepth}
	if o.StopAt != "" {
		opts.OnMessage = func(m engine.RunMessage) {
			if m.Type == engine.TypeNodeStatus && m.ID == o.StopAt && m.Status == engine.StatusRunning {
				go func() { <-started; run.Stop() }()
			}
		}
	}
	var eo []engine.Option
	if c.Flows != nil {
		eo = append(eo, engine.WithResolver(func(_ context.Context, id string) (flowjson.Flow, error) {
			f, ok := c.Flows[id]
			if !ok {
				return flowjson.Flow{}, fmt.Errorf("unknown flow %q", id)
			}
			// eigene Kopie je Aufruf (wie structuredClone in JS)
			b, err := json.Marshal(f)
			if err != nil {
				return flowjson.Flow{}, err
			}
			var cp flowjson.Flow
			err = json.Unmarshal(b, &cp)
			return cp, err
		}))
	}
	run = engine.New(caseOps, eo...).Start(ctx, c.Flow, opts)
	close(started)
	steps := 0
	if o.Step {
		for run.State() != engine.StateDone {
			if run.State() == engine.StatePaused {
				run.Step()
				steps++
				continue
			}
			time.Sleep(200 * time.Microsecond)
		}
	}
	if _, err := run.Wait(); err != nil {
		if _, ok := err.(*engine.RunError); !ok {
			t.Fatalf("Wait: %v", err)
		}
	}
	allVars.Delete(run.ID())
	return run.History(), steps
}

func toMsgs(t *testing.T, l []engine.RunMessage) []msg {
	t.Helper()
	out := make([]msg, 0, len(l))
	for _, m := range l {
		b, err := json.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		var g msg
		if err := json.Unmarshal(b, &g); err != nil {
			t.Fatal(err)
		}
		out = append(out, g)
	}
	return out
}

func canon(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// sameMessage vergleicht feldweise; `message`/`progress` an `node.status` nur, wenn `expect` sie nennt.
func sameMessage(exp, act msg) bool {
	for k, v := range exp {
		if k == "runId" {
			continue
		}
		a, ok := act[k]
		if !ok || canon(a) != canon(v) {
			return false
		}
	}
	for k := range act {
		if _, ok := exp[k]; ok || k == "runId" {
			continue
		}
		if exp.str("type") == engine.TypeNodeStatus && (k == "message" || k == "progress") {
			continue
		}
		return false
	}
	return true
}

// dropIntermediate entfernt Zwischenstände: `node.status`, das den vorigen Status desselben Nodes wiederholt.
func dropIntermediate(list []msg) []msg {
	prev := map[string]string{}
	var out []msg
	for _, m := range list {
		if m.str("type") == engine.TypeNodeStatus {
			p, seen := prev[key(m)]
			prev[key(m)] = m.str("status")
			if seen && p == m.str("status") {
				continue
			}
		}
		out = append(out, m)
	}
	return out
}

// key: Node bzw. Edge einer Nachricht, eindeutig über Ebenen (`n:` bzw. `e:`, Ebene, `#`, ID).
func key(m msg) string {
	switch m.str("type") {
	case engine.TypeNodeStatus, engine.TypeNodeOutput:
		return "n:" + m.level() + "#" + m.str("id")
	case engine.TypeEdgeStatus:
		return "e:" + m.level() + "#" + m.str("id")
	}
	return ""
}

// label: key ohne `#` auf der Wurzel (Meldungen wie in JS).
func label(k string) string {
	if len(k) > 2 && k[2] == '#' {
		return k[:2] + k[3:]
	}
	return k
}

// caseLevel ist eine Ebene eines Falls: Pfad und Flow.
type caseLevel struct {
	key  string
	flow flowjson.Flow
}

// levelsOf: Wurzel und je `path` aus expect der Unter-Flow, den die Subflow-Nodes entlang des Pfades über
// `data.flowId` und `flows` erreichen (Reihenfolge des ersten Vorkommens).
func levelsOf(c engineCase, exp []msg) []caseLevel {
	out := []caseLevel{{key: "", flow: c.Flow}}
	seen := map[string]bool{"": true}
	for _, m := range exp {
		k := m.level()
		if seen[k] {
			continue
		}
		seen[k] = true
		f, ok := c.Flow, true
		path, _ := m["path"].([]any)
		for _, p := range path {
			id, _ := p.(string)
			var fid string
			for _, n := range f.Nodes {
				if n.ID == id {
					fid, _ = n.Data["flowId"].(string)
				}
			}
			if f, ok = c.Flows[fid]; !ok {
				break
			}
		}
		if ok {
			out = append(out, caseLevel{key: k, flow: f})
		}
	}
	return out
}

func short(m msg) string {
	c := msg{}
	for k, v := range m {
		c[k] = v
	}
	c["runId"] = "$run"
	return canon(c)
}

// checkCase prüft eine Nachrichtenfolge gegen einen Fall (Regeln 1–8 des README); leer = konform.
func checkCase(c engineCase, exp, raw []msg, steps int) []string {
	var errs []string
	exp, raw = normalize(exp), normalize(raw)
	if len(raw) == 0 {
		return []string{"keine Nachrichten"}
	}
	runID := raw[0].str("runId")
	starts, ends := 0, 0
	for _, m := range raw {
		if m.str("runId") != runID {
			errs = append(errs, "runId wechselt")
			break
		}
	}
	for _, m := range raw {
		switch m.str("type") {
		case engine.TypeRunStart:
			starts++
		case engine.TypeRunEnd, engine.TypeRunError:
			ends++
		}
	}
	// 1. Rahmen
	if raw[0].str("type") != engine.TypeRunStart {
		errs = append(errs, "erste Nachricht ist nicht run.start")
	}
	last := raw[len(raw)-1].str("type")
	if ends != 1 || (last != engine.TypeRunEnd && last != engine.TypeRunError) {
		errs = append(errs, "nicht genau ein run.end/run.error am Ende")
	}
	if starts != 1 {
		errs = append(errs, "nicht genau ein run.start")
	}
	act := dropIntermediate(raw)
	// 7. Vollständig (Multimenge)
	used := map[int]bool{}
	pos := make([]int, len(exp))
	for i, e := range exp {
		pos[i] = -1
		for j, a := range act {
			if !used[j] && sameMessage(e, a) {
				used[j] = true
				pos[i] = j
				break
			}
		}
		if pos[i] < 0 {
			errs = append(errs, "fehlt: "+short(e))
		}
	}
	for j, a := range act {
		if !used[j] {
			errs = append(errs, "zu viel: "+short(a))
		}
	}
	if len(errs) > 0 {
		return errs
	}
	// 2./3. Je Node und je Edge streng geordnet
	groups := map[string][]msg{}
	var order []string
	for _, m := range act {
		if k := key(m); k != "" {
			if _, ok := groups[k]; !ok {
				order = append(order, k)
			}
			groups[k] = append(groups[k], m)
		}
	}
	for _, k := range order {
		list := groups[k]
		i := 0
		ok := true
		for _, w := range exp {
			if key(w) != k {
				continue
			}
			if i >= len(list) || !sameMessage(w, list[i]) {
				ok = false
				break
			}
			i++
		}
		if !ok {
			var s []string
			for _, m := range list {
				if st := m.str("status"); st != "" {
					s = append(s, st)
				} else {
					s = append(s, m.str("type"))
				}
			}
			errs = append(errs, fmt.Sprintf("Reihenfolge %s: %s", label(k), strings.Join(s, " > ")))
		}
	}
	// 4. Ursache vor Wirkung (entlang jeder Edge, je Ebene)
	at := func(pred func(m msg) bool) (int, int) {
		for i, m := range exp {
			if pred(m) {
				return i, pos[i]
			}
		}
		return -1, -1
	}
	has := func(l []string, s string) bool {
		for _, x := range l {
			if x == s {
				return true
			}
		}
		return false
	}
	levels := levelsOf(c, exp)
	for _, lv := range levels {
		here := func(m msg, id string) bool { return m.str("id") == id && m.level() == lv.key }
		pins := map[string]engine.Pins{}
		for _, n := range lv.flow.Nodes {
			pins[n.ID] = engine.ExecPins(n)
		}
		prefix := ""
		if lv.key != "" {
			prefix = lv.key + "#"
		}
		for _, e := range lv.flow.Edges {
			var ce, ca int
			if has(pins[e.Source].Out, e.SourceHandle) {
				ce, ca = at(func(m msg) bool {
					return m.str("type") == engine.TypeNodeStatus && here(m, e.Source) &&
						(m.str("status") == engine.StatusDone || m.str("status") == engine.StatusWarning)
				})
			} else {
				ce, ca = at(func(m msg) bool {
					return m.str("type") == engine.TypeNodeOutput && here(m, e.Source) && m.str("handle") == e.SourceHandle
				})
			}
			effects := [][2]int{}
			ei, ai := at(func(m msg) bool { return m.str("type") == engine.TypeEdgeStatus && here(m, e.ID) })
			effects = append(effects, [2]int{ei, ai})
			ei, ai = at(func(m msg) bool {
				return m.str("type") == engine.TypeNodeStatus && here(m, e.Target) && m.str("status") == engine.StatusRunning
			})
			effects = append(effects, [2]int{ei, ai})
			for _, f := range effects {
				if ce >= 0 && f[0] > ce && f[1] < ca {
					errs = append(errs, "Ursache vor Wirkung verletzt an Edge "+prefix+e.ID)
				}
			}
		}
	}
	// 5. Streng geordnete running-Folgen: Einzelschritt (alle Ebenen) bzw. Controlflow (je Ebene und Start-Node
	// erreichbare Exec-Nodes)
	runningOrder := func(ids map[string]bool) {
		pick := func(l []msg) string {
			var r []string
			for _, m := range l {
				if m.str("type") == engine.TypeNodeStatus && m.str("status") == engine.StatusRunning && (ids == nil || ids[key(m)]) {
					r = append(r, label(key(m)))
				}
			}
			return strings.Join(r, ",")
		}
		if a, w := pick(act), pick(exp); a != w {
			errs = append(errs, fmt.Sprintf("running-Reihenfolge: %s statt %s", a, w))
		}
	}
	if c.Options != nil && c.Options.Step {
		runningOrder(nil)
	}
	for _, lv := range levels {
		pins := map[string]engine.Pins{}
		for _, n := range lv.flow.Nodes {
			pins[n.ID] = engine.ExecPins(n)
		}
		for _, n := range lv.flow.Nodes {
			p := pins[n.ID]
			if len(p.In) > 0 || len(p.Out) == 0 {
				continue
			}
			chain := map[string]bool{"n:" + lv.key + "#" + n.ID: true}
			todo := []string{n.ID}
			for len(todo) > 0 {
				id := todo[len(todo)-1]
				todo = todo[:len(todo)-1]
				for _, e := range lv.flow.Edges {
					k := "n:" + lv.key + "#" + e.Target
					if e.Source == id && has(pins[id].Out, e.SourceHandle) && !chain[k] {
						chain[k] = true
						todo = append(todo, e.Target)
					}
				}
			}
			runningOrder(chain)
		}
	}
	if c.Options != nil && c.Options.Steps != nil && steps != *c.Options.Steps {
		errs = append(errs, fmt.Sprintf("step()-Aufrufe: %d statt %d", steps, *c.Options.Steps))
	}
	return errs
}

// --- Prüfer selbst (wie „Vergleich (checkCase)“ in src/engine/cases.test.ts) -------------------------------------

func mergeCase(t *testing.T) (engineCase, []msg) {
	t.Helper()
	files, cases := loadCases(t)
	for i, f := range files {
		if f == "merge.json" {
			exp := expectOf(t, cases[i])
			var l []msg
			for _, m := range exp {
				c := msg{}
				for k, v := range m {
					c[k] = v
				}
				c["runId"] = "r1"
				l = append(l, c)
			}
			return cases[i], l
		}
	}
	t.Fatal("merge.json fehlt")
	return engineCase{}, nil
}

func find(l []msg, pred func(m msg) bool) int {
	for i, m := range l {
		if pred(m) {
			return i
		}
	}
	return -1
}

func TestCheckAllowsInterleaving(t *testing.T) {
	c, l := mergeCase(t)
	ix := find(l, func(m msg) bool { return m.str("type") == engine.TypeNodeStatus && m.str("id") == "x" })
	iy := find(l, func(m msg) bool { return m.str("type") == engine.TypeNodeStatus && m.str("id") == "y" })
	l[ix], l[iy] = l[iy], l[ix]
	exp := expectOf(t, c)
	if errs := checkCase(c, exp, l, 0); len(errs) > 0 {
		t.Fatal(errs)
	}
}

func TestCheckDetectsViolations(t *testing.T) {
	c, l := mergeCase(t)
	exp := expectOf(t, c)
	if len(checkCase(c, exp, l[:len(l)-1], 0)) == 0 {
		t.Error("fehlende Nachricht nicht erkannt")
	}
	extra := append(append(append([]msg{}, l[:len(l)-1]...), msg{"type": "run.end", "runId": "r1"}), l[len(l)-1])
	if len(checkCase(c, exp, extra, 0)) == 0 {
		t.Error("überzählige Nachricht nicht erkannt")
	}
	sw := append([]msg{}, l...)
	run := find(sw, func(m msg) bool {
		return m.str("type") == engine.TypeNodeStatus && m.str("id") == "sum" && m.str("status") == engine.StatusRunning
	})
	out := find(sw, func(m msg) bool { return m.str("type") == engine.TypeNodeOutput && m.str("id") == "x" })
	sw[run], sw[out] = sw[out], sw[run]
	if errs := strings.Join(checkCase(c, exp, sw, 0), ";"); !strings.Contains(errs, "Ursache") && !strings.Contains(errs, "Reihenfolge") {
		t.Errorf("Vertauschung nicht erkannt: %q", errs)
	}
}

// Wiederholte Nachrichten werden nach ihrer Zählung zugeordnet: vertauschte Durchläufe verletzen die Folge je Node.
func TestCheckRepeatedMessages(t *testing.T) {
	files, cases := loadCases(t)
	for i, f := range files {
		if f != "loop-for-each.json" {
			continue
		}
		c := cases[i]
		exp := expectOf(t, c)
		var l []msg
		for _, m := range exp {
			d := msg{}
			for k, v := range m {
				d[k] = v
			}
			d["runId"] = "r1"
			l = append(l, d)
		}
		if errs := checkCase(c, exp, l, 0); len(errs) > 0 {
			t.Fatal(errs)
		}
		isOut := func(v float64) func(m msg) bool {
			return func(m msg) bool {
				return m.str("type") == engine.TypeNodeOutput && m.str("id") == "show" && m["value"] == v
			}
		}
		sw := append([]msg{}, l...)
		a, b := find(sw, isOut(10)), find(sw, isOut(20))
		sw[a], sw[b] = sw[b], sw[a]
		if errs := strings.Join(checkCase(c, exp, sw, 0), ";"); !strings.Contains(errs, "Reihenfolge n:show") {
			t.Errorf("vertauschte Durchläufe nicht erkannt: %q", errs)
		}
		j := find(l, isOut(30))
		less := append(append([]msg{}, l[:j]...), l[j+1:]...)
		if errs := strings.Join(checkCase(c, exp, less, 0), ";"); !strings.Contains(errs, "fehlt") {
			t.Errorf("fehlender Durchlauf nicht erkannt: %q", errs)
		}
		return
	}
	t.Fatal("loop-for-each.json fehlt")
}

func TestCheckIgnoresProgress(t *testing.T) {
	c, l := mergeCase(t)
	i := find(l, func(m msg) bool {
		return m.str("type") == engine.TypeNodeStatus && m.str("id") == "sum" && m.str("status") == engine.StatusRunning
	})
	p := msg{"type": "node.status", "runId": "r1", "id": "sum", "status": "running", "progress": 0.5}
	l = append(l[:i+1], append([]msg{p}, l[i+1:]...)...)
	if errs := checkCase(c, expectOf(t, c), l, 0); len(errs) > 0 {
		t.Fatal(errs)
	}
}
