package main

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"time"

	"github.com/mind-vm/flowit/go/engine"
)

// demoTypes sind die Node-Typen der Runner-Demo (`examples/runner/`), nachgebaut wie dort in JS (Name = data.op).
// slow ist die Dauer eines der vier Teilschritte von `slow`.
func demoTypes(slow time.Duration) engine.NodeTypes {
	return engine.NodeTypes{
		"start": func(engine.Ctx, engine.Values) (engine.Values, error) { return engine.Values{}, nil },
		"const": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": number(in["value"])}, nil
		},
		"mul": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": number(in["x"]) * number(in["y"])}, nil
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
			return engine.Values{"out": number(in["value"]) * 2}, nil
		},
		"check": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			v, limit := number(in["value"]), number(in["limit"])
			if v > limit {
				return nil, fmt.Errorf("%s ist größer als %s", jsString(v), jsString(limit))
			}
			return engine.Values{"out": v}, nil
		},
		"show": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["value"]}, nil
		},
	}
}

// number ist JS `Number(x)` für JSON-Werte.
func number(x any) float64 {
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
	case nil:
		return 0
	case string:
		if v == "" {
			return 0
		}
		f, err := strconv.ParseFloat(v, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	default:
		return math.NaN()
	}
}

// jsString ist JS `String(n)` für die Zahlen der Demo.
func jsString(f float64) string {
	if math.IsNaN(f) {
		return "NaN"
	}
	return strconv.FormatFloat(f, 'f', -1, 64)
}
