export function parseEnv(text: string): Record<string, string>;
export function resolveDatabaseUrl(env: Record<string, string | undefined>): string;
export function applyMigrations(o: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, string>> }>; dir: string; log?: (m: string) => void }): Promise<{ applied: string[]; skipped: string[] }>;
export interface Check { name: string; status: 'ok' | 'warn' | 'fail'; detail: string; hint?: string }
export function diagnose(o: { url?: string; key?: string; fetchFn?: (url: string, init?: unknown) => Promise<{ status: number; json(): Promise<unknown> }> }): Promise<Check[]>;
