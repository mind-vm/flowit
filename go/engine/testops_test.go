package engine_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"sync"
	"time"

	"github.com/mind-vm/flowit/go/engine"
)

// caseOps bildet die Test-Operationen der Konformitätsfälle nach (`data.op`, Tabelle in
// `tests/engine-cases/README.md`; JS-Vorbild `CASE_OPS` in `src/engine/cases.ts`).
var caseOps = engine.NodeTypes{
	"const": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		return pass(in, "value", "out"), nil
	},
	"add": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		sum := 0.0
		for _, v := range flat(in) {
			sum += number(v)
		}
		return engine.Values{"out": sum}, nil
	},
	"mul": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		prod := 1.0
		for _, v := range flat(in) {
			prod *= number(v)
		}
		return engine.Values{"out": prod}, nil
	},
	"divmod": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		a, b := number(in["a"]), number(in["b"])
		return engine.Values{"q": math.Trunc(a / b), "r": math.Mod(a, b)}, nil
	},
	"fail": func(ctx engine.Ctx, _ engine.Values) (engine.Values, error) {
		msg := "fail"
		if m, ok := ctx.Node().Data["message"]; ok && m != nil {
			msg = jsString(m)
		}
		return nil, errors.New(msg)
	},
	"delay": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
		ms := number(ctx.Node().Data["ms"])
		if math.IsNaN(ms) {
			ms = 0
		}
		t := time.NewTimer(time.Duration(ms * float64(time.Millisecond)))
		defer t.Stop()
		select {
		case <-t.C:
			return pass(in, "in", "out"), nil
		case <-ctx.Context().Done():
			return nil, errors.New("aborted")
		}
	},
	"gate": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		if !truthy(in["open"]) {
			return engine.Values{}, nil
		}
		return pass(in, "in", "out"), nil
	},
	"warn": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
		msg := "warn"
		if m, ok := ctx.Node().Data["message"]; ok && m != nil {
			msg = jsString(m)
		}
		ctx.Warn(msg)
		return pass(in, "value", "out"), nil
	},
	"sink": func(engine.Ctx, engine.Values) (engine.Values, error) { return engine.Values{}, nil },
	"start": func(engine.Ctx, engine.Values) (engine.Values, error) {
		return engine.Values{}, nil
	},
	"print": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		return pass(in, "value", "out"), nil
	},
	"branch": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
		c := truthy(in["cond"])
		return engine.Values{"true": c, "false": !c}, nil
	},
	"sequence": func(engine.Ctx, engine.Values) (engine.Values, error) {
		return engine.Values{}, nil
	},
	"set": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
		v, ok := in["value"]
		vars := runVars(ctx.RunID())
		vars.Lock()
		defer vars.Unlock()
		if ok {
			vars.m[varName(ctx)] = v
		} else {
			delete(vars.m, varName(ctx))
		}
		return pass(in, "value", "out"), nil
	},
	"get": func(ctx engine.Ctx, _ engine.Values) (engine.Values, error) {
		vars := runVars(ctx.RunID())
		vars.Lock()
		defer vars.Unlock()
		if v, ok := vars.m[varName(ctx)]; ok {
			return engine.Values{"out": v}, nil
		}
		return engine.Values{}, nil
	},
}

// Lauf-Variablen der Operationen set/get, je Lauf-ID (JS: `vars` in `src/engine/cases.ts`).
type varStore struct {
	sync.Mutex
	m map[string]any
}

var allVars sync.Map // runID → *varStore

func runVars(runID string) *varStore {
	v, _ := allVars.LoadOrStore(runID, &varStore{m: map[string]any{}})
	return v.(*varStore)
}

func varName(ctx engine.Ctx) string {
	if n, ok := ctx.Node().Data["name"]; ok && n != nil {
		return jsString(n)
	}
	return ""
}

// pass liefert `{ to: in[from] }`; fehlt der Eingang, gibt es keinen Ausgang (JS: `undefined`).
func pass(in engine.Values, from, to string) engine.Values {
	if v, ok := in[from]; ok {
		return engine.Values{to: v}
	}
	return engine.Values{}
}

// flat: alle Eingangswerte, Arrays eine Ebene aufgelöst (JS: `Object.values(i).flat()`).
func flat(in engine.Values) []any {
	var r []any
	for _, v := range in {
		if l, ok := v.([]any); ok {
			r = append(r, l...)
		} else {
			r = append(r, v)
		}
	}
	return r
}

// number entspricht JS `Number(v)` für JSON-Werte.
func number(v any) float64 {
	switch x := v.(type) {
	case nil:
		return 0
	case bool:
		if x {
			return 1
		}
		return 0
	case float64:
		return x
	case float32:
		return float64(x)
	case int:
		return float64(x)
	case int64:
		return float64(x)
	case json.Number:
		f, err := x.Float64()
		if err != nil {
			return math.NaN()
		}
		return f
	case string:
		if x == "" {
			return 0
		}
		f, err := strconv.ParseFloat(x, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	default:
		return math.NaN()
	}
}

// truthy entspricht JS-Truthiness auf JSON-Werten: false, 0, "", null und fehlend sind falsch.
func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case float64, float32, int, int64, json.Number:
		n := number(x)
		return n != 0 && !math.IsNaN(n)
	default:
		return true
	}
}

// jsString entspricht JS `String(v)` für einfache JSON-Werte.
func jsString(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if f, ok := v.(float64); ok {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	return fmt.Sprint(v)
}
