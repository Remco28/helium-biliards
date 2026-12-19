import type {
  PositionCalcRequest,
  PositionOptionResult,
  ShotCalcRequest,
  ShotCalcResult,
  SimRequest,
  SimResult,
  WallCalcRequest,
  WallCalcResult,
} from './types';

interface Pending {
  resolve: (r: unknown) => void;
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
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const { id, ok, result, error } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error ?? 'Physics worker error'));
    };
    this.worker.onerror = (event) => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error(event.message || 'Physics worker crashed'));
      }
      this.pending.clear();
    };
  }

  private call<T>(type: 'simulate' | 'solve_shot' | 'solve_wall' | 'solve_position', payload: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (r) => resolve(r as T), reject });
      this.worker.postMessage({ id, type, payload });
    });
  }

  simulate(req: SimRequest): Promise<SimResult> {
    return this.call<SimResult>('simulate', req);
  }

  solveShot(req: ShotCalcRequest): Promise<ShotCalcResult> {
    return this.call<ShotCalcResult>('solve_shot', req);
  }

  solveWallShot(req: WallCalcRequest): Promise<WallCalcResult> {
    return this.call<WallCalcResult>('solve_wall', req);
  }

  solvePosition(req: PositionCalcRequest): Promise<PositionOptionResult[]> {
    return this.call<PositionOptionResult[]>('solve_position', req);
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
