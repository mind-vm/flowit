import { createFlow, type Flow, type FlowOptions } from '@mind-vm/flowit';
import { type CSSProperties, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useSetFlow } from './context.tsx';
import { PortalStore, registerPortalStore, withMounting } from './portals.ts';

export interface FlowitProps {
  /**
   * Optionen fuer `createFlow`, gelesen beim Aufbau. Spaetere Aenderungen wirken nicht: Laufende Aenderungen gehen
   * ueber die Flow-API, ein neuer Aufbau ueber einen neuen `key` (z. B. Modus- oder Dokumentwechsel).
   */
  options: FlowOptions;
  /** Nach dem Aufbau (einmal je Instanz); die Rueckgabe raeumt vor `destroy` auf. */
  onReady?: (flow: Flow) => undefined | (() => void);
  className?: string;
  style?: CSSProperties;
  /** Beschriftung des Containers fuer Tests (`data-testid`). */
  testId?: string;
}

/**
 * Der Editor als React-Komponente: ein Container, in den `createFlow` den Editor baut. StrictMode-fest (Abbau im
 * Cleanup, erneuter Aufbau). Der Container braucht eine Hoehe (z. B. `className="h-full"`).
 */
export function Flowit({ options, onReady, className, style, testId }: FlowitProps) {
  const ref = useRef<HTMLDivElement>(null);
  const opts = useRef(options);
  const ready = useRef(onReady);
  ready.current = onReady;
  const setFlow = useSetFlow();
  const [store] = useState(() => new PortalStore());

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const flow = withMounting(store, () => createFlow(el, opts.current));
    registerPortalStore(flow, store);
    const off = ready.current?.(flow);
    setFlow(flow);
    return () => {
      setFlow(null);
      off?.();
      flow.destroy();
    };
  }, [setFlow, store]);

  const portals = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return (
    <>
      <div ref={ref} className={className} style={style} data-testid={testId} />
      {portals.map((p) => createPortal(p.node, p.host, p.key))}
    </>
  );
}
