package engine

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
)

// Nachrichtentypen des Laufprotokolls (FL-71, `src/engine/protocol.ts`).
const (
	TypeRunStart   = "run.start"
	TypeNodeStatus = "node.status"
	TypeEdgeStatus = "edge.status"
	TypeNodeOutput = "node.output"
	TypeRunEnd     = "run.end"
	TypeRunError   = "run.error"
)

// Node-Status (`node.status`), die Werte des Plugins `status`.
const (
	StatusIdle    = "idle"
	StatusQueued  = "queued"
	StatusRunning = "running"
	StatusDone    = "done"
	StatusWarning = "warning"
	StatusError   = "error"
	StatusSkipped = "skipped"
)

// Edge-Status (`edge.status`).
const (
	EdgeActive = "active"
	EdgeDone   = "done"
	EdgeError  = "error"
)

// RunMessage ist eine Nachricht des Laufprotokolls, JSON wie `RunMessage` in `src/engine/protocol.ts`.
//
// Welche Felder gesetzt sind, hängt von Type ab:
//
//	run.start, run.end   –
//	node.status          ID, Status, Message (optional), Progress (optional, 0..1), Path (optional)
//	edge.status          ID, Status, Path (optional)
//	node.output          ID, Handle, Value (JSON-serialisierbar; nil = JSON null, wird immer geschrieben), Path (optional)
//	run.error            Message
//
// Message wird nur geschrieben, wenn sie nicht leer ist (Ausnahme: `run.error`, dort immer). Path (FL-91) sind die
// IDs der Subflow-Nodes von der Wurzel bis zur Ebene des Nodes bzw. der Edge; leer = Wurzel, dann nicht geschrieben.
type RunMessage struct {
	Type     string   `json:"type"`
	RunID    string   `json:"runId"`
	ID       string   `json:"id,omitempty"`
	Status   string   `json:"status,omitempty"`
	Message  string   `json:"message,omitempty"`
	Progress *float64 `json:"progress,omitempty"`
	Handle   string   `json:"handle,omitempty"`
	Value    any      `json:"value,omitempty"`
	Path     []string `json:"path,omitempty"`
}

// MarshalJSON schreibt nur die Felder, die zum Typ gehören; `value` an `node.output` auch, wenn es nil (null) ist.
func (m RunMessage) MarshalJSON() ([]byte, error) {
	var buf bytes.Buffer
	put := func(k string, v any) error {
		b, err := json.Marshal(v)
		if err != nil {
			return fmt.Errorf("engine: RunMessage.%s: %w", k, err)
		}
		if buf.Len() > 0 {
			buf.WriteByte(',')
		} else {
			buf.WriteByte('{')
		}
		kb, _ := json.Marshal(k)
		buf.Write(kb)
		buf.WriteByte(':')
		buf.Write(b)
		return nil
	}
	if err := put("type", m.Type); err != nil {
		return nil, err
	}
	if err := put("runId", m.RunID); err != nil {
		return nil, err
	}
	var err error
	switch m.Type {
	case TypeNodeStatus:
		err = errors.Join(put("id", m.ID), put("status", m.Status))
		if err == nil && m.Message != "" {
			err = put("message", m.Message)
		}
		if err == nil && m.Progress != nil {
			err = put("progress", *m.Progress)
		}
		if err == nil && len(m.Path) > 0 {
			err = put("path", m.Path)
		}
	case TypeEdgeStatus:
		err = errors.Join(put("id", m.ID), put("status", m.Status))
		if err == nil && len(m.Path) > 0 {
			err = put("path", m.Path)
		}
	case TypeNodeOutput:
		err = errors.Join(put("id", m.ID), put("handle", m.Handle), put("value", m.Value))
		if err == nil && len(m.Path) > 0 {
			err = put("path", m.Path)
		}
	case TypeRunError:
		err = put("message", m.Message)
	case TypeRunStart, TypeRunEnd:
	default:
		// Unbekannter Typ: alle gesetzten Felder schreiben (Valid meldet den Fehler).
		type plain RunMessage
		return json.Marshal(plain(m))
	}
	if err != nil {
		return nil, err
	}
	buf.WriteByte('}')
	return buf.Bytes(), nil
}

var (
	nodeStatuses = map[string]bool{
		StatusIdle: true, StatusQueued: true, StatusRunning: true, StatusDone: true,
		StatusWarning: true, StatusError: true, StatusSkipped: true,
	}
	edgeStatuses = map[string]bool{EdgeActive: true, EdgeDone: true, EdgeError: true}
)

// Valid prüft die Regeln von `isRunMessage` (`src/engine/protocol.ts`): `runId` nicht leer, bekannter Typ, Pflichtfelder
// des Typs gesetzt, Status aus der erlaubten Menge, `progress` in 0..1, `path` ohne leere IDs. Felder anderer Typen
// werden nicht geprüft (wie zusätzliche Felder in JS).
func (m RunMessage) Valid() error {
	if m.RunID == "" {
		return errors.New("runId fehlt")
	}
	if m.Type == TypeNodeStatus || m.Type == TypeEdgeStatus || m.Type == TypeNodeOutput {
		for _, id := range m.Path {
			if id == "" {
				return fmt.Errorf("%s mit leerer ID in path", m.Type)
			}
		}
	}
	switch m.Type {
	case TypeRunStart, TypeRunEnd, TypeRunError:
		// run.error: message ist ein Text; leer ist erlaubt (JS prüft nur den Typ).
		return nil
	case TypeNodeStatus:
		if m.ID == "" {
			return errors.New("node.status ohne id")
		}
		if !nodeStatuses[m.Status] {
			return fmt.Errorf("node.status mit unbekanntem status %q", m.Status)
		}
		if m.Progress != nil && (*m.Progress < 0 || *m.Progress > 1) {
			return fmt.Errorf("node.status mit progress %v außerhalb 0..1", *m.Progress)
		}
		return nil
	case TypeEdgeStatus:
		if m.ID == "" {
			return errors.New("edge.status ohne id")
		}
		if !edgeStatuses[m.Status] {
			return fmt.Errorf("edge.status mit unbekanntem status %q", m.Status)
		}
		return nil
	case TypeNodeOutput:
		if m.ID == "" || m.Handle == "" {
			return errors.New("node.output ohne id oder handle")
		}
		return nil
	default:
		return fmt.Errorf("unbekannter Nachrichtentyp %q", m.Type)
	}
}
