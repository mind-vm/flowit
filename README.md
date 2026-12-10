# Flowit

Framework-freier, node-basierter Graph-Editor für das Web – im Stil von React Flow, mit Blueprint-Modus
(Exec-Pins, typisierte Daten-Pins mit Farben). Optisch passend zu [Tabler](https://tabler.io)
(CSS-Variablen `--tblr-*`, Light/Dark), läuft aber auch ohne.

- Einbindung ohne Build: `<link rel="stylesheet" href="flowit.css">` + `<script src="flowit.iife.js">` (`window.Flowit`), oder als ES-Modul
- Nodes sind HTML-Elemente, Edges SVG; Pan/Zoom, Drag, Verbinden, Selektion, JSON in/out
- Später als Web Component `<flowit-editor>`, auch für Go/templ-Apps

Status: in Planung. Konzept: [`docs/fachkonzept.md`](docs/fachkonzept.md) · Plan: [`docs/plan.md`](docs/plan.md).
