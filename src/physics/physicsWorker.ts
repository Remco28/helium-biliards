/// <reference lib="webworker" />
import init, {
  simulate_shot_json,
  solve_position_json,
  solve_shot_json,
  solve_wall_shot_json,
} from '../wasm/helium_physics_wasm.js';

let readyPromise: Promise<void> | null = null;

function ensureInit(): Promise<void> {
  if (!readyPromise) {
    readyPromise = init().then(() => undefined);
  }
  return readyPromise;
}

interface WorkerRequest {
  id: number;
  type: 'simulate' | 'solve_shot' | 'solve_wall' | 'solve_position';
  payload: unknown;
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, type, payload } = event.data;
  try {
    await ensureInit();
    const json = JSON.stringify(payload);
    let raw: string;
    if (type === 'simulate') raw = simulate_shot_json(json);
    else if (type === 'solve_shot') raw = solve_shot_json(json);
    else if (type === 'solve_wall') raw = solve_wall_shot_json(json);
    else if (type === 'solve_position') raw = solve_position_json(json);
    else throw new Error(`Unknown worker task: ${type}`);
    const msg: WorkerResponse = { id, ok: true, result: JSON.parse(raw) };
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
