import type { Server } from 'node:http';
export interface Answer {
  path: string;
  status: number;
  bytes: number;
}
export function headersFor(config: unknown, path: string): Record<string, string>;
export function serve(o?: { dir?: string; port?: number; log?: (a: Answer) => void }): Promise<Server>;
