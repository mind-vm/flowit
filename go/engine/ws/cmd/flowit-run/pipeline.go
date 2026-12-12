package main

import (
	"errors"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/mind-vm/flowit/go/engine"
)

// orders sind die Bestellungen der Pipeline-Demo (wie `orders` in examples/pipeline/index.html).
func orders() []any {
	rows := []struct {
		id     float64
		region string
		amount float64
	}{{1, " nord", 120.4}, {2, "Süd ", 35}, {3, "NORD", 80.6}, {4, "west", 210}, {5, "süd", 99.99}, {6, "West", 12}, {7, "Ost", 55.5}}
	out := make([]any, len(rows))
	for i, r := range rows {
		out[i] = map[string]any{"id": r.id, "region": r.region, "amount": r.amount}
	}
	return out
}

// cents ist JS `Math.round(v * 100) / 100` (für positive Beträge).
func cents(v float64) float64 { return math.Floor(v*100+0.5) / 100 }

func rows(v any) []map[string]any {
	list, _ := v.([]any)
	out := make([]map[string]any, 0, len(list))
	for _, x := range list {
		if m, ok := x.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func anys(rs []map[string]any) []any {
	out := make([]any, len(rs))
	for i, r := range rs {
		out[i] = r
	}
	return out
}

func clone(r map[string]any) map[string]any {
	c := make(map[string]any, len(r)+1)
	for k, v := range r {
		c[k] = v
	}
	return c
}

// truthy ist JS-Wahrheit für die Schalter `fail` der Demo.
func truthy(v any) bool {
	switch x := v.(type) {
	case bool:
		return x
	case float64:
		return x != 0
	case string:
		return x != ""
	default:
		return v != nil
	}
}

// pipelineTypes sind die Node-Typen der Pipeline-Demo; d ist die Dauer eines Teilschritts der langsamen Nodes.
func pipelineTypes(d time.Duration) engine.NodeTypes {
	return engine.NodeTypes{
		"source": func(ctx engine.Ctx, _ engine.Values) (engine.Values, error) {
			ctx.Message("lädt …")
			if err := wait(ctx, 3, d); err != nil {
				return nil, err
			}
			return engine.Values{"rows": orders()}, nil
		},
		"filter": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			out := []map[string]any{}
			for _, r := range rows(in["rows"]) {
				if number(r["amount"]) >= number(in["min"]) {
					out = append(out, r)
				}
			}
			return engine.Values{"rows": anys(out)}, nil
		},
		"normalize": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			out := []map[string]any{}
			for _, r := range rows(in["rows"]) {
				name := strings.ToLower(strings.TrimSpace(toString(r["region"])))
				if c, n := utf8.DecodeRuneInString(name); n > 0 {
					name = string(unicode.ToUpper(c)) + name[n:]
				}
				c := clone(r)
				c["region"], c["amount"] = name, cents(number(r["amount"]))
				out = append(out, c)
			}
			return engine.Values{"out": anys(out)}, nil
		},
		"enrich": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
			if err := wait(ctx, 4, d); err != nil {
				return nil, err
			}
			if truthy(in["fail"]) {
				return nil, errors.New("Steuersatz fehlt")
			}
			out := []map[string]any{}
			for _, r := range rows(in["rows"]) {
				c := clone(r)
				c["net"] = cents(number(r["amount"]) / 1.19)
				out = append(out, c)
			}
			return engine.Values{"out": anys(out)}, nil
		},
		"aggregate": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
			if err := wait(ctx, 2, d); err != nil {
				return nil, err
			}
			if truthy(in["fail"]) {
				return nil, errors.New("Region ohne Zuordnung")
			}
			sums := map[string]any{}
			total := 0.0
			for _, r := range rows(in["rows"]) {
				region := toString(r["region"])
				s, _ := sums[region].(map[string]any)
				if s == nil {
					s = map[string]any{"gross": 0.0, "net": 0.0}
					sums[region] = s
				}
				s["gross"] = cents(number(s["gross"]) + number(r["amount"]))
				s["net"] = cents(number(s["net"]) + number(r["net"]))
			}
			keys := make([]string, 0, len(sums))
			for k := range sums {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				total += number(sums[k].(map[string]any)["gross"])
			}
			return engine.Values{"sums": sums, "total": cents(total)}, nil
		},
		"output": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			sums, _ := in["sums"].(map[string]any)
			return engine.Values{"total": in["total"], "regions": float64(len(sums))}, nil
		},
		"log": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
			ctx.Message(jsString(float64(len(rows(in["rows"])))) + " Zeilen")
			return engine.Values{"rows": in["rows"]}, nil
		},
		"sort": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			rs := rows(in["rows"])
			sort.SliceStable(rs, func(i, j int) bool { return number(rs[i]["amount"]) > number(rs[j]["amount"]) })
			return engine.Values{"rows": anys(rs)}, nil
		},
		"bp-reroute": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["in"]}, nil
		},
	}
}

func toString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return jsString(x)
	case nil:
		return ""
	default:
		return ""
	}
}
