export function faults(dir: string, source?: string): string[];
export function weigh(dir: string): {
  files: number;
  disk: number;
  code: number;
  engine: number;
  parts: Record<string, number>;
  holes: Record<string, number>;
};
