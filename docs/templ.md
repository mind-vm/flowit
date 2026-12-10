# Einbindung in Go/templ-Apps mit tabler-templ

Flowit braucht keinen Build in der Host-App: zwei Dateien (`flowit.css`, `flowit.iife.js`) und das Custom
Element `<flowit-editor>`. [tabler-templ](https://github.com/mind-vm/tabler-templ) rendert die Tabler-Seite,
Flowit den Editor darin. Die Bausteine unten folgen den Mustern von tabler-templ (`assets`, `cdn`, `static`,
CSP-Nonce).

> **Fertiges Paket.** Für tabler-templ entsteht parallel ein Paket `flowit` (`github.com/mind-vm/tabler-templ/flowit`):
> es bettet `flowit.css` und `flowit.iife.js` ein, liefert sie über `static` aus (mit SRI und Nonce), rendert
> `<flowit-editor>` aus Go-Typen (`flowit.Editor`, Props für `plugins`, `height`, Blueprint) und liest das
> Formularfeld mit `flowit.ParseForm` zurück. Sobald es veröffentlicht ist, ist das der empfohlene Weg; dieses
> Dokument beschreibt die manuelle Einbindung, die ohne das Paket (und mit anderen Go-Frameworks) weiter gilt.

> **Nur laden, was die Seite braucht.** Statt `flowit.iife.js` (alles) kann die Seite `flowit.core.iife.js` im Head mit
> `defer` laden; Plugins lädt der Core bei Bedarf selbst nach (mit Nonce und SRI). Drei Wege, CSP und ein Beispiel mit
> `go:embed`: [loading.md](loading.md).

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
			<script defer src={ files.URL("flowit.iife.js") }></script>
		</head>
		<body>
			<div class="page">
				{ children... }
			</div>
			@assets.Scripts()
		</body>
	</html>
}
```

`flowit.css` kommt nach dem Tabler-CSS. `flowit.iife.js` steht mit `defer` im `<head>` (empfohlen, lädt
parallel); es geht auch am Ende des `<body>`, im Head ohne `defer` oder dynamisch nachgeladen. `<flowit-editor>` baut
sich erst auf, wenn das Dokument geparst und `window.Flowit` (samt Plugins) gesetzt ist (ab 0.1.1; in 0.1.0 scheiterte
`defer` mit "Plugin … ist nicht geladen"). Die Reihenfolge zu den Tabler-Skripten ist
egal. `assets.Theme()` (Tabler-Themeskript) setzt `data-bs-theme` vor dem ersten Paint, sodass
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
	<flowit-editor name={ name } fit-view snap-grid="20" aria-label="Ablauf" height="480px" plugins="controls minimap history clipboard context-menu">
		@templ.JSONScript(name+"-data", doc)
	</flowit-editor>
}
```

`height` und `plugins` sind Attribute, kein `style=`: die Höhe wird per CSSOM gesetzt und läuft deshalb auch unter
einer strengen CSP ohne `'unsafe-inline'` (siehe [API](api.md#web-component-flowit-editor)). Die Sprache der
Oberfläche folgt `<html lang>` (Default Englisch, `de` für Deutsch).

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
Für htmx gibt es zusätzlich das native `change`-Event, das nur nach endgültigen Änderungen (nicht während eines
Drags) feuert: `hx-trigger="change"` genügt, ohne Filter-Ausdruck (der bräuchte `eval` und scheitert an der CSP).

**Große Flows:** `culling` (`auto` | `on` | `off`, Default `auto` ab 1.000 Nodes) und der Plugin-Token `lod`
(Detailstufen nach Zoom, siehe [Plugins](plugins.md)) gehören ans Element:

```templ
<flowit-editor name={ name } culling="auto" plugins="controls minimap lod history" height="640px">
	@templ.JSONScript(name+"-data", doc)
</flowit-editor>
```

`culling="off"` stellt das Verhalten vor 0.2.0 her (alle Nodes im DOM). Der Kommentar-Rahmen (`comment`) und das
Blueprint-Suchmenü brauchen JavaScript-Optionen und sind kein Token; Blueprint-Pins kommen wie unten als JSON.

Für den Blueprint-Modus: Attribut `blueprint` und die Pin-Typen als zweites JSON mit `data-pin-types`
([Blueprint](blueprint.md)).

## 3. CSP

tabler-templ setzt auf jedes `<script>`, das es rendert, ein Nonce (`templ.WithNonce`) und erlaubt Styles mit
`'unsafe-inline'`. Für Flowit ändert sich daran nichts: Wer `flowit.iife.js` selbst ausliefert, braucht nur
`script-src 'self'`; wird das Script wie die anderen mit Nonce geschrieben, gilt dessen Policy. Das
JSON-Script wird nicht ausgeführt. Flowit nutzt weder `eval` noch injizierte Styles ([Sicherheit](security.md));
es läuft auch mit `style-src 'self' 'nonce-…'` ohne `'unsafe-inline'`, wenn die Höhe über `height` statt über
`style=` gesetzt wird (E2E-Test in `tests/e2e/web-component.spec.ts`).

## 4. Nodes mit eigenem Aussehen

Eigene Node-Typen brauchen JavaScript (`nodeTypes`) und lassen sich nicht aus JSON beschreiben. In templ-Apps
setzt man sie in einem kleinen eigenen Skript am Element (`el.nodeTypes = {...}` vor oder nach dem Einhängen) und
verwendet im JSON nur `type`-Namen und `data`. Der Typ `default` und, mit `blueprint`, der Typ `blueprint` brauchen
das nicht. Die Gesamtdemo `examples/full/` zeigt dieselbe Seitenstruktur (Tabler-Navbar, Page-Header, Cards,
Offcanvas) in reinem HTML.
