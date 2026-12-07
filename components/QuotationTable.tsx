'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, FilePlus2, FileText, Trash2 } from 'lucide-react';
import { LineItem, ProductGroup, QuotationEffectiveStatus, QuotationRecord } from '@/lib/types';
import { formatMoney } from '@/lib/format';
import { daysSince, needsFollowUp, parseFollowUpNotes } from '@/lib/followUp';
import { computeEffectiveStatusClient } from '@/lib/quotationStatus';
import { downloadQuotationFromRecord } from '@/lib/quotationPdfFromRecord';
import QuotationSharePartnerButton from './QuotationSharePartnerButton';
import CommonButton from './ui/CommonButton';
import { useConfirm } from './ui/ConfirmDialog';
import { useToast } from './ui/ToastProvider';
import EmptyState from './ui/EmptyState';
import { TableWrap } from './ui/Table';
import { SkeletonTable } from './ui/Skeleton';
import styles from './quotationHistory.module.css';
import RowActions from './ui/RowActions';
import Select from './ui/Select';
import { useOrgBranding } from '@/lib/shellDataStore';

const STATUS_LABEL: Record<QuotationEffectiveStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired'
};

const STATUS_CLASS: Record<QuotationEffectiveStatus, string> = {
  draft: styles.statusCancelled,
  sent: styles.statusPending,
  approved: styles.statusConfirmed,
  rejected: styles.statusRejected,
  expired: styles.statusDone
};

