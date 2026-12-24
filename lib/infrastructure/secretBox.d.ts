export type SecretRefKind = 'env' | 'local' | 'vault' | 'aws-sm';
export interface SecretBoxSealed {
  iv: string;
  tag: string;
  ciphertext: string;
  keyId: string;
}
export function parseSecretRef(ref: unknown): { kind: SecretRefKind; id: string } | null;
export function localSecretsAllowed(env?: Record<string, string | undefined>): boolean;
export function localKey(env?: Record<string, string | undefined>): Buffer;
export function keyId(key: Buffer): string;
export function seal(plaintext: string, key: Buffer, aad: string): SecretBoxSealed;
export function open(box: SecretBoxSealed, key: Buffer, aad: string): string;
export function vaultKeys(env?: Record<string, string | undefined>): Buffer[];
export function vaultConfigured(env?: Record<string, string | undefined>): boolean;
export function vaultAad(id: string, orgId: string, purpose: string): string;
export function vaultSeal(plaintext: string, env: Record<string, string | undefined> | undefined, id: string, orgId: string, purpose: string): SecretBoxSealed;
export function vaultOpen(box: SecretBoxSealed, env: Record<string, string | undefined> | undefined, id: string, orgId: string, purpose: string): string;
