# Laden: alles in einer Datei, Core + Plugins, dynamisch

Seit 0.2.0 gibt es Flowit in drei Ladeformen. Alle liefert derselbe Build (`npm run build`, `dist/`); die
bisherigen Dateien `flowit.iife.js` und `flowit.js` ändern sich nicht.

| Datei | Inhalt |
|---|---|
| `dist/flowit.iife.js` | alles in einer Datei (Core + alle Plugins), `window.Flowit` |
| `dist/flowit.js` | ESM mit allen Plugins als benannte Exporte |
| `dist/flowit.core.iife.js` | nur der Core (≤ 28 kB gzip), `window.Flowit` mit `plugins: {}`, Web Component, `loadPlugins` |
| `dist/plugins/<name>.iife.js` | je ein Plugin (≤ 6 kB gzip, Blueprint ≤ 9 kB), meldet sich als `Flowit.plugins.<camelName>` an |
| `dist/integrity.json` | SHA-384 (SRI) je Datei |
| `dist/flowit.css` | Styles von Core und allen Plugins (eine Datei) |
| `dist/themes/<name>.css` | Themen, zusätzlich zu `flowit.css` (`shadcn`, siehe [Theming](theming.md#mit-shadcnui)) |

Neue Plugins unter `src/plugins/<name>/` bekommen beim Build automatisch eine eigene Datei.

## 1. Alles in einer Datei

```html
<link rel="stylesheet" href="/static/flowit.css">
<script defer src="/static/flowit.iife.js"></script>
<flowit-editor plugins="controls minimap">…</flowit-editor>
```

Am einfachsten; es wird auch geladen, was die Seite nicht braucht (rund 58 kB gzip).

## 2. Core + statische Plugin-Skripte

Nur laden, was die Seite braucht. Der Core zuerst, danach die Plugins (mit `defer` bleibt die Reihenfolge erhalten):

```html
<script defer src="/static/flowit.core.iife.js"></script>
<script defer src="/static/plugins/minimap.iife.js"></script>
<script defer src="/static/plugins/controls.iife.js"></script>
```

Ein Plugin ohne vorher geladenen Core wirft den Fehler „braucht den Core: zuerst flowit.core.iife.js laden“.
Plugin-Dateien binden den Core nicht noch einmal ein; sie nutzen die Module des Cores über `Flowit.__internal`
(intern, nicht Teil der API). Gemeinsamer Code zwischen Plugins (etwa die Blueprint-Kompatibilität im Plugin
`format`) darf in mehreren Plugin-Dateien stecken.

## 3. Core + dynamisch nachladen

```html
<script defer src="/static/flowit.core.iife.js"></script>
<flowit-editor plugins="minimap controls" blueprint>…</flowit-editor>
```

Fehlen für `plugins`/`blueprint` die Plugins, ruft `<flowit-editor>` `Flowit.loadPlugins` und baut danach auf.
Bis dahin trägt das Element `aria-busy="true"`; ein Fehler kommt als `flowit:error` (der Editor baut dann ohne das
Plugin auf). Mit `flowit.iife.js` passiert nichts Neues.

Per Code:

```js
await Flowit.loadPlugins(['history', 'box-select']); // kebab-case
Flowit.createFlow(el, { plugins: [Flowit.plugins.history.history()] });
```

- Jede Datei wird höchstens einmal geladen; parallele Aufrufe teilen sich das Promise.
- Bei einem Fehler (Netzwerk, falscher Hash, CSP) wird das Promise abgelehnt; die Meldung nennt den Plugin-Namen,
  ein erneuter Aufruf versucht es noch einmal.
- Basis-URL der Plugin-Dateien: Standard ist `plugins/` neben dem Core-Skript. Überschreiben mit dem Attribut
  `data-flowit-plugin-base="/assets/flowit/plugins/"` am Core-Script oder mit `Flowit.config({ pluginBase })`.
  Das Core-Skript wird beim Laden über `document.currentScript` gemerkt; als Modul oder ohne `src` gilt die
  Basis der Seite.

## CSP, Nonce, SRI

- **Nonce:** das nachgeladene `<script>` übernimmt das `nonce` des Core-Skripts. `script-src 'self' 'nonce-…'`
  genügt; es gibt kein `eval`, kein Inline-Script und kein injiziertes `<style>`.
- **SRI:** der Build bettet die SHA-384-Hashes der Plugin-Dateien in den Core ein (kein zusätzlicher Request,
  CSP-neutral) und setzt `integrity` plus `crossorigin="anonymous"` am nachgeladenen Script. Ein veränderter
  oder falsch ausgelieferter Plugin-Inhalt wird vom Browser nicht ausgeführt. `dist/integrity.json` (und
  `integrity.txt` im Release) hat die Hashes aller Dateien für die statischen `<script integrity>`-Tags aus
  Weg 2.
- Die Hash-Tabelle gehört zu dieser Version: Plugin-Dateien und Core müssen aus demselben Build stammen.

## Beispiel: tabler-templ mit `go:embed`

Das Verzeichnis `dist/` (oder nur `flowit.css`, `flowit.core.iife.js`, `plugins/`) kommt in den Web-Ordner und wird
eingebettet; der Core steht im Head mit `defer`, alles Weitere lädt der Core selbst, relativ zu seiner URL:

```go
//go:embed all:web
var web embed.FS

files := static.New("/static/", must(fs.Sub(web, "web")))   // web/flowit/flowit.core.iife.js, web/flowit/plugins/*.js
mux.Handle("/static/", files)
```

```templ
templ Page(title string, nonce string) {
	<!DOCTYPE html>
	<html lang="de">
		<head>
			@assets.Head()
			<link rel="stylesheet" href="/static/flowit/flowit.css" nonce={ nonce }/>
			<script defer src="/static/flowit/flowit.core.iife.js" nonce={ nonce }></script>
		</head>
		<body>
			<flowit-editor name="flow" plugins="controls minimap" height="420px">
				<script type="application/json">{ templ.JSONString(doc) }</script>
			</flowit-editor>
		</body>
	</html>
}
```

Der Pfad `/static/flowit/plugins/…` ergibt sich aus dem Core-Skript; liegt `plugins/` woanders, setzt
`data-flowit-plugin-base` die Basis. Die Antwort braucht keine besonderen Header außer der üblichen CSP
(siehe [templ.md](templ.md), Abschnitt CSP).

Demo: `examples/loading/`.
