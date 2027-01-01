/**
 * Plugin `edge-traffic` (FL-114): bewegte Punkte auf Kanten. Je Kante eine Rate (Ereignisse je Sekunde), dazu einzelne
 * Impulse. Reiner Laufzeitzustand: keine Changes, kein Undo, nicht in FlowJSON, nicht im Export.
 *
 *   const traffic = edgeTraffic();
 *   createFlow(el, { plugins: [traffic] });
 *   traffic.setRates({ e1: 4, e2: 0.5 }); // laufend, z. B. alle paar Sekunden
 *   traffic.pulse('e1');                  // ein Punkt fuer ein einzelnes Ereignis
 *
 * - Zeichnung: je Kante mit Punkten ein Pfad in der Edge-Gruppe mit demselben `d`; die Punkte sind Striche der Laenge 0
 *   mit runden Enden (`stroke-dasharray`). Pan, Zoom, Zustand und Culling der Kante gelten damit von selbst.
 * - Eine rAF-Schleife fuer alle Kanten. Sie steht, wenn nichts zu bewegen ist, im verborgenen Tab, bei LOD `far` und
 *   bei `prefers-reduced-motion: reduce`.
 * - Deckel: Ueber `maxPerEdge` bzw. `maxDots` entstehen Punkte gleichmaessig seltener, nie mehr.
 */

import { effect, untracked } from '@preact/signals-core';
import { setClass, svg } from '../../render/dom.ts';
import type { FlowPlugin } from '../../types.ts';

export interface EdgeTrafficOptions {
  /** Geschwindigkeit in Flow-Pixeln je Sekunde. Default 90. */
  speed?: number;
  /** Hoechstzahl gleichzeitiger Punkte je Kante. Default 12. */
  maxPerEdge?: number;
  /** Hoechstzahl gleichzeitiger Punkte im ganzen Flow. Default 600. */
  maxDots?: number;
}

export type EdgeRates = Readonly<Record<string, number>> | ReadonlyMap<string, number>;

export interface EdgeTrafficApi {
  /** Rate einer Kante in Ereignissen je Sekunde; `0` (auch negativ oder keine Zahl) haelt sie an. */
  setRate(id: string, rate: number): void;
  /** Mehrere Raten in einem Schritt; mit `replace` fallen alle nicht genannten Kanten auf 0. */
  setRates(rates: EdgeRates, opts?: { replace?: boolean }): void;
  /** Gesetzte Rate (nicht gedeckelt), ohne Rate 0. */
  getRate(id: string): number;
  /**
   * Ein einzelner Punkt laeuft einmal ueber die Kante. `false`, wenn er nicht gezeigt wird: Kante nicht gezeichnet,
   * Deckel erreicht, Tab verborgen oder reduzierte Bewegung.
   */
  pulse(id: string): boolean;
  /** Alle Raten auf 0, alle Punkte und Impulse weg. */
  clear(): void;
}

export interface EdgeTrafficPlugin extends FlowPlugin, EdgeTrafficApi {}

interface Dot {
  /** Anteil des Wegs, 0..1; so bleibt der Punkt beim Verschieben eines Nodes an seiner Stelle. */
  t: number;
  pulse: boolean;
}

interface Entry {
  rate: number;
  /** Angebrochenes Ereignis, 0..1. */
  acc: number;
  /** Aelteste zuerst, also nach `t` absteigend. */
  dots: Dot[];
  d: string;
  len: number;
  want: number;
  el?: SVGPathElement;
}

/** Laengster Zeitschritt in s: nach einer Stockung springen die Punkte nicht. */
const MAX_STEP = 0.1;

const positive = (v: number | undefined, fallback: number): number =>
  v !== undefined && Number.isFinite(v) && v > 0 ? v : fallback;
const round = (v: number): number => Math.round(v * 10) / 10;

