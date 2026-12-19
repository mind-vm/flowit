package store

import (
	"errors"
	"testing"
)

func TestCreateUpdateDeletePersist(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	r, err := s.Create("Erster", "standard", nil)
	if err != nil {
		t.Fatal(err)
	}
	if n, e := r.Counts(); n != 0 || e != 0 {
		t.Fatalf("counts = %d, %d", n, e)
	}
	doc := `{"version":1,"nodes":[{"id":"a","type":"default","position":{"x":0,"y":0},"data":{},"extra":1}],"edges":[]}`
	if _, err := s.Update(r.ID, "Umbenannt", []byte(doc)); err != nil {
		t.Fatal(err)
	}

	s2, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	got, err := s2.Get(r.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Name != "Umbenannt" || string(got.Document) != doc {
		t.Fatalf("nach dem Neuladen: %q %s", got.Name, got.Document)
	}
	if err := s2.Delete(r.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s2.Get(r.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get nach Delete: %v", err)
	}
	s3, _ := Open(dir)
	if len(s3.List()) != 0 {
		t.Fatal("Datei nicht gelöscht")
	}
}

func TestValidation(t *testing.T) {
	s, _ := Open("")
	if _, err := s.Create("", "standard", nil); err == nil {
		t.Error("leerer Name angenommen")
	}
	if _, err := s.Create("x", "fancy", nil); err == nil {
		t.Error("unbekannter Modus angenommen")
	}
	if _, err := s.Create("x", "blueprint", []byte(`{"nodes":1}`)); err == nil {
		t.Error("ungültiges Dokument angenommen")
	}
	if _, err := s.Update("nope", "x", nil); !errors.Is(err, ErrNotFound) {
		t.Errorf("Update unbekannt: %v", err)
	}
}
