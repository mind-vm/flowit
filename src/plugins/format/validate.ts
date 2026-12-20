/**
 * `validate(json, opts?)`: prueft ein FlowJSON-Dokument ohne Schema-Engine (P31).
 *
 * Immer: Struktur, Typen der Felder, eindeutige IDs, Edge-Referenzen auf Nodes.
 * Mit `nodeTypes` und/oder Pins in `data.pins`: Handles; mit `pinTypes`: Pin-Typen und Kompatibilitaet
 * (Regeln aus `blueprint/compat.ts`), Zyklen je Pin-Art. Die Fehlercodes sind stabil, die Texte frei.
 */

import { checkPins, wouldCycle } from '../../blueprint/compat.ts';
import { ANY, createPinRegistry, EXEC } from '../../blueprint/pinTypes.ts';
import type { HandleDef, PinType } from '../../types.ts';

export type ValidationCode =
  | 'not-object'
  | 'bad-version'
  | 'nodes-not-array'
  | 'edges-not-array'
  | 'bad-viewport'
  | 'bad-field'
  | 'layout-hint'
  | 'layout-ref'
  /** `parentId` auf einen unbekannten Node, auf sich selbst oder in einem Kreis (FL-95). */
  | 'parent-ref'
  | 'node-id'
  | 'node-type'
  | 'node-position'
  | 'duplicate-node-id'
  | 'edge-id'
  | 'edge-handle'
  | 'duplicate-edge-id'
  | 'edge-source-missing'
  | 'edge-target-missing'
  | 'unknown-node-type'
  | 'pin-duplicate'
  | 'pin-invalid'
  | 'unknown-handle'
  | 'handle-kind'
  | 'pin-unknown-type'
  | 'pin-incompatible'
  | 'pin-cycle';

export interface ValidationError {
  /** JSON-Pointer auf die Fundstelle, z. B. `/edges/2/targetHandle` (`''` = Wurzel). */
  path: string;
  /** Stabiler Code, siehe `ValidationCode`. */
  code: ValidationCode;
  /** Verstaendliche englische Meldung (frei, nicht stabil). */
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}

/** Nur das, was `validate` von einem Node-Typ braucht (kompatibel zu `NodeType`). */
export interface ValidateNodeType {
  handles?: HandleDef[] | ((node: any) => HandleDef[]);
}

