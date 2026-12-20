import type { Flow } from '@mind-vm/flowit';
import { createContext } from 'react';

/** Kontext eines React-Nodes (`reactNodeType`) bzw. Kanten-Labels (`reactEdgeLabel`): ID und Flow. */
export interface ItemSlot {
  id: string;
  flow: Flow;
}

export const NodeSlot = createContext<ItemSlot | null>(null);
export const EdgeSlot = createContext<ItemSlot | null>(null);
