// Package store speichert die Flows der App (FL-101). Das Dokument bleibt FlowJSON-Text (json.RawMessage, kompakt
// ohne Leerraum, Felder und Reihenfolge unverändert); der Speicher prüft nur, dass es gültiges FlowJSON ist. Mit Verzeichnis ist es eine Datei je Flow (`<id>.json`), ohne
// Verzeichnis nur im Speicher (Tests, Demo). Eine Datenbank kann später dasselbe Interface erfüllen.
package store

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/mind-vm/flowit/go/engine/flowjson"
)

// ErrNotFound meldet eine unbekannte Flow-ID.
var ErrNotFound = errors.New("flow not found")

// Record ist ein gespeicherter Flow.
type Record struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Mode      string          `json:"mode"`
	Document  json.RawMessage `json:"document"`
	CreatedAt time.Time       `json:"createdAt"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

// Counts liefert die Zahl der Nodes und Edges des Dokuments (0, 0 bei ungültigem Dokument).
func (r Record) Counts() (nodes, edges int) {
	f, err := flowjson.Parse(r.Document)
	if err != nil {
		return 0, 0
	}
	return len(f.Nodes), len(f.Edges)
}

// Store ist der Flow-Speicher. Alle Methoden sind nebenläufig aufrufbar.
type Store struct {
	dir string
	now func() time.Time

	mu    sync.Mutex
	flows map[string]Record
}

var idPattern = regexp.MustCompile(`^[a-z0-9-]{1,64}$`)

// Open öffnet den Speicher in dir (anlegen, falls nötig, vorhandene Flows lesen); dir == "" heißt nur im Speicher.
func Open(dir string) (*Store, error) {
	s := &Store{dir: dir, now: time.Now, flows: map[string]Record{}}
	if dir == "" {
		return s, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return nil, err
		}
		var r Record
		if err := json.Unmarshal(b, &r); err != nil {
			return nil, fmt.Errorf("store: %s: %w", name, err)
		}
		if !idPattern.MatchString(r.ID) || r.ID+".json" != name {
			return nil, fmt.Errorf("store: %s: id %q passt nicht zum Dateinamen", name, r.ID)
		}
		if r.Document, err = checkDocument(r.Document); err != nil {
			return nil, fmt.Errorf("store: %s: %w", name, err)
		}
		s.flows[r.ID] = r
	}
	return s, nil
}

// ValidMode meldet, ob mode ein bekannter Modus ist.
func ValidMode(mode string) bool { return mode == "standard" || mode == "blueprint" }

// EmptyDocument ist das Dokument eines neuen, leeren Flows.
const EmptyDocument = `{"version":1,"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}`

func checkDocument(doc []byte) (json.RawMessage, error) {
	if _, err := flowjson.Parse(doc); err != nil {
		return nil, fmt.Errorf("invalid document: %w", err)
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, doc); err != nil {
		return nil, fmt.Errorf("invalid document: %w", err)
	}
	return json.RawMessage(buf.Bytes()), nil
}

func newID() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return "flow-" + hex.EncodeToString(b[:])
}

// List liefert alle Flows, zuletzt geänderte zuerst.
func (s *Store) List() []Record {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Record, 0, len(s.flows))
	for _, r := range s.flows {
		out = append(out, r)
	}
	slices.SortFunc(out, func(a, b Record) int {
		if c := b.UpdatedAt.Compare(a.UpdatedAt); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})
	return out
}

// Get liefert einen Flow oder ErrNotFound.
func (s *Store) Get(id string) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.flows[id]
	if !ok {
		return Record{}, ErrNotFound
	}
	return r, nil
}

// Create legt einen Flow an; ein leeres Dokument wird EmptyDocument.
func (s *Store) Create(name, mode string, doc []byte) (Record, error) {
	if strings.TrimSpace(name) == "" {
		return Record{}, errors.New("missing name")
	}
	if !ValidMode(mode) {
		return Record{}, fmt.Errorf("invalid mode %q (standard, blueprint)", mode)
	}
	if len(doc) == 0 {
		doc = []byte(EmptyDocument)
	}
	d, err := checkDocument(doc)
	if err != nil {
		return Record{}, err
	}
	now := s.now().UTC()
	r := Record{ID: newID(), Name: strings.TrimSpace(name), Mode: mode, Document: d, CreatedAt: now, UpdatedAt: now}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.write(r); err != nil {
		return Record{}, err
	}
	s.flows[r.ID] = r
	return r, nil
}

// Update ändert Name und/oder Dokument (leer = unverändert).
func (s *Store) Update(id, name string, doc []byte) (Record, error) {
	var d json.RawMessage
	if len(doc) > 0 {
		var err error
		if d, err = checkDocument(doc); err != nil {
			return Record{}, err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.flows[id]
	if !ok {
		return Record{}, ErrNotFound
	}
	if n := strings.TrimSpace(name); n != "" {
		r.Name = n
	}
	if d != nil {
		r.Document = d
	}
	r.UpdatedAt = s.now().UTC()
	if err := s.write(r); err != nil {
		return Record{}, err
	}
	s.flows[id] = r
	return r, nil
}

// Delete entfernt einen Flow.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.flows[id]; !ok {
		return ErrNotFound
	}
	if s.dir != "" {
		if err := os.Remove(filepath.Join(s.dir, id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	delete(s.flows, id)
	return nil
}

// write schreibt r atomar (temporäre Datei, dann umbenennen); ohne Verzeichnis nichts. Aufrufer hält s.mu.
func (s *Store) write(r Record) error {
	if s.dir == "" {
		return nil
	}
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dir, ".tmp-*")
	if err != nil {
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	return os.Rename(tmp.Name(), filepath.Join(s.dir, r.ID+".json"))
}
