import type { Flow } from '@mind-vm/flowit';
import { createContext, type ReactNode, useContext, useState } from 'react';

interface FlowSlot {
  flow: Flow | null;
  setFlow: (f: Flow | null) => void;
}

const FlowContext = createContext<FlowSlot | null>(null);

/**
 * Teilt die Flow-Instanz eines `<Flowit>` mit Geschwistern (Palette, Inspector, Toolbar). `<Flowit>` traegt sich
 * beim Aufbau ein und beim Abbau aus; `useFlow()` liefert bis dahin `null`.
 */
export function FlowitProvider({ children }: { children: ReactNode }) {
  const [flow, setFlow] = useState<Flow | null>(null);
  return <FlowContext.Provider value={{ flow, setFlow }}>{children}</FlowContext.Provider>;
}

/** Die Flow-Instanz des naechsten `<FlowitProvider>` oder `null` (noch nicht aufgebaut, kein Provider). */
export function useFlow(): Flow | null {
  return useContext(FlowContext)?.flow ?? null;
}

/** Intern: `<Flowit>` meldet seine Instanz an den Provider (ohne Provider: no-op). */
export function useSetFlow(): (f: Flow | null) => void {
  return useContext(FlowContext)?.setFlow ?? noop;
}

const noop = () => {};
