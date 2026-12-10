# Sicherheit

## XSS bei Render-Funktionen

Flowit rendert Dokumentdaten nie per `innerHTML`. Die eingebauten Node-Typen, Labels und Plugins setzen Text über
`textContent` und DOM-Methoden; der Code unter `src/` darf `innerHTML`, `outerHTML` und `insertAdjacentHTML` nicht
verwenden.

In eigenen `render`/`update`-Funktionen gilt dasselbe, denn `data` stammt oft von Nutzern oder aus einer
Datenbank (oder von einem LLM):

```js
// richtig
render(node, el) { el.append(h('div', { class: 'flowit-node-title' }, String(node.data.label))); }
// falsch: führt Markup aus den Daten aus
render(node, el) { el.innerHTML = `<b>${node.data.label}</b>`; }
```

`h()` und `svg()` aus Flowit setzen Attribute per `setAttribute` und Kinder als Text-Nodes. Auch Attribute
bleiben Eingabe: keine `href`/`src` aus Daten ungeprüft setzen (`javascript:`), keine `on*`-Attribute, kein
`style`-String aus Daten. Für Farben und Maße `el.style.setProperty(...)` mit geprüften Werten nutzen.

`fromJSON` und die Web-Component-Eigenschaft `value` validieren Version und Referenzen, aber nicht den Inhalt von
`data`. JSON aus fremder Quelle muss die Host-App prüfen, bevor sie es einem Render-Code gibt, der mehr als Text
ausgibt.

## Content-Security-Policy

Flowit kommt mit einer strengen Policy aus:

- kein `eval`, kein `new Function`;
- kein injiziertes `<style>`: Styles liegen in `flowit.css`, dynamische Werte werden per CSSOM (`el.style`,
  `setProperty`) gesetzt;
- keine Inline-Event-Handler;
- das Bundle `flowit.iife.js` braucht nur `script-src` für seinen Ort (oder ein Nonce am `<script>`-Tag),
  `flowit.css` `style-src` für seinen Ort.

Das JSON der Web Component (`<script type="application/json">`) wird nicht ausgeführt und braucht kein Nonce.

Beispiel einer Policy für eine App, die Flowit und Tabler selbst ausliefert:

```
default-src 'self'; script-src 'self' 'nonce-<zufall>'; style-src 'self' 'unsafe-inline'
```

`'unsafe-inline'` für Styles verlangt nicht Flowit, sondern Tabler und tabler-templ (Komponenten setzen
`style=`-Attribute). Flowit selbst setzt Styles über CSSOM, was `style-src` nicht betrifft.

## Zwischenablage

`clipboard` schreibt die Auswahl als JSON-Fragment in die Systemzwischenablage (und in den Speicher als Fallback).
Beim Einfügen liest es sie, ignoriert fremden Text, vergibt neue IDs und übernimmt nur Edges zwischen den
kopierten Nodes. Das eingefügte `data` ist Fremdinhalt wie jedes andere JSON (siehe oben).
