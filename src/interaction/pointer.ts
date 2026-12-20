/**
 * Pointer-Arbiter (FL-20): ein `pointerdown`-Listener am Root, Zielklassifizierung, Gestenregister.
 *
 * Ziel-Reihenfolge: Handle, Formular/`.nodrag`, Node, Edge, Pane. Gesten (`TargetGesture`) registrieren
 * sich mit `register`; die erste passende mit Session gewinnt (absteigend nach `priority`).
 * Zwei aktive Pointer = Pinch: laufende Gesten werden abgebrochen, `PinchGesture`en gefragt.
 * Taps (Klick < 3 px) werden unabhaengig von der Gewinner-Geste ueber `onTap` gemeldet.
 * Move/Up laufen ueber `window`, ohne Pointer-Capture (sonst schluckt Capture native Klicks in Nodes).
 */

import type {
  FlowLayers,
  PaneGestureSession,
  PinchGesture,
  PinchSession,
  PointerApi,
  PointerTarget,
  TapEvent,
  TargetGesture,
} from '../types.ts';

const FORM = 'input, textarea, select, button, [contenteditable]';
const TAP_SLOP = 3;

export interface PointerArbiter {
  api: PointerApi;
  destroy(): void;
}

export function createPointerArbiter(layers: FlowLayers): PointerArbiter {
  const root = layers.root;
  const gestures: TargetGesture[] = [];
  const pinches: PinchGesture[] = [];
  const tapListeners = new Set<(t: TapEvent) => void>();

  /** Aktive Pointer (letztes Event je ID) seit dem Down im Root. */
  const pointers = new Map<number, PointerEvent>();
  let session: PaneGestureSession | null = null;
  let pinch: PinchSession | null = null;
  let pinched = false;
  let tap: { id: number; x: number; y: number; moved: boolean; target: PointerTarget } | null =
    null;

  const classify = (t: EventTarget | null): PointerTarget | null => {
    if (!(t instanceof Element) || !root.contains(t)) return null;
    // Interaktiver Label-Inhalt (FL-104) gehoert dem Edge-Type: kein Pan, keine Auswahl, kein Tap.
    if (t.closest('.flowit-ui, .flowit-live, .flowit-edge-label-interactive')) return null;
    const noPan = t.closest('.nopan') !== null;
    const handle = t.closest<HTMLElement>('.flowit-handle');
    const node = t.closest<HTMLElement>('.flowit-node');
    if (handle && node) {
      return {
        kind: 'handle',
        el: handle,
        nodeId: node.dataset.id ?? '',
        handleId: handle.dataset.handle ?? '',
        handleKind: handle.dataset.kind === 'target' ? 'target' : 'source',
        noDrag: true,
        noPan,
      };
    }
    if (node) {
      const noDrag = t.closest(`${FORM}, .nodrag`) !== null;
      return { kind: 'node', el: node, nodeId: node.dataset.id ?? '', noDrag, noPan };
    }
    const edge = t.closest<SVGElement>('.flowit-edge');
    if (edge) {
      return { kind: 'edge', el: edge, edgeId: edge.dataset.id ?? '', noDrag: false, noPan };
    }
    return { kind: 'pane', el: root, noDrag: false, noPan };
  };

  const emitTap = (
    type: TapEvent['type'],
    event: MouseEvent | PointerEvent,
    target: PointerTarget,
  ) => {
    for (const cb of [...tapListeners]) {
      try {
        cb({ type, event, target });
      } catch (err) {
        console.error('[flowit] Fehler in Tap-Listener', err);
      }
    }
  };

  const pair = (): [PointerEvent, PointerEvent] | null => {
    const [a, b] = [...pointers.values()];
    return a && b ? [a, b] : null;
  };

  const detach = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };

  const reset = () => {
    session = null;
    pinch = null;
    pinched = false;
    tap = null;
    pointers.clear();
    detach();
  };

  const onDown = (e: PointerEvent) => {
    // Rest einer verlorenen Geste (z. B. Up ausserhalb des Fensters) aufraeumen.
    if (e.isPrimary && pointers.size > 0) {
      session?.cancel();
      pinch?.end();
      reset();
    }
    if (pointers.size === 0 && e.pointerType === 'mouse' && e.button !== 0) return;
    const target = classify(e.target);
    if (!target) return;

    pointers.set(e.pointerId, e);
    if (pointers.size === 1) {
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      tap = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, target };
      const candidates = gestures
        .filter(
          (g) =>
            g.targets.includes(target.kind) &&
            !(target.kind === 'node' && target.noDrag) &&
            !(target.kind === 'pane' && target.noPan),
        )
        .sort((a, b) => b.priority - a.priority);
      for (const g of candidates) {
        const s = g.start(e, target);
        if (s) {
          session = s;
          break;
        }
      }
      return;
    }
    if (pointers.size === 2) {
      session?.cancel();
      session = null;
      pinched = true;
      tap = null;
      const p = pair();
      if (p) {
        for (const g of pinches) {
          const s = g.start(p[0], p[1]);
          if (s) {
            pinch = s;
            break;
          }
        }
      }
      return;
    }
    pointers.delete(e.pointerId);
  };

  const onMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, e);
    if (pointers.size >= 2) {
      const p = pair();
      if (pinch && p) pinch.move(p[0], p[1]);
      return;
    }
    if (tap && tap.id === e.pointerId && !tap.moved) {
      if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP) tap.moved = true;
    }
    session?.move(e);
  };

  const onUp = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    if (pointers.size >= 2) {
      // Pinch endet, sobald einer der beiden loslaesst; verbleibender Pointer startet keine Geste neu.
      pinch?.end();
      pinch = null;
      pointers.delete(e.pointerId);
      if (pointers.size === 0) reset();
      return;
    }
    const t = tap;
    const s = session;
    const wasPinch = pinched;
    reset();
    s?.end(e);
    if (t && !t.moved && !wasPinch) emitTap('click', e, t.target);
  };

  const onCancel = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    session?.cancel();
    pinch?.end();
    reset();
  };

  const onDblClick = (e: MouseEvent) => {
    const target = classify(e.target);
    if (target) emitTap('dblclick', e, target);
  };
  const onContextMenu = (e: MouseEvent) => {
    const target = classify(e.target);
    if (target) emitTap('contextmenu', e, target);
  };

  root.addEventListener('pointerdown', onDown);
  root.addEventListener('dblclick', onDblClick);
  root.addEventListener('contextmenu', onContextMenu);

  const api: PointerApi = {
    register(g) {
      gestures.push(g);
      return () => {
        const i = gestures.indexOf(g);
        if (i >= 0) gestures.splice(i, 1);
      };
    },
    onTap(cb) {
      tapListeners.add(cb);
      return () => tapListeners.delete(cb);
    },
    registerPinch(g) {
      pinches.push(g);
      return () => {
        const i = pinches.indexOf(g);
        if (i >= 0) pinches.splice(i, 1);
      };
    },
    classify,
  };

  return {
    api,
    destroy() {
      session?.cancel();
      pinch?.end();
      reset();
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('dblclick', onDblClick);
      root.removeEventListener('contextmenu', onContextMenu);
      gestures.length = 0;
      pinches.length = 0;
      tapListeners.clear();
    },
  };
}
