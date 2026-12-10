# Einbindung in Go/templ-Apps mit tabler-templ

Flowit braucht keinen Build in der Host-App: zwei Dateien (`flowit.css`, `flowit.iife.js`) und das Custom
Element `<flowit-editor>`. [tabler-templ](https://github.com/mind-vm/tabler-templ) rendert die Tabler-Seite,
Flowit den Editor darin. Die Bausteine unten folgen den Mustern von tabler-templ (`assets`, `cdn`, `static`,
CSP-Nonce); ein fertiges Paket `flowit` für tabler-templ ist als eigener PR dort vorgesehen.

## 1. Assets ausliefern

tabler-templ lädt Tabler standardmäßig von jsDelivr (`assets.Head()` im `<head>`, `assets.Scripts()` am Ende des
`<body>`) und kann alles selbst ausliefern (`cdn.Base` plus `cmd/vendor`, oder das Paket `static` mit
`//go:embed`, Versionspfad und Jahres-Cache). Für Flowit gelten dieselben zwei Wege.

**Eigene Kopie (empfohlen, kein externer Ursprung).** `dist/flowit.css` und `dist/flowit.iife.js` (aus
`npm run build` oder dem Release-Asset) in den Web-Ordner der App legen und mit `static` einbetten:

```go
//go:embed all:web
var web embed.FS

files := static.New("/static/", must(fs.Sub(web, "web")))   // enthält flowit.css und flowit.iife.js
mux.Handle("/static/", files)
```

```templ
templ Page(title string) {
	<!DOCTYPE html>
	<html lang="de">
		<head>
			<meta charset="utf-8"/>
			<meta name="viewport" content="width=device-width, initial-scale=1"/>
			<title>{ title }</title>
			@assets.Head()
			@assets.Theme()
			<link rel="stylesheet" href={ files.URL("flowit.css") }/>
		</head>
		<body>
			<div class="page">
				{ children... }
			</div>
			@assets.Scripts()
			<script src={ files.URL("flowit.iife.js") }></script>
		</body>
	</html>
}
```

`flowit.css` kommt nach dem Tabler-CSS, `flowit.iife.js` nach dem Tabler-Script; die Reihenfolge der Skripte
untereinander ist egal. `assets.Theme()` (Tabler-Themeskript) setzt `data-bs-theme` vor dem ersten Paint, sodass
Hell/Dunkel im Editor mit der Seite wechselt.

**CDN.** Solange Flowit nicht auf npm liegt, gibt es `dist/` als GitHub-Release-Asset; mit Veröffentlichung
genügt `cdn.URL("@mind-vm/flowit", "<version>", "dist/flowit.css")` bzw. der jsDelivr-Pfad
`https://cdn.jsdelivr.net/npm/@mind-vm/flowit@<version>/dist/flowit.iife.js`. Für einen strengen
CSP-Betrieb ist die eigene Kopie besser.

## 2. Editor mit JSON aus templ

Das Startdokument kommt als eingebettetes JSON aus der Go-Struktur; `templ.JSONScript` schreibt es als
`<script type="application/json">` (nicht ausgeführt, kein Nonce nötig):

```templ
templ FlowEditor(name string, doc FlowDoc) {
	<flowit-editor name={ name } fit-view snap-grid="20" aria-label="Ablauf" style="--flowit-wc-height: 480px">
		@templ.JSONScript(name+"-data", doc)
	</flowit-editor>
}
```

Im `<form>` liegt der aktuelle Stand als FlowJSON im versteckten Feld `name` und geht beim Absenden mit; der
Handler dekodiert es in dieselbe Struktur:

```go
type FlowDoc struct {
	Version  int        `json:"version"` // immer 1
	Nodes    []FlowNode `json:"nodes"`
	Edges    []FlowEdge `json:"edges"`
	Viewport Viewport   `json:"viewport"`
}

func save(w http.ResponseWriter, r *http.Request) {
	var doc FlowDoc
	if err := json.Unmarshal([]byte(r.FormValue("flow")), &doc); err != nil || doc.Version != 1 {
		http.Error(w, "ungültiges Dokument", http.StatusUnprocessableEntity)
		return
	}
	// prüfen (siehe Sicherheit), speichern ...
}
```

Mit dem tabler-templ-`form`-Paket oder htmx funktioniert das unverändert, weil der Editor wie ein Formularfeld
auftritt. Eine Seite, die htmx nach einem Austausch neu aufbaut, braucht nichts weiter: das Custom Element baut sich
beim Einhängen auf und beim Entfernen ab. Ereignisse kommen als `flowit:changes` usw. und blasen im DOM nach oben,
also lässt sich per `hx-trigger="flowit:changes from:closest flowit-editor"` oder eigenem Listener reagieren.

Für den Blueprint-Modus: Attribut `blueprint` und die Pin-Typen als zweites JSON mit `data-pin-types`
([Blueprint](blueprint.md)).

## 3. CSP

tabler-templ setzt auf jedes `<script>`, das es rendert, ein Nonce (`templ.WithNonce`) und erlaubt Styles mit
`'unsafe-inline'`. Für Flowit ändert sich daran nichts: Wer `flowit.iife.js` selbst ausliefert, braucht nur
`script-src 'self'`; wird das Script wie die anderen mit Nonce geschrieben, gilt dessen Policy. Das
JSON-Script wird nicht ausgeführt. Flowit nutzt weder `eval` noch injizierte Styles ([Sicherheit](security.md)).

## 4. Nodes mit eigenem Aussehen

Eigene Node-Typen brauchen JavaScript (`nodeTypes`) und lassen sich nicht aus JSON beschreiben. In templ-Apps
setzt man sie in einem kleinen eigenen Skript am Element (`el.nodeTypes = {...}` vor oder nach dem Einhängen) und
verwendet im JSON nur `type`-Namen und `data`. Der Typ `default` und, mit `blueprint`, der Typ `blueprint` brauchen
das nicht. Die Gesamtdemo `examples/full/` zeigt dieselbe Seitenstruktur (Tabler-Navbar, Page-Header, Cards,
Offcanvas) in reinem HTML.
