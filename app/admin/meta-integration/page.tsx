'use client';

import { useEffect, useState } from 'react';
import { MetaAssignmentMode, MetaCampaignRoute, MetaIntegrationConfigRecord } from '@/lib/types';
import { Check, CheckCircle2, Copy, Plus, RefreshCw, XCircle } from 'lucide-react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import { SkeletonForm, SkeletonText } from '@/components/ui/Skeleton';
import styles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import { useToast } from '@/components/ui/ToastProvider';
import pageStyles from './metaIntegrationPage.module.css';
import { fetchCached } from '@/lib/fetchCached';
import Select from '@/components/ui/Select';

interface CredentialStatus {
  appId: boolean;
  appSecret: boolean;
  verifyToken: boolean;
  pageId: boolean;
  pageAccessToken: boolean;
}

interface LiteUser {
  id: string;
  username: string;
  name: string;
}

interface LiteDepartment {
  id: string;
  name: string;
}

interface ConnectionCheck {
  label: string;
  ok: boolean;
  detail: string;
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

function StatusBadge({ ok, label, fail = false }: { ok: boolean; label: string; fail?: boolean }) {
  return (
    <span
      className={`${pageStyles.statusBadge} ${ok ? pageStyles.statusBadgeOn : fail ? pageStyles.statusBadgeFail : pageStyles.statusBadgeOff}`}
    >
      {label}
    </span>
  );
}

export default function MetaIntegrationPage() {
  const toast = useToast();
  const [config, setConfig] = useState<MetaIntegrationConfigRecord | null>(null);
  const [credentials, setCredentials] = useState<CredentialStatus | null>(null);
  const [status, setStatus] = useState('Loading...');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; checks: ConnectionCheck[] } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ total: number; processed: number; skipped: number; failed: number } | null>(null);
  const [users, setUsers] = useState<LiteUser[]>([]);
  const [departments, setDepartments] = useState<LiteDepartment[]>([]);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [copied, setCopied] = useState(false);

  // Local editable copies of the assignment fields — saved together via one
  // "Save Assignment Rules" action, same pattern as Application Settings.
  const [assignmentMode, setAssignmentMode] = useState<MetaAssignmentMode>('fixed');
  const [defaultDepartmentId, setDefaultDepartmentId] = useState('');
  const [defaultOwnerId, setDefaultOwnerId] = useState('');
  const [roundRobinPool, setRoundRobinPool] = useState<string[]>([]);
  const [campaignRows, setCampaignRows] = useState<{ campaignId: string; ownerId: string }[]>([]);

  useEffect(() => {
    setWebhookUrl(`${window.location.origin}/api/integrations/meta/webhook`);
    fetchCached('/api/users/lite').then(setUsers).catch(() => setUsers([]));
    fetchCached('/api/departments').then(setDepartments).catch(() => setDepartments([]));
  }, []);

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch('/api/admin/meta-integration');
      if (!response.ok) throw new Error(String(response.status));
      const data: { config: MetaIntegrationConfigRecord; credentials: CredentialStatus } = await response.json();
      setConfig(data.config);
      setCredentials(data.credentials);
      setAssignmentMode(data.config.assignmentMode);
      setDefaultDepartmentId(data.config.defaultDepartmentId);
      setDefaultOwnerId(data.config.defaultOwnerId);
      setRoundRobinPool(data.config.roundRobinPool);
      setCampaignRows(Object.entries(data.config.campaignRoutingMap).map(([campaignId, route]) => ({ campaignId, ownerId: (route as MetaCampaignRoute).ownerId || '' })));
      setStatus('');
    } catch {
      setStatus('Could not load Meta integration settings. Refresh to try again.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSaveAssignment() {
    setSaving(true);
    try {
      const campaignRoutingMap: Record<string, MetaCampaignRoute> = {};
      for (const row of campaignRows) {
        if (row.campaignId.trim()) campaignRoutingMap[row.campaignId.trim()] = { ownerId: row.ownerId || undefined };
      }
      const response = await fetch('/api/admin/meta-integration', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignmentMode, defaultDepartmentId, defaultOwnerId, roundRobinPool, campaignRoutingMap })
      });
      if (!response.ok) throw new Error(String(response.status));
      const data: { config: MetaIntegrationConfigRecord } = await response.json();
      setConfig(data.config);
      toast.success('Assignment rules saved.');
    } catch {
      toast.error('Could not save assignment rules.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/admin/meta-integration/test-connection', { method: 'POST' });
      const data = await response.json();
      setTestResult(data);
      await load();
    } catch {
      toast.error('Connection test failed to run.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSyncNow() {
    setSyncing(true);
    setSyncResult(null);
    try {
      const response = await fetch('/api/admin/meta-integration/sync', { method: 'POST' });
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json();
      setSyncResult(data);
      toast.success(`Sync complete — ${data.processed} imported/merged, ${data.skipped} already up to date, ${data.failed} failed.`);
      await load();
    } catch {
      toast.error('Sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleCopyWebhook() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy — select the URL and copy it manually.');
    }
  }

  function toggleRoundRobinUser(userId: string) {
    setRoundRobinPool((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));
  }

  const isConnected = credentials && Object.values(credentials).every(Boolean) && config?.webhookVerified;

  return (
    <AppShell title="Meta Lead Integration" subtitle="Administration › connect Facebook &amp; Instagram Lead Ads to Lead Capture / Inquiry.">
      {!config && status === 'Loading...' ? (
        <>
          <div className={calcStyles.sectionPanel}><SkeletonText lines={4} /></div>
          <div className={calcStyles.sectionPanel}><SkeletonForm fields={4} /></div>
        </>
      ) : (
        <div className={styles.status}>{status === 'Loading...' ? '' : status}</div>
      )}
      {config && credentials && (
        <>
          <h2 className={`${calcStyles.h2} ${calcStyles.h2Flush}`}>Connection Status</h2>
          <div className={calcStyles.sectionPanel}>
            <div className={pageStyles.panelHeader}>
              <div className={pageStyles.connectionRow}>
                <StatusBadge ok={Boolean(isConnected)} label={isConnected ? 'Connected' : 'Not Connected'} />
                <span className={pageStyles.credentialNote}>
                  Credentials are read from server environment variables only — never stored in the database, never shown here.
                </span>
              </div>
              <CommonButton variant="primary" loading={testing} loadingLabel="Testing…" onClick={handleTestConnection}>
                Test Connection
              </CommonButton>
            </div>
            <div className={pageStyles.credentialsGrid}>
              {([
                ['META_APP_ID', credentials.appId],
                ['META_APP_SECRET', credentials.appSecret],
                ['META_VERIFY_TOKEN', credentials.verifyToken],
                ['META_PAGE_ID', credentials.pageId],
                ['META_PAGE_ACCESS_TOKEN', credentials.pageAccessToken]
              ] as [string, boolean][]).map(([label, ok]) => (
                <div key={label} className={`${pageStyles.credentialCard} ${ok ? pageStyles.credentialCardOk : pageStyles.credentialCardMissing}`}>
                  <span className={pageStyles.credentialIcon} aria-hidden="true">{ok ? <CheckCircle2 /> : <XCircle />}</span>
                  <span className={pageStyles.credentialText}>
                    <span className={pageStyles.monoText} title={label}>{label}</span>
                    <span className={pageStyles.credentialState}>{ok ? 'Configured' : 'Not configured'}</span>
                  </span>
                </div>
              ))}
            </div>
            {testResult && (
              <div className={pageStyles.testResultsList}>
                {testResult.checks.map((c) => (
                  <div key={c.label} className={pageStyles.testResultRow}>
                    <span className={`${pageStyles.testCheckIcon} ${c.ok ? pageStyles.testCheckOk : pageStyles.testCheckFail}`}>{c.ok ? '✓' : '✗'}</span>
                    <span><strong>{c.label}</strong> — {c.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <h2 className={calcStyles.h2}>Webhook Health</h2>
          <div className={calcStyles.sectionPanel}>
            <div className={`${calcStyles.field} ${calcStyles.mb12}`}>
              <label className={calcStyles.label}>Webhook URL — paste this into Meta Developer Console → Webhooks</label>
              <div className={pageStyles.urlRow}>
                <input className={`${calcStyles.formControl} ${pageStyles.urlInput}`} value={webhookUrl} readOnly onFocus={(e) => e.target.select()} />
                <CommonButton variant="secondary" leadingIcon={copied ? <Check /> : <Copy />} onClick={handleCopyWebhook}>
                  {copied ? 'Copied' : 'Copy'}
                </CommonButton>
              </div>
            </div>
            <div className={pageStyles.webhookGrid}>
              <div className={pageStyles.statTile}>
                <div className={pageStyles.webhookFieldLabel}>Webhook Status</div>
                <StatusBadge ok={config.webhookVerified} label={config.webhookVerified ? 'Verified' : 'Not Verified'} />
              </div>
              <div className={pageStyles.statTile}>
                <div className={pageStyles.webhookFieldLabel}>Last Webhook Received</div>
                <div className={pageStyles.statValue}>{formatDateTime(config.lastWebhookReceivedAt)}</div>
              </div>
              <div className={pageStyles.statTile}>
                <div className={pageStyles.webhookFieldLabel}>Last Connection Test</div>
                {config.lastConnectionTestAt ? (
                  <div className={pageStyles.statValueRow}>
                    <StatusBadge ok={config.lastConnectionTestOk === true} label={config.lastConnectionTestOk ? 'Passed' : 'Failed'} fail={!config.lastConnectionTestOk} />
                    <span className={pageStyles.statValue}>{formatDateTime(config.lastConnectionTestAt)}</span>
                  </div>
                ) : (
                  <div className={pageStyles.statValue}>—</div>
                )}
              </div>
            </div>
          </div>

          <h2 className={calcStyles.h2}>Assignment Rules</h2>
          <div className={calcStyles.sectionPanel}>
            <div className={`${calcStyles.field} ${pageStyles.assignModeField}`}>
              <label className={calcStyles.label}>Assignment mode</label>
              <Select value={assignmentMode} onChange={(e) => setAssignmentMode(e.target.value as MetaAssignmentMode)}>
                <option value="fixed">Fixed — all Meta leads go to one person</option>
                <option value="round_robin">Round-robin — rotate between selected Sales users</option>
                <option value="campaign">Campaign-based — route by Meta Campaign ID</option>
              </Select>
            </div>

            <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb12}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Default department</label>
                <Select value={defaultDepartmentId} onChange={(e) => setDefaultDepartmentId(e.target.value)}>
                  <option value="">— None —</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </Select>
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Default owner {assignmentMode === 'fixed' ? '(used for every Meta lead)' : '(fallback when no other rule matches)'}</label>
                <Select value={defaultOwnerId} onChange={(e) => setDefaultOwnerId(e.target.value)}>
                  <option value="">— Unassigned —</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.name || u.username} ({u.username})</option>
                  ))}
                </Select>
              </div>
            </div>

            {assignmentMode === 'round_robin' && (
              <div className={calcStyles.mb12}>
                <label className={calcStyles.label}>Round-robin pool — leads rotate through these people in order</label>
                <div className={pageStyles.poolWrap}>
                  {users.map((u) => (
                    <label key={u.id} className={`${pageStyles.poolChip} ${roundRobinPool.includes(u.id) ? pageStyles.poolChipSelected : ''}`}>
                      <input type="checkbox" checked={roundRobinPool.includes(u.id)} onChange={() => toggleRoundRobinUser(u.id)} />
                      {u.name || u.username}
                    </label>
                  ))}
                </div>
              </div>
            )}

            {assignmentMode === 'campaign' && (
              <div className={calcStyles.mb12}>
                <label className={calcStyles.label}>Campaign routing — map a Meta Campaign ID to an owner</label>
                <div className={`${styles.status} ${calcStyles.mb8}`}>
                  Use the numeric Campaign ID from Meta Ads Manager (visible in the lead&apos;s Meta Information panel once a lead has come through, or in Ads Manager itself) — not the campaign&apos;s display name. A campaign not listed here falls back to the default owner above.
                </div>
                {campaignRows.map((row, i) => (
                  <div key={i} className={pageStyles.campaignRow}>
                    <input
                      className={calcStyles.formControl}
                      placeholder="Meta Campaign ID"
                      value={row.campaignId}
                      onChange={(e) => setCampaignRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, campaignId: e.target.value } : r)))}
                    />
                    <Select
                      value={row.ownerId}
                      onChange={(e) => setCampaignRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ownerId: e.target.value } : r)))}
                    >
                      <option value="">— Select owner —</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>{u.name || u.username}</option>
                      ))}
                    </Select>
                    <CommonButton variant="destructive" size="sm" onClick={() => setCampaignRows((prev) => prev.filter((_, idx) => idx !== i))}>Remove</CommonButton>
                  </div>
                ))}
                <CommonButton variant="secondary" size="sm" leadingIcon={<Plus />} onClick={() => setCampaignRows((prev) => [...prev, { campaignId: '', ownerId: '' }])}>
                  Add campaign mapping
                </CommonButton>
              </div>
            )}

            <CommonButton variant="primary" loading={saving} loadingLabel="Saving…" onClick={handleSaveAssignment}>
              Save Assignment Rules
            </CommonButton>
          </div>

          <h2 className={calcStyles.h2}>Sync Meta Leads</h2>
          <div className={calcStyles.sectionPanel}>
            <div className={`${styles.status} ${calcStyles.mb10}`}>
              Recovery/backfill tool — re-processes any Meta lead events that failed or were never picked up (e.g. a temporary outage). Safe to run any time: already-imported leads are never duplicated.
            </div>
            <div className={pageStyles.syncBar}>
              <div className={pageStyles.statTile}>
                <div className={pageStyles.webhookFieldLabel}>Last Sync</div>
                <div className={pageStyles.statValue}>{formatDateTime(config.lastSuccessfulSyncAt)}</div>
              </div>
              <CommonButton variant="primary" leadingIcon={<RefreshCw />} loading={syncing} loadingLabel="Syncing…" onClick={handleSyncNow}>
                Sync Now
              </CommonButton>
            </div>
            {syncResult && (
              <div className={pageStyles.syncResultText}>
                {syncResult.total === 0 ? 'Nothing pending — everything is already up to date.' : `${syncResult.processed} imported/merged, ${syncResult.skipped} already up to date, ${syncResult.failed} failed (of ${syncResult.total} events).`}
              </div>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
