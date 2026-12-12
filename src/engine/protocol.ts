/**
 * Laufprotokoll (FL-71, P38): sprachneutrale JSON-Nachrichten zwischen einer Ausfuehrungs-Engine (JS-Referenz in
 * `src/engine/`, Go als eigenes Repository) und dem Editor (Plugin `runner`, P43). DOM-frei, ohne Abhaengigkeiten.
 *
 * Reihenfolge je Lauf: genau ein `run.start` zuerst, genau ein `run.end` oder `run.error` zuletzt; dazwischen
 * `node.status`, `edge.status` und `node.output` (Ordnungsregeln der Konformitaetsfaelle: tests/engine-cases/README.md).
 * Die Status-Werte sind die des Plugins `status` (P36); der Import ist reiner Typ und erzeugt keinen Code.
 *
 * `path` (FL-91) an `node.status`, `edge.status` und `node.output`: IDs der Subflow-Nodes von der Wurzel bis zur Ebene,
 * auf der der Node bzw. die Edge liegt (Unter-Flows, die die Engine selbst ausfuehrt). Fehlt (oder `[]`) = Wurzel.
 */

import type { EdgeStatus, NodeStatus } from '../plugins/status/model.ts';

export type { EdgeStatus, NodeStatus };

/** Eine Nachricht des Laufprotokolls. `runId` ordnet sie einem Lauf zu (mehrere Laeufe duerfen sich ueberlappen). */
export type RunMessage =
  | { type: 'run.start'; runId: string }
  | {
      type: 'node.status';
      runId: string;
      /** Node-ID im Flow. */
      id: string;
      status: NodeStatus;
      /** Meldung am Node (z. B. Fehlertext). */
      message?: string;
      /** Fortschritt 0..1. */
      progress?: number;
      /** Ebene (FL-91): Subflow-Node-IDs von der Wurzel; fehlt = Wurzel. */
      path?: string[];
    }
  | { type: 'edge.status'; runId: string; id: string; status: EdgeStatus; path?: string[] }
  | {
      type: 'node.output';
      runId: string;
      id: string;
      /** ID des Ausgangs-Handles. */
      handle: string;
      /** JSON-serialisierbarer Wert. */
      value: unknown;
      /** Ebene (FL-91): Subflow-Node-IDs von der Wurzel; fehlt = Wurzel. */
      path?: string[];
    }
  | { type: 'run.end'; runId: string }
  | { type: 'run.error'; runId: string; message: string };

/** Alle Nachrichtentypen. */
export type RunMessageType = RunMessage['type'];

const NODE_STATUS: ReadonlySet<string> = new Set<NodeStatus>([
  'idle',
  'queued',
  'running',
  'done',
  'warning',
  'error',
  'skipped',
]);
const EDGE_STATUS: ReadonlySet<string> = new Set<EdgeStatus>(['active', 'done', 'error']);

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
/** `path` fehlt oder ist eine Liste nicht leerer Texte. */
const isPath = (v: unknown) => v === undefined || (Array.isArray(v) && v.every(isStr));

/**
 * Prueft ein unbekanntes Objekt (z. B. aus `JSON.parse` einer SSE-/WebSocket-Nachricht) auf eine gueltige
 * `RunMessage`. Zusaetzliche Felder sind erlaubt (Vorwaertskompatibilitaet).
 */
export function isRunMessage(x: unknown): x is RunMessage {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const m = x as Record<string, unknown>;
  if (!isStr(m.runId)) return false;
  switch (m.type) {
    case 'run.start':
    case 'run.end':
      return true;
    case 'run.error':
      return typeof m.message === 'string';
    case 'node.status':
      return (
        isStr(m.id) &&
        isPath(m.path) &&
        typeof m.status === 'string' &&
        NODE_STATUS.has(m.status) &&
        (m.message === undefined || typeof m.message === 'string') &&
        (m.progress === undefined ||
          (typeof m.progress === 'number' && m.progress >= 0 && m.progress <= 1))
      );
    case 'edge.status':
      return (
        isStr(m.id) && isPath(m.path) && typeof m.status === 'string' && EDGE_STATUS.has(m.status)
      );
    case 'node.output':
      return isStr(m.id) && isPath(m.path) && isStr(m.handle) && 'value' in m;
    default:
      return false;
  }
}
