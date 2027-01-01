# Theming

Flowit stylt sich ausschließlich über CSS-Variablen `--flowit-*`. Ihre Defaults zeigen auf Tabler-Variablen
(`--tblr-*`) mit festen Fallback-Werten. Es gibt eine Datei, `flowit.css`, dazu bei Bedarf ein Thema aus `themes/`, und
kein injiziertes `<style>` (CSP-tauglich).

## Mit Tabler

Tabler-CSS vor oder nach `flowit.css` laden. Flowit übernimmt dann Flächenfarbe, Rahmen, Radius, Schatten, Schrift,
Primärfarbe und den Fokusring. Beispiel (`examples/full/`):

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tabler/core@1.8.2/dist/css/tabler.min.css" />
<link rel="stylesheet" href="flowit.css" />
```

Tabler-Themes (Akzentfarbe, Graubasis, Radius aus `tabler-themes.css`) schlagen automatisch durch, weil die
Tokens auf `--tblr-primary`, `--tblr-border-radius-lg` usw. verweisen.

## Mit shadcn/ui

Für Apps mit shadcn/ui (Tailwind v4) gibt es ein fertiges Thema als eigene Datei, zusätzlich zu `flowit.css`:

```css
@import "@mind-vm/flowit/css";
@import "@mind-vm/flowit/themes/shadcn.css";
```

Ohne Bundler: `dist/themes/shadcn.css` nach `flowit.css` laden. Der Editor übernimmt dann `--card`, `--background`,
`--muted`, `--border`, `--primary`, `--destructive`, `--ring`, `--radius` und `--font-sans`. Dunkel folgt der Klasse
`.dark` an einem beliebigen Vorfahren; `data-bs-theme` ist dafür nicht nötig. Die Datei setzt Variablen nur an
`.flowit`, der Rest der Seite bleibt unberührt. Eigene Anpassungen danach, z. B. eine andere Akzentfarbe:

```css
.flowit { --tblr-primary: var(--brand); }
```

Die Variablen müssen vollständige Farben sein (`oklch(...)`, `#...`), nicht die HSL-Zahlentripel älterer shadcn-Versionen.
Der Bild-Export mit `theme: 'light' | 'dark'` schaltet nur `data-bs-theme` um; mit diesem Thema `theme: 'current'`
(Default) nehmen. Demo: `examples/traffic/`.

## Dark Mode

Flowit folgt `[data-bs-theme="dark"]` am `<html>` (oder einem Vorfahren), wie Tabler. Die Demo-Shell
(`examples/shared/shell.js`) zeigt einen Umschalter und setzt das Attribut vor dem ersten Paint, damit nichts
aufblitzt.

## Ohne Tabler

Ohne `--tblr-*` gelten die Fallback-Werte in `flowit.css` (neutrale Grautöne, Blau als Akzent, Dark-Werte unter
`[data-bs-theme="dark"]`). `?tabler=0` an einer Demo-URL zeigt das.

## Tokens

| Token | Bedeutung (Default mit Tabler) |
|---|---|
| `--flowit-bg` | Hintergrund der Fläche (`--tblr-bg-surface-secondary`) |
| `--flowit-grid-color`, `--flowit-grid-gap` | Hintergrundmuster |
| `--flowit-node-bg`, `--flowit-node-color` | Node-Fläche und -Text |
| `--flowit-node-border`, `--flowit-node-radius`, `--flowit-node-shadow` | Rahmen, Radius, Schatten |
| `--flowit-node-border-width` | Rahmenbreite (Default `1px`); Handles sitzen mittig auf der Außenkante. Breiteren Rahmen über dieses Token setzen, nicht per `border-width`, sonst rutschen die Handles nach innen |
| `--flowit-accent` | Auswahl, Fokus, Verbindungslinie (`--tblr-primary`) |
| `--flowit-danger` | Löschen, ungültige Verbindung |
| `--flowit-edge-color`, `--flowit-edge-width` | Edges |
| `--flowit-traffic-color`, `--flowit-traffic-size` | Punkte auf Kanten (Plugin `edge-traffic`): Farbe (`--flowit-accent`), Durchmesser (`8px`) |
| `--flowit-handle-size`, `--flowit-handle-bg` | Handles |
| `--flowit-font`, `--flowit-font-size` | Schrift |
| `--flowit-focus-ring` | Fokusdarstellung |
| `--flowit-pin-<typ>` | Pin- und Edge-Farbe je Pin-Typ ([Blueprint](blueprint.md)) |
| `--flowit-bp-changed` | Rand eines geänderten Blueprint-Felds und Marke mit der Anzahl am Node (`var(--tblr-yellow)`) |
| `--flowit-wc-height` | Höhe von `<flowit-editor>` |

Eigenes Aussehen: Tokens am Container oder einem Vorfahren überschreiben.

```css
#canvas { --flowit-accent: #ae3ec9; --flowit-node-radius: 2px; }
```

Plugins lesen weitere Tokens mit Tabler-Defaults (MiniMap, Controls, Toolbar, Kontextmenü); sie stehen in
`src/plugins/<name>/<name>.css`.

## Klassen und Zustände

Klassen tragen das Präfix `flowit-` (`.flowit-node`, `.flowit-edge`, `.flowit-handle`), Zustände `is-*`
(`is-selected`, `is-dragging`, `is-readonly`). Eigene Node-Typen hängen über `className` eigene Klassen an das
Node-Element und färben es per CSS, siehe die Farbstreifen in `examples/full/`.
`.nodrag`, `.nopan` und `.nowheel` schalten Gesten für Teilbereiche eines Nodes ab.
