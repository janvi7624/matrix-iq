export type CspMode = 'report-only' | 'enforce' | 'off';
export function cspMode(env: Record<string, string | undefined>): CspMode;
export function cspHeaders(env: Record<string, string | undefined>): { key: string; value: string }[];
export const BASELINE: string[];
export function scriptNonceEnabled(env: Record<string, string | undefined>): boolean;
export function nonceCspHeader(env: Record<string, string | undefined>, nonce: string): { key: string; value: string } | null;
