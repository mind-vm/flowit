# Flowit

Vanilla-JS-Bibliothek für node-basierte Editoren (React-Flow-artig, plus Blueprint-Stil), passend zu Tabler UI.

- Konzept: `docs/fachkonzept.md`. Plan und Entscheidungen: `docs/plan.md` (sobald vorhanden).
- Arbeitsweise: Teamlead plant, Subagenten setzen um; ein Thema = ein Worktree = ein PR. Kein Rebase/Force-Push, aktualisieren mit `git merge origin/main`.
- Tests, Lint und Checks laufen lokal vor jedem PR; GitHub Actions baut nur.
- Dev-Server an 0.0.0.0 binden, freien Port wählen, Link als `http://dolphin:<port>`.
