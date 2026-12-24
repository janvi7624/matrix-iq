export function sharedSslOptions(
  env: Record<string, string | undefined>,
  url: string
): { mode: 'disable' | 'require' | 'verify-full'; ssl: false | { require: true; rejectUnauthorized: boolean; servername?: string; ca?: string } };
