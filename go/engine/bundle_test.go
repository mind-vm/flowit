package engine_test

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// withBundle hängt flows als Feld `flows` an rootFlow, so wie es das Plugin `runner` an Server-Transporte schickt.
func withBundle(flows string) string {
	return strings.TrimSuffix(strings.TrimSpace(rootFlow), "}") + `,"flows":` + flows + `}`
}

func TestTakeBundle(t *testing.T) {
	f := parseFlow(t, withBundle(`{"double":`+doubleFlow+`}`))
	r, err := engine.TakeBundle(&f)
	if err != nil || r == nil {
		t.Fatalf("%v %v", r, err)
	}
	if _, ok := f.Extra[engine.BundleField]; ok {
		t.Fatal("flows nicht entfernt")
	}
	// Je Lauf, ohne WithResolver; der Resolver der Engine verliert (Vorrang von RunOptions.Resolver).
	e := engine.New(subTypes(), engine.WithResolver(resolverOf(t, map[string]string{})))
	msgs, err := e.Run(context.Background(), f, engine.RunOptions{Resolver: r})
	if err != nil || output(msgs, "z", "out") != 10.0 {
		t.Fatalf("%v z.out %v", err, output(msgs, "z", "out"))
	}
	// Eigene Kopie je Aufruf
	a, _ := r(context.Background(), "double")
	a.Nodes[1].Data["values"] = nil
	b, _ := r(context.Background(), "double")
	if b.Nodes[1].Data["values"] == nil {
		t.Fatal("keine Kopie")
	}
	if _, err := r(context.Background(), "other"); err == nil || err.Error() != `unknown flow "other"` {
		t.Fatalf("%v", err)
	}
	msgs, _ = engine.New(subTypes()).Run(context.Background(), parseFlow(t, rootFlow), engine.RunOptions{Resolver: func(ctx context.Context, id string) (flowjson.Flow, error) {
		return r(ctx, "other")
	}})
	if m := statusMsg(msgs, "s", engine.StatusError); m == nil || m.Message != `resolve: unknown flow "other"` {
		t.Fatalf("%+v", m)
	}
}

func TestTakeBundleAbsentOrInvalid(t *testing.T) {
	f := parseFlow(t, rootFlow)
	if r, err := engine.TakeBundle(&f); r != nil || err != nil {
		t.Fatalf("ohne flows: %v %v", r, err)
	}
	for _, flows := range []string{`[1]`, `{"double":{"nodes":7}}`} {
		f := parseFlow(t, withBundle(flows))
		if _, err := engine.TakeBundle(&f); err == nil {
			t.Fatalf("%s: kein Fehler", flows)
		}
		if _, ok := f.Extra[engine.BundleField]; !ok {
			t.Fatalf("%s: f verändert", flows)
		}
	}
}

// Parallele Läufe mit gleicher Flow-ID und verschiedenen Bündeln sehen je ihr eigenes Dokument.
func TestTakeBundleParallelRuns(t *testing.T) {
	e := engine.New(subTypes())
	var wg sync.WaitGroup
	for k := 2; k <= 9; k++ {
		doc := strings.Replace(doubleFlow, `"k":2`, `"k":`+string(rune('0'+k)), 1)
		f := parseFlow(t, withBundle(`{"double":`+doc+`}`))
		wg.Add(1)
		go func(k int, f flowjson.Flow) {
			defer wg.Done()
			r, err := engine.TakeBundle(&f)
			if err != nil {
				t.Error(err)
				return
			}
			msgs, err := e.Run(context.Background(), f, engine.RunOptions{Resolver: r})
			if want := float64(5 * k); err != nil || output(msgs, "z", "out") != want {
				t.Errorf("k=%d: %v z.out %v", k, err, output(msgs, "z", "out"))
			}
		}(k, f)
	}
	wg.Wait()
}
