package engine

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// BundleField ist das Feld eines Flows, in dem das Plugin `runner` (Option `resolve`) die erreichbaren Unter-Flows an
// Server-Transporte mitschickt: `{ "flows": { "<flowId>": FlowJSON } }`.
const BundleField = "flows"

// TakeBundle nimmt das Bündel `flows` aus f (f.Extra) und liefert einen Resolver über dessen Dokumente, gedacht für
// RunOptions.Resolver bzw. das Feld Resolver in `sse.Request` und `ws.Request`: Jeder Lauf sieht so nur die Unter-Flows,
// die mit ihm kamen. Jedes Dokument wird hier einmal geprüft; der Resolver liefert je Aufruf eine eigene Kopie, eine
// unbekannte Flow-ID ergibt den Fehler `unknown flow "<flowId>"`.
//
// Fehlt das Feld, sind Resolver und Fehler nil (der Lauf nutzt dann den Resolver der Engine). Ist es kein Objekt aus
// gültigen Flows, kommt ein Fehler, und f bleibt unverändert.
func TakeBundle(f *flowjson.Flow) (Resolver, error) {
	raw, ok := f.Extra[BundleField]
	if !ok {
		return nil, nil
	}
	var docs map[string]json.RawMessage
	if err := json.Unmarshal(raw, &docs); err != nil {
		return nil, fmt.Errorf("invalid flows: %w", err)
	}
	for id, d := range docs {
		if _, err := flowjson.Parse(d); err != nil {
			return nil, fmt.Errorf("invalid flows[%q]: %w", id, err)
		}
	}
	delete(f.Extra, BundleField)
	return func(_ context.Context, flowID string) (flowjson.Flow, error) {
		d, ok := docs[flowID]
		if !ok {
			return flowjson.Flow{}, fmt.Errorf("unknown flow %q", flowID)
		}
		return flowjson.Parse(d)
	}, nil
}
