package catalog

import (
	"context"
	"testing"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// builtin sind die in der Engine eingebauten Node-Typen, die der Katalog anbietet.
var builtin = map[string]bool{engine.LoopForEach: true}

func TestTemplatesHaveNodeTypes(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	types := NodeTypes(time.Millisecond)
	pins := map[string]bool{}
	for _, p := range c.PinTypes {
		pins[p.ID] = true
	}
	for _, tpl := range c.Templates {
		op, _ := tpl.Data["op"].(string)
		if _, ok := types[op]; !ok && !builtin[op] {
			t.Errorf("Vorlage %s: kein Node-Typ %q", tpl.ID, op)
		}
		list, _ := tpl.Data["pins"].([]any)
		for _, p := range list {
			dt, _ := p.(map[string]any)["dataType"].(string)
			if !pins[dt] {
				t.Errorf("Vorlage %s: unbekannter Pin-Typ %q", tpl.ID, dt)
			}
		}
	}
}

func TestSeedsRun(t *testing.T) {
	seeds, err := Seeds()
	if err != nil {
		t.Fatal(err)
	}
	if len(seeds) == 0 {
		t.Fatal("keine Beispiel-Flows")
	}
	e := engine.New(NodeTypes(time.Millisecond))
	for _, s := range seeds {
		f, err := flowjson.Parse(s.Document)
		if err != nil {
			t.Fatalf("%s: %v", s.Name, err)
		}
		if s.Mode != "blueprint" {
			continue
		}
		msgs, err := e.Run(context.Background(), f, engine.RunOptions{})
		if err != nil {
			t.Fatalf("%s: %v", s.Name, err)
		}
		var got any
		for _, m := range msgs {
			if m.Type == engine.TypeNodeOutput && m.ID == "show" && m.Handle == "out" {
				got = m.Value
			}
		}
		if got != float64(84) {
			t.Fatalf("%s: show.out = %v, want 84", s.Name, got)
		}
	}
}