export interface ValidateOptions {
  /** Bekannte Node-Typen (wie `createFlow({ nodeTypes })`). `default` und `comment` sind immer bekannt. */
  nodeTypes?: Record<string, ValidateNodeType>;
  /** Pin-Typen eines Blueprint-Editors; schaltet Pin-Typ- und Kompatibilitaetspruefung ein. */
  pinTypes?: PinType[];
  /** Zyklen erlauben; Default wie im Blueprint-Plugin: Daten `false`, Exec `true`. */
  allowCycles?: { data?: boolean; exec?: boolean };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const BUILTIN: Record<string, HandleDef[]> = {
  default: [
    { id: 'in', kind: 'target', side: 'left' },
    { id: 'out', kind: 'source', side: 'right' },
  ],
  comment: [],
};
const EDGE_TYPES = ['bezier', 'straight', 'step', 'smoothstep'];
const MARKERS = ['arrow', 'arrow-closed', 'none'];

export function validate(json: unknown, opts: ValidateOptions = {}): ValidationResult {
  const errors: ValidationError[] = [];
  const err = (path: string, code: ValidationCode, message: string) =>
    errors.push({ path, code, message });
  const done = (): ValidationResult => ({ ok: errors.length === 0, errors });

  if (!isObj(json)) {
    err('', 'not-object', 'The document must be a JSON object.');
    return done();
  }
  if (json.version !== 1) {
    err(
      '/version',
      'bad-version',
      `Unsupported version ${JSON.stringify(json.version)}; the document must have "version": 1.`,
    );
  }
  if (!Array.isArray(json.nodes)) err('/nodes', 'nodes-not-array', '"nodes" must be an array.');
  if (!Array.isArray(json.edges)) err('/edges', 'edges-not-array', '"edges" must be an array.');
  const vp = json.viewport;
  if (
    vp !== undefined &&
    (!isObj(vp) || !isNum(vp.x) || !isNum(vp.y) || !isNum(vp.zoom) || vp.zoom <= 0)
  ) {
    err(
      '/viewport',
      'bad-viewport',
      '"viewport" must be { x: number, y: number, zoom: number > 0 }.',
    );
  }
  if (!Array.isArray(json.nodes) || !Array.isArray(json.edges)) return done();

  const reg = opts.pinTypes ? createPinRegistry(opts.pinTypes) : null;
  const known = opts.nodeTypes;

  /** Handles eines Nodes; `null` = nicht pruefbar. */
  const resolveHandles = (
    node: Record<string, unknown>,
    index: number,
    id: string,
  ): HandleDef[] | null => {
    const type = typeof node.type === 'string' ? node.type : '';
    const def = known?.[type];
    if (def?.handles !== undefined) {
      if (Array.isArray(def.handles)) return def.handles;
      try {
        return def.handles(node);
      } catch {
        return null;
      }
    }
    const pins = isObj(node.data) ? node.data.pins : undefined;
    // Port-Nodes des Plugins subflows: Pins ohne `kind`, Richtung aus dem Typ, `dataType` optional.
    const port =
      type === 'subflow-input' ? 'source' : type === 'subflow-output' ? 'target' : undefined;
    if (Array.isArray(pins)) return pinHandles(pins, `/nodes/${index}/data/pins`, id, port);
    if (type in BUILTIN) return BUILTIN[type] ?? null;
    if (!def && known && type) {
      err(
        `/nodes/${index}/type`,
        'unknown-node-type',
        `Node "${id}" has unknown type "${type}"; known types: ${Object.keys(known).join(', ') || '(none)'}.`,
      );
    }
    return null;
  };

  const pinHandles = (
    pins: unknown[],
    path: string,
    id: string,
    port?: 'source' | 'target',
  ): HandleDef[] => {
    const out: HandleDef[] = [];
    const seen = new Set<string>();
    pins.forEach((pin, k) => {
      const pp = `${path}/${k}`;
      if (
        !isObj(pin) ||
        !isStr(pin.id) ||
        (!port && pin.kind !== 'source' && pin.kind !== 'target') ||
        (!port && !isStr(pin.dataType))
      ) {
        err(
          pp,
          'pin-invalid',
          `Pin ${k} of node "${id}" needs "id", "kind" ("source" or "target") and "dataType".`,
        );
        return;
      }
      if (seen.has(pin.id)) {
        err(`${pp}/id`, 'pin-duplicate', `Pin id "${pin.id}" is used twice on node "${id}".`);
        return;
      }
      seen.add(pin.id);
      const kind = port ?? (pin.kind as 'source' | 'target');
      if (port && !isStr(pin.dataType)) {
        out.push({ id: pin.id, kind, side: kind === 'target' ? 'left' : 'right' });
        return;
      }
      if (reg && !reg.has(pin.dataType as string) && pin.dataType !== ANY) {
        err(
          `${pp}/dataType`,
          'pin-unknown-type',
          `Pin "${pin.id}" on node "${id}" has unknown pin type "${pin.dataType}".`,
        );
      }
      out.push({
        id: pin.id,
        kind,
        side: kind === 'target' ? 'left' : 'right',
        dataType: pin.dataType as string,
      });
    });
    return out;
  };

  // --- Nodes ---------------------------------------------------------------
  const sameRefs: { path: string; from: unknown; to: string }[] = [];
  const layoutHints = (path: string, v: unknown, id: unknown) => {
    if (!isObj(v)) {
      err(
        path,
        'layout-hint',
        '"layout" must be an object ({ rank, place, sameRank, fixed, order }).',
      );
      return;
    }
    const bad = (k: string, what: string) =>
      err(`${path}/${k}`, 'layout-hint', `layout.${k} must be ${what}.`);
    for (const k of Object.keys(v)) {
      if (!['rank', 'place', 'sameRank', 'fixed', 'order'].includes(k))
        err(`${path}/${k}`, 'layout-hint', `Unknown layout hint "${k}".`);
    }
    const { rank, place, sameRank, fixed, order } = v;
    if (rank !== undefined && rank !== 'first' && rank !== 'last' && !isNum(rank))
      bad('rank', '"first", "last" or a number');
    if (place !== undefined && place !== 'before' && place !== 'after' && place !== 'below')
      bad('place', '"before", "after" or "below"');
    if (sameRank !== undefined) {
      if (!isStr(sameRank)) bad('sameRank', 'a node id');
      else sameRefs.push({ path: `${path}/sameRank`, from: id, to: sameRank });
    }
    if (fixed !== undefined && typeof fixed !== 'boolean') bad('fixed', 'true or false');
    if (order !== undefined && !isNum(order)) bad('order', 'a number');
  };
  const parents: { path: string; id: string; to: string }[] = [];
  const handlesOf = new Map<string, HandleDef[] | null>();
  json.nodes.forEach((raw, i) => {
    const p = `/nodes/${i}`;
    if (!isObj(raw)) {
      err(p, 'node-id', `Node ${i} must be an object with id, type, position and data.`);
      return;
    }
    const id = raw.id;
    const who = isStr(id) ? `"${id}"` : String(i);
    if (!isStr(id)) err(`${p}/id`, 'node-id', `Node ${i} needs a non-empty string "id".`);
    if (!isStr(raw.type))
      err(`${p}/type`, 'node-type', `Node ${who} needs a non-empty string "type".`);
    const pos = raw.position;
    if (!isObj(pos) || !isNum(pos.x) || !isNum(pos.y)) {
      err(
        `${p}/position`,
        'node-position',
        `Node ${who} needs "position": { x: number, y: number }.`,
      );
    }
    for (const k of ['width', 'height', 'zIndex'] as const) {
      if (raw[k] !== undefined && !isNum(raw[k]))
        err(`${p}/${k}`, 'bad-field', `"${k}" must be a number.`);
    }
    for (const k of ['draggable', 'deletable', 'connectable', 'hidden'] as const) {
      if (raw[k] !== undefined && typeof raw[k] !== 'boolean') {
        err(`${p}/${k}`, 'bad-field', `"${k}" must be true or false.`);
      }
    }
    if (raw.extent !== undefined && raw.extent !== 'parent')
      err(`${p}/extent`, 'bad-field', '"extent" must be "parent".');
    if (raw.layout !== undefined) layoutHints(`${p}/layout`, raw.layout, id);
    if (raw.parentId !== undefined) {
      if (!isStr(raw.parentId)) err(`${p}/parentId`, 'bad-field', '"parentId" must be a node id.');
      else if (isStr(id)) parents.push({ path: `${p}/parentId`, id, to: raw.parentId });
    }
    if (!isStr(id)) return;
    if (handlesOf.has(id)) {
      err(`${p}/id`, 'duplicate-node-id', `Node id "${id}" is used more than once.`);
      return;
    }
    handlesOf.set(id, resolveHandles(raw, i, id));
  });

  for (const r of sameRefs) {
    if (!handlesOf.has(r.to))
      err(r.path, 'layout-ref', `layout.sameRank points to node "${r.to}", which does not exist.`);
  }

  // parentId (FL-95): ein Nicht-Rahmen als Ziel ist erlaubt (reserviert fuer Gruppen), das Layout ignoriert ihn.
  const parentOf = new Map<string, string>();
  for (const r of parents) if (!parentOf.has(r.id)) parentOf.set(r.id, r.to);
  for (const r of parents) {
    if (r.to === r.id) {
      err(r.path, 'parent-ref', `Node "${r.id}" has itself as parentId.`);
      continue;
    }
    if (!handlesOf.has(r.to)) {
      err(r.path, 'parent-ref', `parentId points to node "${r.to}", which does not exist.`);
      continue;
    }
    let cur: string | undefined = r.to;
    for (let k = 0; cur !== undefined && k <= parents.length; k++) {
      if (cur === r.id) {
        err(r.path, 'parent-ref', `parentId of node "${r.id}" forms a cycle.`);
        break;
      }
      cur = parentOf.get(cur);
    }
  }

  // --- Edges ---------------------------------------------------------------
  const edgeIds = new Set<string>();
  const accepted: { source: string; target: string; exec: boolean }[] = [];
  json.edges.forEach((raw, i) => {
    const p = `/edges/${i}`;
    if (!isObj(raw)) {
      err(p, 'edge-id', `Edge ${i} must be an object.`);
      return;
    }
    const label = isStr(raw.id) ? `"${raw.id}"` : String(i);
    if (!isStr(raw.id)) err(`${p}/id`, 'edge-id', `Edge ${i} needs a non-empty string "id".`);
    else if (edgeIds.has(raw.id)) {
      err(`${p}/id`, 'duplicate-edge-id', `Edge id "${raw.id}" is used more than once.`);
    } else edgeIds.add(raw.id);

    let structural = true;
    for (const k of ['source', 'target'] as const) {
      if (!isStr(raw[k])) {
        err(`${p}/${k}`, 'edge-id', `Edge ${label} needs a non-empty string "${k}" (node id).`);
        structural = false;
      }
    }
    for (const k of ['sourceHandle', 'targetHandle'] as const) {
      if (!isStr(raw[k])) {
        err(
          `${p}/${k}`,
          'edge-handle',
          `Edge ${label} needs a non-empty string "${k}" (handle or pin id).`,
        );
        structural = false;
      }
    }
    if (raw.type !== undefined && typeof raw.type !== 'string') {
      err(
        `${p}/type`,
        'bad-field',
        `"type" must be a string (${EDGE_TYPES.join(', ')} or a custom edge type).`,
      );
    }
    if (raw.label !== undefined && typeof raw.label !== 'string') {
      err(`${p}/label`, 'bad-field', '"label" must be a string.');
    }
    if (raw.animated !== undefined && typeof raw.animated !== 'boolean') {
      err(`${p}/animated`, 'bad-field', '"animated" must be true or false.');
    }
    if (raw.hidden !== undefined && typeof raw.hidden !== 'boolean') {
      err(`${p}/hidden`, 'bad-field', '"hidden" must be true or false.');
    }
    if (raw.markerEnd !== undefined && !MARKERS.includes(raw.markerEnd as string)) {
      err(`${p}/markerEnd`, 'bad-field', `"markerEnd" must be one of ${MARKERS.join(', ')}.`);
    }
    if (!structural) return;

    const { source, target, sourceHandle, targetHandle } = raw as Record<string, string>;
    if (source === undefined || target === undefined) return;
    let refs = true;
    if (!handlesOf.has(source as string)) {
      err(
        `${p}/source`,
        'edge-source-missing',
        `Edge ${label}: source node "${source}" does not exist.`,
      );
      refs = false;
    }
    if (!handlesOf.has(target as string)) {
      err(
        `${p}/target`,
        'edge-target-missing',
        `Edge ${label}: target node "${target}" does not exist.`,
      );
      refs = false;
    }
    if (!refs) return;

    let sDef: HandleDef | undefined;
    let tDef: HandleDef | undefined;
    let ok = true;
    const ends = [
      [handlesOf.get(source as string), sourceHandle, source, 'source', 'sourceHandle'],
      [handlesOf.get(target as string), targetHandle, target, 'target', 'targetHandle'],
    ] as const;
    for (const [hs, hid, node, kind, key] of ends) {
      if (!hs) continue; // Handles dieses Nodes unbekannt, nicht pruefbar
      const d = hs.find((h) => h.id === hid);
      if (!d) {
        const avail = hs.length ? ` (available: ${hs.map((h) => h.id).join(', ')})` : '';
        err(
          `${p}/${key}`,
          'unknown-handle',
          `Edge ${label}: node "${node}" has no handle "${hid}"${avail}.`,
        );
        ok = false;
      } else if (d.kind !== kind) {
        const name = (k: string) => (k === 'source' ? 'an output' : 'an input');
        err(
          `${p}/${key}`,
          'handle-kind',
          `Edge ${label}: handle "${hid}" on node "${node}" is ${name(d.kind)}, but ${name(kind)} is needed here.`,
        );
        ok = false;
      } else if (kind === 'source') sDef = d;
      else tDef = d;
    }

    if (ok && reg && sDef?.dataType && tDef?.dataType) {
      const r = checkPins(reg, sDef.dataType, tDef.dataType);
      if (!r.ok) {
        err(
          p,
          'pin-incompatible',
          `Edge ${label}: ${r.reason ?? 'the pin types are not compatible'}.`,
        );
        return;
      }
      const exec = sDef.dataType === EXEC;
      const allowed = exec ? (opts.allowCycles?.exec ?? true) : (opts.allowCycles?.data ?? false);
      if (!allowed && wouldCycle(accepted, source, target, exec)) {
        err(
          p,
          'pin-cycle',
          `Edge ${label}: would create a cycle in the ${exec ? 'execution' : 'data'} flow.`,
        );
        return;
      }
      accepted.push({ source, target, exec });
    }
  });

  return done();
}
