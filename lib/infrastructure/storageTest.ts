import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { describeS3Error, healthcheckKey, ownershipKey, sseParams, storageStatusAfterCheck, StorageInputError } from './storageConfigRules';
import { getStorageConfigRow, recordStorageCheck, type StorageConfigRow } from './storageConfigStore';
import type { CheckOutcome } from './databaseConfigStore';
import { nantaS3Credentials, s3ClientFor } from './s3Clients';
import { refreshStorageSnapshot } from './storageRouter';

// "Test storage" for an organization's S3 location — exactly what the app
// will do, with NANTA's principal:
//   1. customer bucket: read <prefix>.matrixiq-ownership and compare it with
//      this configuration's token (proves the customer controls the bucket
//      and meant it for THIS organization — the confused-deputy check);
//   2. write a health-check object with the configured encryption, and check
//      S3 applied it (SSE-KMS with the configured key, or SSE-S3);
//   3. read it back and compare;
//   4. delete it (a failure here is a warning: the app itself never deletes).
// Every request carries ExpectedBucketOwner when the account is known.

export type ClientFor = (region: string) => Pick<S3Client, 'send'>;

const keyIdOf = (arn: string | undefined | null) => (arn ? arn.split('/').pop() : undefined);

export async function testStorageLocation(row: StorageConfigRow, clientFor: ClientFor = s3ClientFor): Promise<CheckOutcome> {
  const started = Date.now();
  const fail = (message: string): CheckOutcome => ({ ok: false, latencyMs: Date.now() - started, serverVersion: null, tls: true, schemaVersion: null, message });
  if (row.mode === 'shared' || !row.bucket || !row.region) return fail('Shared storage has nothing to test.');
  if (clientFor === s3ClientFor && !nantaS3Credentials()) return fail("NANTA's S3 credentials are not set on this server (AWS_S3_ACCESS_KEY_ID / AWS_S3_SECRET_ACCESS_KEY).");

  const client = clientFor(row.region);
  const owner = row.expected_bucket_owner ? { ExpectedBucketOwner: row.expected_bucket_owner } : {};
  const warnings: string[] = [];
  try {
    if (row.mode === 'customer_s3') {
      let text = '';
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: row.bucket, Key: ownershipKey(row.prefix), ...owner }));
        text = (await res.Body?.transformToString())?.trim() ?? '';
      } catch (error) {
        const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
        if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) {
          return fail(`The ownership file ${ownershipKey(row.prefix)} is missing from the bucket.`);
        }
        throw error;
      }
      if (text !== row.ownership_token) return fail('The ownership file does not contain this organization’s token.');
    }

    const key = healthcheckKey(row.prefix, randomUUID());
    const body = `matrixiq storage check ${new Date().toISOString()}`;
    const put = await client.send(new PutObjectCommand({ Bucket: row.bucket, Key: key, Body: body, ContentType: 'text/plain', ...sseParams(row.kms_key_arn), ...owner }));
    if (row.kms_key_arn) {
      if (put.ServerSideEncryption !== 'aws:kms') return fail('S3 did not encrypt the object with KMS.');
      const wanted = row.kms_key_arn.includes(':key/') ? keyIdOf(row.kms_key_arn) : null;
      if (wanted && keyIdOf(put.SSEKMSKeyId) !== wanted) return fail('S3 encrypted the object with a different KMS key than configured.');
    } else if (put.ServerSideEncryption && put.ServerSideEncryption !== 'AES256' && put.ServerSideEncryption !== 'aws:kms') {
      warnings.push(`Unexpected encryption ${put.ServerSideEncryption}.`);
    }
    const got = await client.send(new GetObjectCommand({ Bucket: row.bucket, Key: key, ...owner }));
    if ((await got.Body?.transformToString()) !== body) return fail('The object read back did not match what was written.');
    try {
      await client.send(new DeleteObjectCommand({ Bucket: row.bucket, Key: key, ...owner }));
    } catch {
      warnings.push(`Could not delete the health-check object ${key} (s3:DeleteObject not granted).`);
    }
    return {
      ok: true,
      latencyMs: Date.now() - started,
      serverVersion: null,
      tls: true,
      schemaVersion: null,
      message: ['Write, read and encryption verified' + (row.mode === 'customer_s3' ? '; bucket ownership confirmed.' : '.'), ...warnings].join(' ')
    };
  } catch (error) {
    return fail(describeS3Error(error, row.region));
  }
}

/** Tests the organization's saved storage configuration and records the result. */
export async function runStorageCheck(orgId: string, by: string, clientFor?: ClientFor): Promise<CheckOutcome> {
  const row = await getStorageConfigRow(orgId);
  if (!row || row.mode === 'shared') throw new StorageInputError('Save a dedicated storage configuration first.');
  const outcome = await testStorageLocation(row, clientFor);
  await recordStorageCheck(orgId, row.version, outcome, storageStatusAfterCheck(row.status, outcome.ok), by);
  await refreshStorageSnapshot().catch(() => undefined);
  return outcome;
}
