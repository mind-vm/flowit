/**
 * Statusmodell des Plugins `status` (P36): Typen, Normalisierung, Kopplung Node -> Edge und die Zuordnung
 * eines `validate`-Ergebnisses zu Nodes und Edges. Reine Funktionen, ohne DOM.
 */

import type { FlowJSON } from '../../types.ts';
import type { ValidationError, ValidationResult } from '../format/validate.ts';

export type NodeStatus = 'idle' | 'queued' | 'running' | 'done' | 'warning' | 'error' | 'skipped';
export type EdgeStatus = 'active' | 'done' | 'error';

export const NODE_STATUSES: readonly NodeStatus[] = [
  'idle',
  'queued',
  'running',
  'done',
  'warning',
  'error',
  'skipped',
];
export const EDGE_STATUSES: readonly EdgeStatus[] = ['active', 'done', 'error'];

export interface StatusOptions {
  /** Meldung: Tooltip, bei `error`/`warning` zusaetzlich eine Zeile unter dem Node. */
  message?: string;
  /** Fortschritt 0..1 (duenner Balken am unteren Rand). */
  progress?: number;
  /** Kurzer Text neben dem Statuspunkt, z. B. eine Dauer. */
  badge?: string;
}

/** Status eines Nodes samt Zusatzangaben; `idle` ist der Zustand ohne Eintrag. */
export interface StatusEntry extends StatusOptions {
  status: NodeStatus;
}

export const isNodeStatus = (s: unknown): s is NodeStatus =>
  (NODE_STATUSES as readonly unknown[]).includes(s);
export const isEdgeStatus = (s: unknown): s is EdgeStatus =>
  (EDGE_STATUSES as readonly unknown[]).includes(s);

/** Baut den Eintrag; `idle` ergibt `null` (kein Status). Fortschritt wird auf 0..1 begrenzt. */
export function normalize(status: NodeStatus, opts: StatusOptions = {}): StatusEntry | null {
  if (status === 'idle') return null;
  const e: StatusEntry = { status };
  if (typeof opts.message === 'string' && opts.message) e.message = opts.message;
  if (typeof opts.progress === 'number' && Number.isFinite(opts.progress))
    e.progress = Math.min(1, Math.max(0, opts.progress));
  if (typeof opts.badge === 'string' && opts.badge) e.badge = opts.badge;
  return e;
}

export const sameEntry = (a: StatusEntry | null, b: StatusEntry | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.status === b.status &&
    a.message === b.message &&
    a.progress === b.progress &&
    a.badge === b.badge);

/**
 * Status einer Edge aus den Status ihrer Enden (Option `edgesFollowNodes`): `active`, solange das Ziel laeuft und
 * die Quelle laeuft oder fertig ist; `done`, wenn beide fertig sind; `error`, wenn das Ziel fehlschlaegt und die
 * Quelle fertig war. Sonst `null`.
 */
export function edgeAuto(source: NodeStatus, target: NodeStatus): EdgeStatus | null {
  const fed = source === 'done' || source === 'running';
  if (target === 'running' && fed) return 'active';
  if (source === 'done' && target === 'done') return 'done';
  if (source === 'done' && target === 'error') return 'error';
  return null;
}

/** Fundstellen mit diesen Codes zeigen `warning`, alles andere `error`. */
export const WARNING_CODES: readonly string[] = ['pin-cycle', 'unknown-node-type'];

export interface Finding {
  status: 'warning' | 'error';
  message: string;
}

export interface ValidationTargets {
  nodes: Map<string, Finding>;
  edges: Map<string, Finding>;
  /** Fehler ohne Bezug zu einem Node oder einer Edge (z. B. Version, Viewport). */
  unmatched: ValidationError[];
}

const rank = (s: Finding['status']) => (s === 'error' ? 1 : 0);

function add(map: Map<string, Finding>, id: string, status: Finding['status'], message: string) {
  const f = map.get(id);
  if (!f) map.set(id, { status, message });
  else {
    if (rank(status) > rank(f.status)) f.status = status;
    if (!f.message.includes(message)) f.message += `; ${message}`;
  }
}

/**
 * Ordnet die Fehler eines `validate`-Ergebnisses ueber ihren JSON-Pointer (`/nodes/3/...`, `/edges/2/...`) den
 * IDs im Dokument `json` zu. Ein Edge-Fehler markiert die Edge (`error`/`warning`) und haengt die Meldung als
 * `warning` an ihren Ziel-Node, damit sie dort lesbar ist (Edges haben keine Meldungszeile).
 */
export function validationTargets(
  result: Pick<ValidationResult, 'errors'>,
  json: Pick<FlowJSON, 'nodes' | 'edges'>,
  severity: (e: ValidationError) => Finding['status'] = (e) =>
    WARNING_CODES.includes(e.code) ? 'warning' : 'error',
): ValidationTargets {
  const out: ValidationTargets = { nodes: new Map(), edges: new Map(), unmatched: [] };
  for (const e of result.errors) {
    const m = /^\/(nodes|edges)\/(\d+)(?:\/|$)/.exec(e.path);
    const kind = m?.[1];
    const item = m ? (kind === 'nodes' ? json.nodes : json.edges)[Number(m[2])] : undefined;
    const id = (item as { id?: unknown } | undefined)?.id;
    if (typeof id !== 'string') {
      out.unmatched.push(e);
      continue;
    }
    const status = severity(e);
    if (kind === 'nodes') add(out.nodes, id, status, e.message);
    else {
      add(out.edges, id, status, e.message);
      const target = (item as { target?: unknown }).target;
      if (typeof target === 'string') add(out.nodes, target, 'warning', `${id}: ${e.message}`);
    }
  }
  return out;
}