/** Legt das Plugin an. Ein Plugin-Objekt gehoert zu einem Flow; Raten duerfen schon vor `createFlow` gesetzt werden. */
export function edgeTraffic(options: EdgeTrafficOptions = {}): EdgeTrafficPlugin {
  const speed = positive(options.speed, 90);
  const maxPerEdge = Math.ceil(positive(options.maxPerEdge, 12));
  const maxDots = Math.ceil(positive(options.maxDots, 600));
  /** Kanten mit Rate oder laufenden Punkten. */
  const entries = new Map<string, Entry>();
  let wake = (): void => {};
  let canPulse = (_id: string): boolean => false;
  /** Punkte im Flow, je Frame neu gezaehlt. */
  let total = 0;

  const entry = (id: string): Entry => {
    let e = entries.get(id);
    if (!e) {
      // Zufaellige Phase: gleiche Raten laufen nicht im Gleichschritt.
      e = { rate: 0, acc: Math.random(), dots: [], d: '', len: 0, want: 0 };
      entries.set(id, e);
    }
    return e;
  };
  const wipe = (e: Entry): void => {
    e.dots = [];
    e.el?.remove();
  };
  const assign = (id: string, value: number): void => {
    const rate = positive(value, 0);
    if (rate > 0) entry(id).rate = rate;
    else {
      const e = entries.get(id);
      if (!e) return;
      e.rate = 0;
      e.dots = e.dots.filter((p) => p.pulse);
      if (e.dots.length === 0) {
        wipe(e);
        entries.delete(id);
      }
    }
  };

  return {
    name: 'edge-traffic',
    setRate(id, rate) {
      assign(id, rate);
      wake();
    },
    setRates(rates, opts) {
      const next = rates instanceof Map ? rates : new Map(Object.entries(rates));
      if (opts?.replace) for (const id of [...entries.keys()]) if (!next.has(id)) assign(id, 0);
      for (const [id, rate] of next) assign(id, rate);
      wake();
    },
    getRate: (id) => entries.get(id)?.rate ?? 0,
    pulse(id) {
      if (!canPulse(id) || total >= maxDots) return false;
      if ((entries.get(id)?.dots.length ?? 0) >= maxPerEdge) return false;
      entry(id).dots.push({ t: 0, pulse: true });
      total++;
      wake();
      return true;
    },
    clear() {
      for (const e of entries.values()) wipe(e);
      entries.clear();
      total = 0;
    },

    install(flow, ctx) {
      const { store, layers, culling } = ctx;
      const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      /** Gezeichnete Kanten; das Culling nimmt sie aus dem DOM und haengt sie wieder ein. */
      const groups = new Map<string, SVGGElement>();
      /** Nur zum Messen, nie im Dokument. */
      const ruler = svg('path');
      let raf = 0;
      let last = 0;

      const still = (): boolean =>
        document.hidden || media?.matches === true || culling.suppress.peek();

      const draw = (e: Entry, g: SVGGElement): void => {
        const first = e.dots[e.dots.length - 1];
        if (!first) {
          e.el?.remove();
          return;
        }
        e.el ??= svg('path', { class: 'flowit-edge-traffic' });
        const { el, len } = e;
        if (el.getAttribute('d') !== e.d) el.setAttribute('d', e.d);
        // Vom juengsten zum aeltesten Punkt: Strich der Laenge 0, dann Luecke bis zum naechsten; die letzte Luecke ist
        // laenger als der Pfad, damit sich das Muster darin nicht wiederholt.
        let dashes = '';
        for (let i = e.dots.length - 1; i >= 0; i--) {
          const gap = i > 0 ? ((e.dots[i - 1] as Dot).t - (e.dots[i] as Dot).t) * len : len + 99;
          dashes += `0 ${round(Math.max(0, gap))} `;
        }
        el.setAttribute('stroke-dasharray', dashes.trimEnd());
        el.setAttribute('stroke-dashoffset', String(-round(first.t * len)));
        if (el.parentNode !== g) {
          // Ab dem ersten Punkt eine eigene Ebene fuer die Kanten: sonst malt jeder Frame auch alle Nodes neu.
          setClass(layers.edges, 'is-traffic', true);
          g.append(el);
        }
      };

      const frame = (now: number): void => {
        raf = 0;
        const dt = last ? Math.min(Math.max(0, now - last) / 1000, MAX_STEP) : 0;
        last = now;
        const shown: [string, Entry, SVGGElement][] = [];
        let drawn = false;
        let sum = 0;
        total = 0;
        // Erst alles messen, dann schreiben: sonst erzwaenge jede Messung ein eigenes Layout.
        for (const [id, e] of entries) {
          const g = groups.get(id);
          if (g) drawn = true;
          const d = g && store.edges.get(id)?.path.peek()?.d;
          if (g && d && d !== e.d) {
            ruler.setAttribute('d', d);
            e.len = ruler.getTotalLength();
            e.d = d;
          }
          if (!g || !d || !(e.len > 0)) {
            wipe(e);
            if (e.rate === 0) entries.delete(id);
            continue;
          }
          const step = (speed * dt) / e.len;
          for (const p of e.dots) p.t += step;
          while (e.dots[0] && e.dots[0].t >= 1) e.dots.shift();
          total += e.dots.length;
          e.want = Math.min((e.rate * e.len) / speed, maxPerEdge);
          sum += e.want;
          shown.push([id, e, g]);
        }
        const scale = sum > maxDots ? maxDots / sum : 1;
        for (const [id, e, g] of shown) {
          if (e.rate > 0) {
            const perLength = e.want * scale;
            e.acc += (perLength * speed * dt) / e.len;
            while (e.acc >= 1) {
              e.acc -= 1;
              if (e.dots.length >= maxPerEdge || total >= maxDots) continue;
              e.dots.push({ t: Math.min(e.acc / perLength, 1), pulse: false });
              total++;
            }
          }
          draw(e, g);
          if (e.rate === 0 && e.dots.length === 0) entries.delete(id);
        }
        if (drawn && entries.size > 0) raf = requestAnimationFrame(frame);
      };

      const halt = (): void => {
        cancelAnimationFrame(raf);
        raf = 0;
      };
      wake = () => {
        if (raf || entries.size === 0 || still()) return;
        last = 0;
        raf = requestAnimationFrame(frame);
      };

      const track = (records: MutationRecord[]): void => {
        for (const r of records) {
          for (const n of r.removedNodes) {
            const id = (n as Element).getAttribute?.('data-id');
            if (id && groups.get(id) === n) groups.delete(id);
          }
          for (const n of r.addedNodes) {
            const id = (n as Element).getAttribute?.('data-id');
            if (id) groups.set(id, n as SVGGElement);
          }
        }
        wake();
      };
      const observer = new MutationObserver(track);
      observer.observe(layers.edges, { childList: true });
      for (const g of layers.edges.querySelectorAll<SVGGElement>(':scope > .flowit-edge'))
        groups.set(g.getAttribute('data-id') ?? '', g);

      canPulse = (id) => {
        track(observer.takeRecords());
        return groups.has(id) && !still();
      };

      // Verborgener Tab: anhalten, danach an derselben Stelle weiter.
      const onVisibility = (): void => (document.hidden ? halt() : wake());
      // Reduzierte Bewegung und LOD `far`: auch stehende Punkte weg.
      const onStill = (): void => {
        if (!still()) {
          wake();
          return;
        }
        halt();
        total = 0;
        for (const e of entries.values()) wipe(e);
      };
      document.addEventListener('visibilitychange', onVisibility);
      media?.addEventListener('change', onStill);
      const offSuppress = effect(() => {
        culling.suppress.value;
        untracked(onStill);
      });
      // Entfernte Kanten vergessen; dieselbe ID im selben ChangeSet (`fromJSON`) behaelt ihre Rate.
      const offChanges = flow.on('changes', (set) => {
        for (const c of set.changes)
          if (c.type === 'edge.remove' && !store.edges.has(c.id)) entries.delete(c.id);
      });
      wake();

      return () => {
        halt();
        observer.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        media?.removeEventListener('change', onStill);
        offSuppress();
        offChanges();
        for (const e of entries.values()) wipe(e);
        setClass(layers.edges, 'is-traffic', false);
        total = 0;
        wake = () => {};
        canPulse = () => false;
      };
    },
  };
}
