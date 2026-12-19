/// <reference types="vite/client" />

declare module '@mind-vm/flowit/css';

interface ImportMetaEnv {
  /** Anderer Server als der eigene Origin (z. B. http://localhost:8788, dann mit -allow-origin am Server). */
  readonly VITE_FLOWIT_API?: string;
}
