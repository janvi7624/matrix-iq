import { S3Client } from '@aws-sdk/client-s3';

// S3 clients for per-organization buckets (docs/enterprise-saas-audit.md §13),
// signed with NANTA's own S3 principal — the same credentials the shared S3
// backend uses (AWS_S3_ACCESS_KEY_ID / AWS_S3_SECRET_ACCESS_KEY, or the
// AWS_* fallbacks). A customer grants that principal access to one prefix of
// their bucket through the bucket policy; no customer credential is ever
// stored. The endpoint is always the SDK's regional AWS endpoint (no custom
// endpoints: nothing here can be pointed at an arbitrary host).

export function nantaS3Credentials(env: Record<string, string | undefined> = process.env): { accessKeyId: string; secretAccessKey: string } | null {
  const accessKeyId = env.AWS_S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID || '';
  const secretAccessKey = env.AWS_S3_SECRET_ACCESS_KEY || env.AWS_SECRET_ACCESS_KEY || '';
  return accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : null;
}

/** The IAM principal ARN to put in a customer's bucket policy (display only). */
export function nantaS3PrincipalArn(env: Record<string, string | undefined> = process.env): string | null {
  const arn = (env.AWS_S3_PRINCIPAL_ARN || '').trim();
  return /^arn:aws(-[a-z]+)?:iam::\d{12}:(user|role)\/[A-Za-z0-9+=,.@_/-]+$/.test(arn) ? arn : null;
}

const clients = new Map<string, S3Client>();

/** One client per region, created on first use. Throws when NANTA's credentials are not configured. */
export function s3ClientFor(region: string): S3Client {
  let client = clients.get(region);
  if (!client) {
    const credentials = nantaS3Credentials();
    if (!credentials) throw new Error("NANTA's S3 credentials (AWS_S3_ACCESS_KEY_ID / AWS_S3_SECRET_ACCESS_KEY) are not set on this server.");
    client = new S3Client({ region, credentials, followRegionRedirects: false });
    clients.set(region, client);
  }
  return client;
}
