import type { Flow } from '@mind-vm/flowit';
import type { ReactNode } from 'react';

/**
 * Register der React-Nodes eines Flows: je Node-Element ein Host-Element und sein Inhalt. `<Flowit>` rendert alle
 * Eintraege als Portale in seinem eigenen Baum, damit React-Nodes den Kontext der App sehen (Query, Theme, Router).
 */
export class PortalStore {
  private items = new Map<HTMLElement, { host: HTMLElement; node: ReactNode }>();
  private listeners = new Set<() => void>();
  private snapshot: { host: HTMLElement; node: ReactNode; key: string }[] = [];
  private keys = new WeakMap<HTMLElement, string>();
  private next = 0;

  set(el: HTMLElement, host: HTMLElement, node: ReactNode): void {
    if (!this.keys.has(el)) this.keys.set(el, `n${this.next++}`);
    this.items.set(el, { host, node });
    this.emit();
  }

  delete(el: HTMLElement): void {
    if (this.items.delete(el)) this.emit();
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getSnapshot = () => this.snapshot;

  private emit(): void {
    this.snapshot = [...this.items].map(([el, v]) => ({ ...v, key: this.keys.get(el) ?? '' }));
    for (const l of this.listeners) l();
  }
}

const stores = new WeakMap<Flow, PortalStore>();
/** Store des Flows, der gerade in `createFlow` aufgebaut wird (Nodes rendern dort, bevor die Instanz zurueck ist). */
let mounting: PortalStore | null = null;

export const portalStoreOf = (flow: Flow | undefined): PortalStore | null =>
  (flow && stores.get(flow)) ?? mounting;

export function withMounting<T>(store: PortalStore, create: () => T): T {
  const prev = mounting;
  mounting = store;
  try {
    return create();
  } finally {
    mounting = prev;
  }
}

export const registerPortalStore = (flow: Flow, store: PortalStore): void => {
  stores.set(flow, store);
};
