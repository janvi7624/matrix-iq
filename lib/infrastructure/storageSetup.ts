import { getStorageConfig, type StorageConfigView } from './storageConfigStore';
import { listHealthChecks, type HealthCheck } from './databaseConfigStore';
import { bucketPolicy } from './storageConfigRules';
import { nantaS3Credentials, nantaS3PrincipalArn } from './s3Clients';
import { orgStorageRoutingEnabled } from './storageRouter';

// Everything the storage setup screen shows for one organization. Never
// includes a credential: only whether NANTA's S3 keys are configured.

export interface StorageSetup {
  config: StorageConfigView;
  checks: HealthCheck[];
  routingEnabled: boolean;
  credentialsConfigured: boolean;
  principalArn: string | null;
  policy: { bucketPolicy: string; kmsKeyPolicyStatement: string | null } | null;
}

export async function storageSetup(orgId: string): Promise<StorageSetup> {
  const [config, checks] = await Promise.all([getStorageConfig(orgId), listHealthChecks(orgId, 20, 'storage')]);
  const principalArn = nantaS3PrincipalArn();
  return {
    config,
    checks,
    routingEnabled: orgStorageRoutingEnabled(),
    credentialsConfigured: !!nantaS3Credentials(),
    principalArn,
    policy:
      config.mode !== 'shared' && config.bucket && principalArn
        ? bucketPolicy({ bucket: config.bucket, prefix: config.prefix, orgId, principalArn, kmsKeyArn: config.kmsKeyArn })
        : null
  };
}
