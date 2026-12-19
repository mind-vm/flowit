package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	flowitv1 "github.com/mind-vm/flowit/go/server/gen/flowit/v1"
	"github.com/mind-vm/flowit/go/server/gen/flowit/v1/flowitv1connect"
	"github.com/mind-vm/flowit/go/server/store"
)

func newServer(t *testing.T, static string) *httptest.Server {
	t.Helper()
	st, err := store.Open("")
	if err != nil {
		t.Fatal(err)
	}
	if err := seed(st); err != nil {
		t.Fatal(err)
	}
	h, err := handler(config{slow: 20 * time.Millisecond, static: static, controlWait: 300 * time.Millisecond}, st)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return srv
}

func TestFlowsCRUD(t *testing.T) {
	srv := newServer(t, "")
	ctx := context.Background()
	c := flowitv1connect.NewFlowServiceClient(srv.Client(), srv.URL)

	list, err := c.ListFlows(ctx, connect.NewRequest(&flowitv1.ListFlowsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Msg.Flows) != 2 {
		t.Fatalf("Beispiel-Flows: %d", len(list.Msg.Flows))
	}
	created, err := c.CreateFlow(ctx, connect.NewRequest(&flowitv1.CreateFlowRequest{Name: "Neu", Mode: "blueprint"}))
	if err != nil {
		t.Fatal(err)
	}
	id := created.Msg.Flow.Id
	doc := `{"version":1,"nodes":[{"id":"a","type":"default","position":{"x":1,"y":2},"data":{"label":"A"}}],"edges":[]}`
	if _, err := c.UpdateFlow(ctx, connect.NewRequest(&flowitv1.UpdateFlowRequest{Id: id, DocumentJson: doc})); err != nil {
		t.Fatal(err)
	}
	got, err := c.GetFlow(ctx, connect.NewRequest(&flowitv1.GetFlowRequest{Id: id}))
	if err != nil {
		t.Fatal(err)
	}
	if got.Msg.Flow.DocumentJson != doc || got.Msg.Flow.Name != "Neu" {
		t.Fatalf("GetFlow: %+v", got.Msg.Flow)
	}
	if _, err := c.UpdateFlow(ctx, connect.NewRequest(&flowitv1.UpdateFlowRequest{Id: id, DocumentJson: "{"})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ungültiges Dokument: %v", err)
	}
	if _, err := c.DeleteFlow(ctx, connect.NewRequest(&flowitv1.DeleteFlowRequest{Id: id})); err != nil {
		t.Fatal(err)
	}
	if _, err := c.GetFlow(ctx, connect.NewRequest(&flowitv1.GetFlowRequest{Id: id})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("nach Delete: %v", err)
	}
}

func TestCatalog(t *testing.T) {
	srv := newServer(t, "")
	c := flowitv1connect.NewCatalogServiceClient(srv.Client(), srv.URL)
	res, err := c.GetCatalog(context.Background(), connect.NewRequest(&flowitv1.GetCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Msg.PinTypes) == 0 || len(res.Msg.Templates) == 0 {
		t.Fatal("leerer Katalog")
	}
	if op := res.Msg.Templates[0].Data.Fields["op"].GetStringValue(); op == "" {
		t.Fatal("Vorlage ohne data.op")
	}
}

// seedDoc liefert das Dokument des Beispiel-Flows mit dem Namen name.
func seedDoc(t *testing.T, srv *httptest.Server, name string) string {
	t.Helper()
	c := flowitv1connect.NewFlowServiceClient(srv.Client(), srv.URL)
	list, err := c.ListFlows(context.Background(), connect.NewRequest(&flowitv1.ListFlowsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range list.Msg.Flows {
		if f.Name == name {
			got, err := c.GetFlow(context.Background(), connect.NewRequest(&flowitv1.GetFlowRequest{Id: f.Id}))
			if err != nil {
				t.Fatal(err)
			}
			return got.Msg.Flow.DocumentJson
		}
	}
	t.Fatalf("kein Flow %q", name)
	return ""
}

func TestRunStream(t *testing.T) {
	srv := newServer(t, "")
	doc := seedDoc(t, srv, "Rechnen auf dem Server")
	c := flowitv1connect.NewRunServiceClient(srv.Client(), srv.URL)
	stream, err := c.StartRun(context.Background(), connect.NewRequest(&flowitv1.StartRunRequest{RunId: "run-1", FlowJson: doc}))
	if err != nil {
		t.Fatal(err)
	}
	var types []string
	var result any
	for stream.Receive() {
		m := stream.Msg().Message
		if m.RunId != "run-1" {
			t.Fatalf("runId %q", m.RunId)
		}
		types = append(types, m.Type)
		if m.Type == "node.output" && m.Id == "show" && m.Handle == "out" {
			result = m.Value.AsInterface()
		}
	}
	if err := stream.Err(); err != nil {
		t.Fatal(err)
	}
	if types[0] != "run.start" || types[len(types)-1] != "run.end" {
		t.Fatalf("Protokoll: %v", types)
	}
	if result != float64(84) {
		t.Fatalf("Ergebnis %v, want 84", result)
	}
}

func TestRunStepAndStop(t *testing.T) {
	srv := newServer(t, "")
	doc := seedDoc(t, srv, "Rechnen auf dem Server")
	c := flowitv1connect.NewRunServiceClient(srv.Client(), srv.URL)
	ctx := context.Background()

	// Steuerbefehl vor dem Start: wartet, bis der Lauf eingetragen ist (Runner vergibt die ID vorab, P49).
	stepped := make(chan error, 1)
	go func() {
		_, err := c.ControlRun(ctx, connect.NewRequest(&flowitv1.ControlRunRequest{RunId: "run-2", Command: flowitv1.RunCommand_RUN_COMMAND_STEP}))
		stepped <- err
	}()
	stream, err := c.StartRun(ctx, connect.NewRequest(&flowitv1.StartRunRequest{RunId: "run-2", FlowJson: doc, Step: true}))
	if err != nil {
		t.Fatal(err)
	}
	if err := <-stepped; err != nil {
		t.Fatal(err)
	}
	running := 0
	for stream.Receive() {
		m := stream.Msg().Message
		if m.Type == "node.status" && m.Status == "running" {
			running++
			if running == 1 {
				if _, err := c.ControlRun(ctx, connect.NewRequest(&flowitv1.ControlRunRequest{RunId: "run-2", Command: flowitv1.RunCommand_RUN_COMMAND_STOP})); err != nil {
					t.Fatal(err)
				}
			}
		}
		if m.Type == "run.error" && m.Message != "stopped" {
			t.Fatalf("run.error %q", m.Message)
		}
		if m.Type == "run.end" {
			t.Fatal("Lauf lief trotz Stop zu Ende")
		}
	}
	if err := stream.Err(); err != nil {
		t.Fatal(err)
	}
	_, err = c.ControlRun(ctx, connect.NewRequest(&flowitv1.ControlRunRequest{RunId: "nope", Command: flowitv1.RunCommand_RUN_COMMAND_STOP}))
	var ce *connect.Error
	if !errors.As(err, &ce) || ce.Code() != connect.CodeNotFound {
		t.Fatalf("unbekannter Lauf: %v", err)
	}
}

func TestRunInvalid(t *testing.T) {
	srv := newServer(t, "")
	c := flowitv1connect.NewRunServiceClient(srv.Client(), srv.URL)
	stream, err := c.StartRun(context.Background(), connect.NewRequest(&flowitv1.StartRunRequest{FlowJson: "nope"}))
	if err == nil {
		for stream.Receive() {
		}
		err = stream.Err()
	}
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ungültiger Flow: %v", err)
	}
}

func TestStaticSPA(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html>app"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := newServer(t, dir)
	for _, p := range []string{"/", "/flows/flow-1"} {
		res, err := http.Get(srv.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		b := make([]byte, 64)
		n, _ := res.Body.Read(b)
		res.Body.Close()
		if res.StatusCode != 200 || !strings.Contains(string(b[:n]), "app") {
			t.Fatalf("%s: %d %q", p, res.StatusCode, b[:n])
		}
	}
	// Die Connect-Dienste gehen neben der App weiter.
	c := flowitv1connect.NewFlowServiceClient(srv.Client(), srv.URL)
	if _, err := c.ListFlows(context.Background(), connect.NewRequest(&flowitv1.ListFlowsRequest{})); err != nil {
		t.Fatal(err)
	}
	res, _ := http.Get(srv.URL + "/assets/missing.js")
	if res.StatusCode != 404 {
		t.Fatalf("fehlendes Asset: %d", res.StatusCode)
	}
}
