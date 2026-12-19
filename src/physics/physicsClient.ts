import type { SimRequest, SimResult } from './types';

interface Pending {
  resolve: (r: SimResult) => void;
  reject: (e: Error) => void;
}

export class PhysicsClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./physicsWorker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: SimResult; error?: string }>) => {
      const { id, ok, result, error } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok && result) {
        entry.resolve(result);
      } else {
        entry.reject(new Error(error ?? 'Physics worker error'));
      }
    };
    this.worker.onerror = (event) => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error(event.message || 'Physics worker crashed'));
      }
      this.pending.clear();
    };
  }

  simulate(req: SimRequest): Promise<SimResult> {
    const id = this.nextId++;
    return new Promise<SimResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type: 'simulate', payload: req });
    });
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
