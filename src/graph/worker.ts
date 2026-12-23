/** Dedicated worker that owns the engine. OPFS file handles exist only here, and nothing here can stall a frame. */
import wasmUrl from '@relate/relate-wasm/relate_bg.wasm?url';
import { isWasmTrap } from '@relate/relate-wasm/trap.js';
import { Engine } from './engine.ts';
import type { Req, Res } from './protocol.ts';

const engine = new Engine(wasmUrl);
const post = (m: Res) => (self as unknown as Worker).postMessage(m);

async function handle(m: Req): Promise<unknown> {
  switch (m.op) {
    case 'open':
      return engine.open(m.name, m.mode, m.timeoutMs);
    case 'run':
      return engine.run(m.step, m.readOnly);
    case 'tx':
      return engine.tx(m.steps);
    case 'close':
      return engine.close();
    case 'mem':
      return engine.memoryBytes;
  }
}

// One at a time, in order: a request that arrives while the store is opening waits for it.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<Req>) => {
  const m = ev.data;
  queue = queue.then(async () => {
    try {
      post({ id: m.id, ok: true, result: await handle(m) });
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      post({
        id: m.id,
        ok: false,
        message: err.message,
        trap: isWasmTrap(err),
        locked: err.name === 'RelateLocked' || /storage locked/.test(err.message),
      });
    }
  });
};
post({ id: 0, ok: true, result: 'hello' });
