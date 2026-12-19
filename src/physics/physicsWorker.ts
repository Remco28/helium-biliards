/// <reference lib="webworker" />
import init, { simulate_shot_json } from '../wasm/helium_physics_wasm.js';
import type { SimRequest, SimResult } from './types';

let readyPromise: Promise<void> | null = null;

function ensureInit(): Promise<void> {
  if (!readyPromise) {
    readyPromise = init().then(() => undefined);
  }
  return readyPromise;
}

interface WorkerRequest {
  id: number;
  type: 'simulate';
  payload: SimRequest;
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: SimResult;
  error?: string;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, type, payload } = event.data;
  if (type !== 'simulate') return;
  try {
    await ensureInit();
    const raw = simulate_shot_json(JSON.stringify(payload));
    const result = JSON.parse(raw) as SimResult;
    const msg: WorkerResponse = { id, ok: true, result };
    self.postMessage(msg);
  } catch (err) {
    const msg: WorkerResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};
