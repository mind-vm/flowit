package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/structpb"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
	"github.com/mind-vm/flowit/go/engine/sse"
	flowitv1 "github.com/mind-vm/flowit/go/server/gen/flowit/v1"
)

// RunServer bedient flowit.v1.RunService: StartRun streamt das Laufprotokoll (wie der Transport `sse`, FL-85), der
// Lauf hängt am Kontext der Anfrage; ControlRun ist der Rückkanal (stop, step, resume).
type RunServer struct {
	Engine *engine.Engine
	// ControlWait ist, wie lange ein Steuerbefehl auf einen noch nicht gestarteten Lauf wartet (Default 5 s).
	ControlWait time.Duration
	// Log bekommt Start und Ende der Läufe; nil: slog.Default().
	Log *slog.Logger

	mu      sync.Mutex
	runs    map[string]*engine.Run
	changed chan struct{}
}

func (s *RunServer) log() *slog.Logger {
	if s.Log != nil {
		return s.Log
	}
	return slog.Default()
}

// add trägt run ein; false, wenn die ID schon läuft.
func (s *RunServer) add(run *engine.Run) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.runs == nil {
		s.runs = map[string]*engine.Run{}
	}
	if _, dup := s.runs[run.ID()]; dup {
		return false
	}
	s.runs[run.ID()] = run
	if s.changed != nil {
		close(s.changed)
		s.changed = nil
	}
	return true
}

func (s *RunServer) remove(run *engine.Run) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.runs[run.ID()] == run {
		delete(s.runs, run.ID())
	}
}

// wait liefert den Lauf id; ist er noch nicht eingetragen, wartet es bis zu d.
func (s *RunServer) wait(ctx context.Context, id string, d time.Duration) *engine.Run {
	deadline := time.NewTimer(d)
	defer deadline.Stop()
	for {
		s.mu.Lock()
		if r := s.runs[id]; r != nil {
			s.mu.Unlock()
			return r
		}
		if s.changed == nil {
			s.changed = make(chan struct{})
		}
		ch := s.changed
		s.mu.Unlock()
		select {
		case <-ch:
		case <-deadline.C:
			return nil
		case <-ctx.Done():
			return nil
		}
	}
}

// Running ist die Zahl der laufenden Läufe.
func (s *RunServer) Running() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.runs)
}

func inputsOf(st *structpb.Struct) (map[string]engine.Values, error) {
	if st == nil {
		return nil, nil
	}
	out := map[string]engine.Values{}
	for id, v := range st.AsMap() {
		m, ok := v.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("inputs.%s: object expected", id)
		}
		out[id] = m
	}
	return out, nil
}

// toValue macht aus einem Ausgabewert einen protobuf Value über JSON (Go-Typen wie []float64 oder Structs eingeschlossen).
func toValue(v any) (*structpb.Value, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var plain any
	if err := json.Unmarshal(b, &plain); err != nil {
		return nil, err
	}
	return structpb.NewValue(plain)
}

// ToProto übersetzt eine Nachricht des Laufprotokolls.
func ToProto(m engine.RunMessage) (*flowitv1.RunMessage, error) {
	pm := &flowitv1.RunMessage{
		Type: m.Type, RunId: m.RunID, Id: m.ID, Status: m.Status, Message: m.Message,
		Progress: m.Progress, Handle: m.Handle, Path: m.Path,
	}
	if m.Type == engine.TypeNodeOutput {
		v, err := toValue(m.Value)
		if err != nil {
			return nil, fmt.Errorf("node.output %s.%s: %w", m.ID, m.Handle, err)
		}
		pm.Value = v
	}
	return pm, nil
}

func (s *RunServer) StartRun(ctx context.Context, req *connect.Request[flowitv1.StartRunRequest], stream *connect.ServerStream[flowitv1.StartRunResponse]) error {
	msg := req.Msg
	if msg.GetRunId() != "" && !sse.ValidRunID(msg.GetRunId()) {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("invalid run_id"))
	}
	flow, err := flowjson.Parse([]byte(msg.GetFlowJson()))
	if err != nil {
		return connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("invalid flow: %w", err))
	}
	inputs, err := inputsOf(msg.GetInputs())
	if err != nil {
		return connect.NewError(connect.CodeInvalidArgument, err)
	}
	// Unter-Flows kommen mit dem Lauf (`flow.flows`, Runner-Option `resolve`); jeder Lauf sieht nur seine eigenen.
	resolver, err := engine.TakeBundle(&flow)
	if err != nil {
		return connect.NewError(connect.CodeInvalidArgument, err)
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	run := s.Engine.Start(ctx, flow, engine.RunOptions{Inputs: inputs, Step: msg.GetStep(), RunID: msg.GetRunId(), Resolver: resolver})
	if !s.add(run) {
		run.Stop()
		for range run.Messages() {
		}
		return connect.NewError(connect.CodeAlreadyExists, errors.New("run_id already in use"))
	}
	defer s.remove(run)
	s.log().Info("run started", "run", run.ID(), "nodes", len(flow.Nodes))

	ok := true
	for m := range run.Messages() {
		if !ok {
			continue // Client weg: der Lauf ist gestoppt, den Rest nur abholen
		}
		pm, err := ToProto(m)
		if err == nil {
			err = stream.Send(&flowitv1.StartRunResponse{Message: pm})
		}
		if err != nil {
			ok = false
			cancel()
		}
		if m.Type == engine.TypeRunEnd || m.Type == engine.TypeRunError {
			s.log().Info("run finished", "run", run.ID(), "type", m.Type, "message", m.Message)
		}
	}
	return nil
}

func (s *RunServer) ControlRun(ctx context.Context, req *connect.Request[flowitv1.ControlRunRequest]) (*connect.Response[flowitv1.ControlRunResponse], error) {
	var apply func(*engine.Run)
	switch req.Msg.GetCommand() {
	case flowitv1.RunCommand_RUN_COMMAND_STOP:
		apply = (*engine.Run).Stop
	case flowitv1.RunCommand_RUN_COMMAND_STEP:
		apply = (*engine.Run).Step
	case flowitv1.RunCommand_RUN_COMMAND_RESUME:
		apply = (*engine.Run).Resume
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unknown command"))
	}
	d := s.ControlWait
	if d == 0 {
		d = 5 * time.Second
	}
	run := s.wait(ctx, req.Msg.GetRunId(), d)
	if run == nil {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("unknown run"))
	}
	apply(run)
	return connect.NewResponse(&flowitv1.ControlRunResponse{}), nil
}
