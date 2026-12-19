// Package catalog sind die Bausteine des Servers (FL-102): die Node-Typen der Engine (Name = `data.op`) und dazu die
// Vorlagen der Blueprint-Palette mit Pins, Feldern und Ausgangswerten. Die App holt beides per CatalogService, damit
// Palette und Engine nicht auseinanderlaufen; `catalog_test.go` prüft, dass jede Vorlage einen Node-Typ hat.
package catalog

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"time"

	"github.com/mind-vm/flowit/go/engine"
)

//go:embed catalog.json
var catalogJSON []byte

//go:embed seed/*.json
var seedFS embed.FS

// PinType ist ein Pin-Typ der Palette (JS: `definePinType`).
type PinType struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	Shape   string   `json:"shape,omitempty"`
	Accepts []string `json:"accepts,omitempty"`
}

// Template ist eine Vorlage der Palette (JS: `PaletteTemplate`).
type Template struct {
	ID       string         `json:"id"`
	Category string         `json:"category"`
	Title    string         `json:"title"`
	Keywords []string       `json:"keywords"`
	Data     map[string]any `json:"data"`
}

// Catalog ist der Inhalt von catalog.json.
type Catalog struct {
	PinTypes  []PinType  `json:"pinTypes"`
	Templates []Template `json:"templates"`
}

// Load liest den eingebetteten Katalog (jedes Mal eine eigene Kopie).
func Load() (Catalog, error) {
	var c Catalog
	if err := json.Unmarshal(catalogJSON, &c); err != nil {
		return c, fmt.Errorf("catalog: %w", err)
	}
	return c, nil
}

// Seed ist ein Beispiel-Flow, den der Server in einen leeren Speicher legt.
type Seed struct {
	Name     string          `json:"name"`
	Mode     string          `json:"mode"`
	Document json.RawMessage `json:"document"`
}

// Seeds liefert die eingebetteten Beispiel-Flows in Dateireihenfolge.
func Seeds() ([]Seed, error) {
	entries, err := seedFS.ReadDir("seed")
	if err != nil {
		return nil, err
	}
	out := make([]Seed, 0, len(entries))
	for _, e := range entries {
		b, err := seedFS.ReadFile("seed/" + e.Name())
		if err != nil {
			return nil, err
		}
		var s Seed
		if err := json.Unmarshal(b, &s); err != nil {
			return nil, fmt.Errorf("seed %s: %w", e.Name(), err)
		}
		out = append(out, s)
	}
	return out, nil
}

// NodeTypes sind die Node-Typen der Engine; slow ist die Dauer eines der vier Teilschritte von `slow`.
// `loop.for-each` ist in der Engine eingebaut.
func NodeTypes(slow time.Duration) engine.NodeTypes {
	return engine.NodeTypes{
		"start": func(engine.Ctx, engine.Values) (engine.Values, error) { return engine.Values{}, nil },
		"const": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": Number(in["value"])}, nil
		},
		"text": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": toString(in["value"])}, nil
		},
		"list": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["value"]}, nil
		},
		"add": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": Number(in["x"]) + Number(in["y"])}, nil
		},
		"mul": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": Number(in["x"]) * Number(in["y"])}, nil
		},
		"slow": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
			for k := 1; k <= 4; k++ {
				t := time.NewTimer(slow)
				select {
				case <-t.C:
				case <-ctx.Context().Done():
					t.Stop()
					return nil, errors.New("abgebrochen")
				}
				ctx.Progress(float64(k) / 4)
			}
			return engine.Values{"out": Number(in["value"]) * 2}, nil
		},
		"check": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			v, limit := Number(in["value"]), Number(in["limit"])
			if v > limit {
				return nil, fmt.Errorf("%s ist größer als %s", toString(v), toString(limit))
			}
			return engine.Values{"out": v}, nil
		},
		"show": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["value"]}, nil
		},
	}
}

// Number ist JS `Number(x)` für JSON-Werte (nicht Zahlhaftes: 0).
func Number(x any) float64 {
	switch v := x.(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case bool:
		if v {
			return 1
		}
		return 0
	case string:
		f, err := strconv.ParseFloat(v, 64)
		if err != nil {
			return 0
		}
		return f
	}
	return 0
}

func toString(x any) string {
	switch v := x.(type) {
	case nil:
		return ""
	case string:
		return v
	case float64:
		if v == math.Trunc(v) && math.Abs(v) < 1e21 {
			return strconv.FormatFloat(v, 'f', -1, 64)
		}
		return strconv.FormatFloat(v, 'g', -1, 64)
	}
	b, _ := json.Marshal(x)
	return string(b)
}
