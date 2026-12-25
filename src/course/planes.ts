/** Decoders for the pipeline's gzip + delta formats. Work in browsers and in Node 22. */

export async function gunzip(buf: ArrayBuffer): Promise<Uint8Array<ArrayBuffer>> {
  const head = new Uint8Array(buf, 0, 2);
  // Some hosts add Content-Encoding: gzip to these files, and fetch() has then already unpacked them.
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(buf);
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** `count` planes of n*n bytes, each row delta coded. */
export async function planes8(
  buf: ArrayBuffer,
  n: number,
  count: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const b = await gunzip(buf);
  if (b.length !== n * n * count) throw new Error(`planes8: ${b.length} bytes, expected ${count} x ${n}^2`);
  for (let r = 0; r < b.length; r += n) for (let i = r + 1; i < r + n; i++) b[i] = b[i]! + b[i - 1]!;
  return Array.from({ length: count }, (_, k) => b.subarray(k * n * n, (k + 1) * n * n));
}

/** n*n uint16 posts: low bytes then high bytes, rows delta coded, first column delta coded downwards. */
export async function height16(buf: ArrayBuffer, n: number): Promise<Uint16Array<ArrayBuffer>> {
  const b = await gunzip(buf);
  const m = n * n;
  if (b.length !== m * 2) throw new Error(`height16: ${b.length} bytes, expected 2 x ${n}^2`);
  const v = new Uint16Array(m);
  for (let r = 0, i = 0; r < n; r++) {
    let left = r ? v[(r - 1) * n]! : 0;
    for (let c = 0; c < n; c++, i++) v[i] = left = (left + (b[i]! | (b[i + m]! << 8))) & 0xffff;
  }
  return v;
}

/** Interleave up to 4 planes as RGBA8 for a texture upload. Missing planes are 255. */
export function interleave(p: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const n = p[0]!.length;
  const out = new Uint8Array(n * 4).fill(255);
  p.forEach((q, k) => {
    for (let i = 0, j = k; i < n; i++, j += 4) out[j] = q[i]!;
  });
  return out;
}