interface ProductDetailGroup extends Pick<ProductGroup, 'label' | 'remark'> {
  lineItems: LineItem[];
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

function parseProductGroups(productsJson: string): ProductDetailGroup[] {
  try {
    return JSON.parse(productsJson) || [];
  } catch {
    return [];
  }
}

function formatDateOnly(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function formatTimeOnly(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function Field({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div>
      <div className={styles.qdLabel}>{label}</div>
      <div className={styles.qdValue}>{value}</div>
    </div>
  );
}

// Version History — every revision of one quotation, oldest first, each row
// showing its price delta vs. the version right before it (the app's
// lightweight take on "compare versions": read down the column rather than
// picking two versions into a dedicated diff screen).
function VersionHistory({ quotationId }: { quotationId: string }) {
  const [versions, setVersions] = useState<QuotationRecord[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    fetch(`/api/quotations/${quotationId}/versions`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: QuotationRecord[]) => setVersions(data))
      .catch(() => setLoadError(true));
  }, [quotationId]);

  if (loadError) return <div className={styles.small}>Could not load version history.</div>;
  if (!versions) return <SkeletonTable rows={3} columns={8} />;
  if (versions.length <= 1) return <div className={styles.small}>No revisions yet — this is the only version.</div>;

  return (
    <table className={styles.versionTable}>
      <thead>
        <tr>
          <th>Version</th>
          <th>Quotation No.</th>
          <th>Edited By</th>
          <th>Date</th>
          <th>Reason</th>
          <th>Products</th>
          <th>Total</th>
          <th>Δ vs previous</th>
        </tr>
      </thead>
      <tbody>
        {versions.map((v, i) => {
          const prev = i > 0 ? versions[i - 1] : null;
          const delta = prev ? v.total - prev.total : 0;
          return (
            <tr key={v.id}>
              <td>{v.revision_number === 0 ? 'Original' : `Rev ${v.revision_number}`}</td>
              <td className={styles.num}>{v.quotation_number}</td>
              <td>{v.created_by}</td>
              <td>{formatDate(v.created_at)}</td>
              <td>{v.revision_reason || '-'}</td>
              <td>{v.products_summary || '-'}</td>
              <td className={styles.amount}>{formatMoney(v.total)}</td>
              <td className={delta > 0 ? styles.deltaPositive : delta < 0 ? styles.deltaNegative : styles.deltaNeutral}>
                {prev ? `${delta > 0 ? '+' : ''}${formatMoney(delta)}` : '-'}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface QuotationRowProps {
  row: QuotationRecord;
  onDelete?: (id: string) => void;
  onLogFollowUp: (id: string, note: string) => Promise<void>;
  showSalesPerson?: boolean;
  onChangeStatus?: (id: string, status: QuotationRecord['status']) => Promise<void>;
  highlight?: boolean;
  /** Re-fetch the list after a partner share is granted or withdrawn. */
  onRefresh?: () => void;
}

function QuotationRow({ row, onDelete, onLogFollowUp, showSalesPerson, onChangeStatus, highlight, onRefresh }: QuotationRowProps) {
  const confirm = useConfirm();
  // The organization's logo/letterhead for the quotation PDF.
  const branding = useOrgBranding();
  // Arriving highlighted (from Dashboard's Recent Quotations) starts this row
  // already expanded, so the visitor sees its detail immediately rather than
  // having to find and open it themselves.
  const [expanded, setExpanded] = useState(!!highlight);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const toast = useToast();
  const flagged = needsFollowUp(row);
  const notes = parseFollowUpNotes(row.follow_up_notes_json);
  const isProposal = row.proposal_kind === 'project' || row.proposal_kind === 'tender';

  // The PDF is rebuilt from the saved record rather than fetched: nothing was
  // ever stored (see lib/quotationPdfFromRecord.ts). A Proposal has no line
  // items, so there it opens the uploaded commercial instead.
  async function handleDownload() {
    setDownloadBusy(true);
    try {
      const outcome = await downloadQuotationFromRecord(row, branding);
      if (outcome === 'nothing-to-download') {
        toast.error(
          isProposal
            ? 'No document was attached to this proposal, so there is nothing to download.'
            : 'This quotation has no saved line items, so the PDF cannot be rebuilt.'
        );
      }
    } catch {
      toast.error('The PDF could not be generated. Check your connection and try again.');
    } finally {
      setDownloadBusy(false);
    }
  }
  const effectiveStatus = computeEffectiveStatusClient(row);
  const rowRef = useRef<HTMLTableRowElement>(null);
  // Built once so the visible text and its tooltip can't drift apart.
  const clientLabel =
    (row.client_name || row.client_company || '-') +
    (row.client_company && row.client_name ? ` (${row.client_company})` : '');

  useEffect(() => {
    if (highlight) rowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlight]);

  async function handleStatusChange(next: QuotationRecord['status']) {
    if (!onChangeStatus) return;
    setStatusBusy(true);
    try {
      await onChangeStatus(row.id, next);
    } finally {
      setStatusBusy(false);
    }
  }

  const productGroups = parseProductGroups(row.products_json);

  async function handleLogFollowUp() {
    setBusy(true);
    try {
      await onLogFollowUp(row.id, note.trim());
      setNote('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr ref={rowRef} className={highlight ? styles.rowHighlighted : undefined}>
        <td>
          <button type="button" className={styles.toggleBtn} onClick={() => setExpanded((v) => !v)}>
            {expanded ? '−' : '+'}
          </button>
        </td>
        <td className={styles.num}>
          {row.quotation_number}
          {row.revision_number > 0 && (
            <span className={`${styles.rolePill} ${styles.rolePillBackoffice} ${styles.revisionTag}`}>Rev {row.revision_number}</span>
          )}
        </td>
        <td className={styles.cellDate}>
          {formatDateOnly(row.created_at)}
          <span className={styles.cellTime}>{formatTimeOnly(row.created_at)}</span>
        </td>
        <td>{row.prepared_by || '-'}</td>
        {/* The project's sales person, NOT the quotation's creator. These
            differ whenever technical staff prepare a quotation on a sales
            person's behalf (lib/quotationOnBehalf.ts), which used to print
            the engineer under this heading. Falls back to the creator only
            for a quotation with no linked project. */}
        {showSalesPerson && <td>{row.sales_person || row.created_by || '-'}</td>}
        <td>
          <span className={styles.quotationCellWide} title={clientLabel}>{clientLabel}</span>
        </td>
        {/* Domain, Vertical and Products used to have a column each. Thirteen
            columns needed 1180px against 968px of available width on a
            1280px screen, so the table scrolled sideways; these three were
            the ones already repeated in the expanded row below, so they are
            the ones that went. Open a row to see all three in full. */}
        <td className={styles.amount}>{formatMoney(row.total)}</td>
        <td>
          {onChangeStatus ? (
            <Select
              dropdownSize="sm"
              auto
              value={row.status}
              disabled={statusBusy}
              onChange={(e) => handleStatusChange(e.target.value as QuotationRecord['status'])}
            >
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </Select>
          ) : (
            <span className={`${styles.statusBadge} ${STATUS_CLASS[effectiveStatus]}`}>{STATUS_LABEL[effectiveStatus]}</span>
          )}
          {effectiveStatus === 'expired' && onChangeStatus && <div className={styles.expiredNote}>(expired)</div>}
        </td>
        <td>
          {flagged ? (
            <span className={styles.followUpBadge} title="No follow-up logged recently">
              Needs follow-up ({daysSince(row.last_follow_up_at || row.created_at)}d)
            </span>
          ) : row.last_follow_up_at ? (
            <span className={styles.followUpOk}>Followed up {daysSince(row.last_follow_up_at)}d ago</span>
          ) : (
            <span className={styles.followUpOk}>—</span>
          )}
        </td>
        <td>
          <div className={styles.rowActionsInline}>
            {/* Revise leads (it is what people open a past quotation to do), then
                Download; Delete is last and red. All in the ⋮ menu. */}
            <RowActions
              label={`Actions for ${row.quotation_number}`}
              actions={[
                { key: 'revise', label: 'Revise', icon: <FilePlus2 />, href: `/quotation?reviseId=${row.id}`, title: `Create a new version of ${row.quotation_number}` },
                {
                  key: 'download',
                  label: downloadBusy ? 'Preparing download…' : isProposal ? 'Open document' : 'Download PDF',
                  icon: <Download />,
                  disabled: downloadBusy,
                  title: isProposal ? 'Open the uploaded commercial document' : 'Rebuild and download this quotation as a PDF',
                  onClick: handleDownload
                },
                {
                  key: 'delete',
                  label: 'Delete',
                  icon: <Trash2 />,
                  destructive: true,
                  hidden: !onDelete,
                  onClick: async () => {
                    if (onDelete && (await confirm({ message: `Delete quotation ${row.quotation_number}? This cannot be undone.`, danger: true }))) {
                      onDelete(row.id);
                    }
                  }
                }
              ]}
            />
            {/* Renders nothing unless this quotation's project came from a
                partner — see the component. Has its own dialog, so it stays a button. */}
            <QuotationSharePartnerButton
              quotationId={row.id}
              quotationNumber={row.quotation_number}
              partnerId={row.partner_id}
              partnerName={row.partner_name}
              sharedWithPartner={row.shared_with_partner}
              shareable={row.status !== 'draft'}
              onChanged={() => onRefresh?.()}
            />
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className={styles.detailsRow}>
          <td colSpan={showSalesPerson ? 10 : 9}>
            <div className={styles.qdSection}>
              <div className={styles.qdSectionTitle}>Prepared By</div>
              <div className={styles.qdGrid}>
                <Field label="Name" value={row.prepared_by} />
                <Field label="Phone" value={row.prepared_by_phone} />
                <Field label="Email" value={row.prepared_by_email} />
              </div>
            </div>

            <div className={styles.qdSection}>
              <div className={styles.qdSectionTitle}>Client</div>
              <div className={styles.qdGrid}>
                <Field label="Contact" value={row.client_name} />
                <Field label="Company" value={row.client_company} />
                <Field label="Email" value={row.client_email} />
                <Field label="Phone" value={row.client_phone} />
                <Field label="Address" value={row.client_address} />
                {/* Domain lives here now that it has no column of its own —
                    Vertical and Products were already in this panel, Domain
                    was not, and removing its column without this would have
                    put the value out of reach entirely. */}
                <Field label="Domain" value={row.domain_summary} />
                <Field label="Project vertical" value={row.project_vertical} />
                <Field label="Products" value={row.products_summary} />
                <Field label="Validity" value={`${row.validity_days} days`} />
              </div>
            </div>

            <div className={styles.qdSection}>
              <div className={styles.qdSectionTitle}>Products</div>
              {productGroups.length === 0 ? (
                <div className={styles.qdEmpty}>No product detail recorded.</div>
              ) : (
                productGroups.map((group, gi) => (
                  <div key={`${group.label}-${gi}`} className={styles.qdGroup}>
                    <div className={styles.qdGroupName}>{group.label}</div>
                    {group.remark && group.remark.trim() && <div className={styles.qdGroupRemark}>{group.remark.trim()}</div>}
                    <div className="mx-rtable-wrap">
                    <table className={styles.qdItems}>
                      <thead>
                        <tr>
                          <th>Description</th>
                          <th className={styles.qdNum}>Qty</th>
                          <th className={styles.qdNum}>Rate</th>
                          <th className={styles.qdNum}>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(group.lineItems || []).map((li, li_i) => (
                          <tr key={`${li.description}-${li_i}`}>
                            <td>{li.description}</td>
                            <td className={styles.qdNum}>{li.qty} {li.unit || ''}</td>
                            <td className={styles.qdNum}>{formatMoney(li.rate)}</td>
                            <td className={styles.qdNum}>{formatMoney(li.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                ))
              )}
              <div className={styles.qdTotals}>
                <span className={styles.qdTotalItem}>Subtotal <b>{formatMoney(row.subtotal)}</b></span>
                <span className={styles.qdTotalItem}>Markup <b>{row.markup_percent}%</b></span>
                <span className={styles.qdTotalItem}>Discount <b>{formatMoney(row.discount_total)}</b></span>
                <span className={styles.qdTotalItem}>GST <b>{formatMoney(row.gst_amount)}</b></span>
                <span className={styles.qdGrandTotal}>Total <b>{formatMoney(row.total)}</b></span>
              </div>
            </div>

            <div className={styles.qdSection}>
              <div className={styles.qdSectionTitle}>Follow-up History</div>
              {notes.length === 0 ? (
                <div className={styles.qdEmpty}>No follow-ups logged yet.</div>
              ) : (
                notes.map((n, ni) => (
                  <div key={`${n.at}-${ni}`} className={styles.qdFollowUp}>
                    <div>{n.note || <span className={styles.qdEmpty}>(no note)</span>}</div>
                    <div className={styles.qdFollowUpMeta}>{formatDate(n.at)} · {n.by}</div>
                  </div>
                ))
              )}
            </div>
            <div className={styles.followUpForm}>
              <input
                type="text"
                placeholder="Follow-up note (optional) — e.g. called client, awaiting PO"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <CommonButton variant="primary" size="sm" loading={busy} loadingLabel="Logging…" onClick={handleLogFollowUp}>
                Log follow-up
              </CommonButton>
            </div>
            <div className={styles.navGroupLabel}>Version History</div>
            {/* mx-rtable-wrap: like every table, it scrolls inside its own box
                (nested in the quotations table, so it is not height-capped). */}
            <div className={`${styles.versionTableWrap} mx-rtable-wrap`}>
              <VersionHistory quotationId={row.id} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

interface QuotationTableProps {
  rows: QuotationRecord[];
  onDelete?: (id: string) => void;
  onLogFollowUp: (id: string, note: string) => Promise<void>;
  showSalesPerson?: boolean;
  onChangeStatus?: (id: string, status: QuotationRecord['status']) => Promise<void>;
  highlightId?: string;
  onRefresh?: () => void;
}

export default function QuotationTable({ rows, onDelete, onLogFollowUp, showSalesPerson, onChangeStatus, highlightId, onRefresh }: QuotationTableProps) {
  return (
    <TableWrap className={styles.quotationViewport}>
    {/* tableFixed + the per-column widths below: table-layout:auto sized each
        column to its content on one line, which is what forced the wrapper's
        horizontal scrollbar. Fixed layout makes the browser respect the
        container instead, wrapping or clamping inside each column. */}
    <table className={`${styles.table} ${styles.tableFixed}`}>
      <thead>
        <tr>
          <th className={styles.colQExpand}></th>
          <th className={styles.colQNumber}>Quotation No.</th>
          <th className={styles.colQDate}>Date</th>
          <th className={styles.colQPreparedBy}>Prepared By</th>
          {showSalesPerson && <th className={styles.colQSalesPerson}>Sales Person</th>}
          <th className={styles.colQClient}>Client</th>
          <th className={styles.colQTotal}>Total</th>
          <th className={styles.colQStatus}>Status</th>
          <th className={styles.colQFollowUp}>Follow-up</th>
          <th className={styles.colQActions}></th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={showSalesPerson ? 10 : 9}>
              <EmptyState icon={FileText} title="No quotations yet" message="Create a quotation to see it listed here, with status, versions, and follow-ups." />
            </td>
          </tr>
        ) : (
          rows.map((row) => (
            <QuotationRow
              key={row.id}
              row={row}
              onDelete={onDelete}
              onLogFollowUp={onLogFollowUp}
              showSalesPerson={showSalesPerson}
              onChangeStatus={onChangeStatus}
              highlight={!!highlightId && row.id === highlightId}
              onRefresh={onRefresh}
            />
          ))
        )}
      </tbody>
    </table>
    </TableWrap>
  );
}
