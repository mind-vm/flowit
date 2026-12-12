package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// bundles ist der Resolver des Beispielservers (P53): Unter-Flows kommen mit dem Lauf, im Feld `flows` des Flows
// (`{ "flows": { "<flowId>": FlowJSON } }`, so schickt sie das Plugin `runner` mit der Option `resolve`). Ein Lauf
// sieht nur seine eigenen Unter-Flows: take schreibt `data.flowId` jedes Subflow-Nodes auf `<runId>/<flowId>` um,
// der Resolver findet damit Lauf und Dokument. Nachrichten tragen keine Flow-IDs, der Client merkt davon nichts.
// Nach dem Ende des Laufs (bzw. wenn ein per POST angelegter Lauf nie abgeholt wird) fällt das Bündel weg.
type bundles struct {
	mu   sync.Mutex
	runs map[string]map[string]flowjson.Flow
	live map[string]bool // gestartete Läufe
}

func newBundles() *bundles {
	return &bundles{runs: map[string]map[string]flowjson.Flow{}, live: map[string]bool{}}
}

// take nimmt `flows` aus f, schreibt die Verweise um und merkt die Dokumente unter der Lauf-ID; fehlt die, vergibt
// take eine (der Client übernimmt sie aus der ersten Nachricht).
func (b *bundles) take(f *flowjson.Flow, runID *string) error {
	raw, ok := f.Extra["flows"]
	if !ok {
		return nil
	}
	delete(f.Extra, "flows")
	var docs map[string]json.RawMessage
	if err := json.Unmarshal(raw, &docs); err != nil {
		return fmt.Errorf("invalid flows: %w", err)
	}
	if *runID == "" {
		*runID = newID()
	}
	flows := make(map[string]flowjson.Flow, len(docs))
	for id, d := range docs {
		sub, err := flowjson.Parse(d)
		if err != nil {
			return fmt.Errorf("invalid flows[%q]: %w", id, err)
		}
		flows[id] = sub
	}
	prefix := *runID + "/"
	relink(f.Nodes, prefix)
	for _, sub := range flows {
		relink(sub.Nodes, prefix)
	}
	b.mu.Lock()
	b.runs[*runID] = flows
	b.mu.Unlock()
	return nil
}

// relink schreibt `data.flowId` der Subflow-Nodes (Name wie in der Engine: `data.op`, sonst `type`) auf prefix+flowId.
func relink(nodes []flowjson.Node, prefix string) {
	for i := range nodes {
		n := &nodes[i]
		name := n.Type
		if op, ok := n.Data["op"].(string); ok {
			name = op
		}
		if id, ok := n.Data["flowId"].(string); ok && name == engine.Subflow && id != "" {
			n.Data["flowId"] = prefix + id
		}
	}
}

// resolve ist der engine.Resolver: `<runId>/<flowId>` aus dem Bündel des Laufs.
func (b *bundles) resolve(_ context.Context, key string) (flowjson.Flow, error) {
	run, id, _ := strings.Cut(key, "/")
	b.mu.Lock()
	f, ok := b.runs[run][id]
	b.mu.Unlock()
	if !ok {
		return flowjson.Flow{}, fmt.Errorf("unknown flow %q", id)
	}
	return f, nil
}

// started räumt das Bündel nach dem Ende des Laufs weg (OnStart der Transporte).
func (b *bundles) started(run *engine.Run) {
	b.mu.Lock()
	b.live[run.ID()] = true
	b.mu.Unlock()
	go func() {
		<-run.Done()
		b.drop(run.ID())
	}()
}

// expire räumt das Bündel eines per POST angelegten Laufs weg, falls ihn nach d noch kein Strom gestartet hat.
func (b *bundles) expire(runID string, d time.Duration) {
	time.AfterFunc(d, func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if !b.live[runID] {
			delete(b.runs, runID)
		}
	})
}

func (b *bundles) drop(runID string) {
	b.mu.Lock()
	delete(b.runs, runID)
	delete(b.live, runID)
	b.mu.Unlock()
}

func (b *bundles) len() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.runs)
}

func newID() string {
	var p [16]byte
	_, _ = rand.Read(p[:])
	return "run-" + hex.EncodeToString(p[:])
}
