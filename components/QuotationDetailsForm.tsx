'use client';

import { QuotationDetails } from '@/lib/types';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import styles from './calculator.module.css';
import CommonChip from '@/components/ui/CommonChip';
import PhoneInput from '@/components/ui/PhoneInput';
import TeamMemberSelect, { TeamMemberOption } from '@/components/ui/TeamMemberSelect';
import QuotationTermsPicker from '@/components/QuotationTermsPicker';
import { isDeliveryTerm, isWarrantyTerm } from '@/lib/quotationTerms';

interface QuotationDetailsFormProps {
  details: QuotationDetails;
  onChange: (patch: Partial<QuotationDetails>) => void;
  // Only Khushi/Maulik get these (see lib/quotationOnBehalfAccess.ts), plus
  // technical staff quoting on a project owned by a sales person (just
  // themselves + that owner) — everyone else keeps the plain locked-to-self
  // fields below exactly as before.
  onBehalfOptions?: TeamMemberOption[];
  // Replaces the picker's default hint — the technical-staff case above needs
  // to explain why Prepared By starts out as someone else.
  onBehalfHint?: string;
  /** Standard T&C in effect, shown as a tick-list. */
  standardTerms: string[];
}

export default function QuotationDetailsForm({ details, onChange, onBehalfOptions, onBehalfHint, standardTerms }: QuotationDetailsFormProps) {
  const canActOnBehalf = !!onBehalfOptions;
  return (
    <>
      <h2 className={styles.h2}>Quotation Details</h2>
      <div className={styles.sectionPanel}>
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="quotationNumber">Quotation number</label>
            <input
              id="quotationNumber"
              className={`${styles.formControl} ${styles.formControlLocked}`}
              type="text"
              value={details.quotationNumber}
              readOnly
              tabIndex={-1}
            />
            <span className={styles.lockedHint}>Assigned automatically — a new, unique number every time you save.</span>
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="preparedBy">Prepared by {canActOnBehalf && '*'}</label>
            {canActOnBehalf ? (
              <TeamMemberSelect
                options={onBehalfOptions!}
                value={details.preparedByUserId}
                onChange={(opt) => onChange({ preparedByUserId: opt.id, preparedBy: opt.name, preparedByPhone: opt.phone, preparedByEmail: opt.email })}
              />
            ) : (
              <input id="preparedBy" className={`${styles.formControl} ${styles.formControlLocked}`} type="text" value={details.preparedBy} readOnly tabIndex={-1} />
            )}
            <span className={styles.lockedHint}>{canActOnBehalf ? onBehalfHint || 'Search and select the team member this quotation is for.' : 'Your logged-in name.'}</span>
          </div>
        </div>
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="preparedByPhone">Mobile Number</label>
            <input id="preparedByPhone" className={`${styles.formControl} ${styles.formControlLocked}`} type="tel" value={details.preparedByPhone} readOnly tabIndex={-1} />
            <span className={styles.lockedHint}>{canActOnBehalf ? "From the selected team member's profile." : 'From your account.'}</span>
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="preparedByEmail">Email ID</label>
            <input id="preparedByEmail" className={`${styles.formControl} ${styles.formControlLocked}`} type="email" value={details.preparedByEmail} readOnly tabIndex={-1} />
            <span className={styles.lockedHint}>{canActOnBehalf ? "From the selected team member's profile." : 'From your account.'}</span>
          </div>
        </div>
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="clientName">Client Name</label>
            <input id="clientName" className={styles.formControl} type="text" placeholder="Contact person" value={details.clientName} onChange={(e) => onChange({ clientName: e.target.value })} />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="clientCompany">Client Company</label>
            <input id="clientCompany" className={styles.formControl} type="text" placeholder="Company / organization" value={details.clientCompany} onChange={(e) => onChange({ clientCompany: e.target.value })} />
          </div>
        </div>
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="clientEmail">Client Email</label>
            <input id="clientEmail" className={styles.formControl} type="email" value={details.clientEmail} onChange={(e) => onChange({ clientEmail: e.target.value })} />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="clientPhone">Client Phone</label>
            <PhoneInput id="clientPhone" value={details.clientPhone} onChange={(v) => onChange({ clientPhone: v })} />
          </div>
        </div>
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="clientAddress">Client Address</label>
            <textarea id="clientAddress" className={styles.formControl} rows={2} value={details.clientAddress} onChange={(e) => onChange({ clientAddress: e.target.value })} />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="validityDays">Quote valid for (days)</label>
            <input
              id="validityDays"
              className={styles.formControl}
              type="number"
              step={1}
              min={1}
              value={details.validityDays}
              onFocus={selectAllOnFocus}
              onChange={(e) => onChange({ validityDays: Math.max(1, parseInt(e.target.value, 10) || 1) })}
            />
          </div>
        </div>
        <div className={styles.row}>
          <div className={styles.field}>
            <span className={styles.label}>Included in the quoted price</span>
            <div className={styles.deptPickRow}>
              <CommonChip
                checkbox
                selected={details.freightIncluded}
                onClick={() => onChange({ freightIncluded: !details.freightIncluded })}
              >
                Freight / transportation
              </CommonChip>
              <CommonChip
                checkbox
                selected={details.installationIncluded}
                onClick={() => onChange({ installationIncluded: !details.installationIncluded })}
              >
                Installation
              </CommonChip>
            </div>
            {/* Shows the exact sentence the client will read, so the two
                boxes never have to be mentally combined into one. */}
            <span className={`${styles.small} ${styles.smallTopPad}`}>
              {details.freightIncluded
                ? details.installationIncluded
                  ? 'PDF: freight/transportation and installation charges are included in the quoted price.'
                  : 'PDF: freight/transportation included; installation, if applicable, extra.'
                : details.installationIncluded
                  ? 'PDF: installation included; freight/transportation, if applicable, extra.'
                  : 'PDF: freight/transportation and installation, if applicable, will be extra.'}
            </span>
          </div>
        </div>
        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="deliveryPeriod">Delivery Period (optional)</label>
            <input
              id="deliveryPeriod"
              type="text"
              className={styles.formControl}
              placeholder={standardTerms.some(isDeliveryTerm) ? 'Leave blank to use the standard term below' : 'e.g. 10-15 working days — leave blank to leave it out'}
              value={details.deliveryPeriod}
              onChange={(e) => onChange({ deliveryPeriod: e.target.value })}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="warrantyTerms">Warranty Terms (optional)</label>
            <input
              id="warrantyTerms"
              type="text"
              className={styles.formControl}
              placeholder={standardTerms.some(isWarrantyTerm) ? 'Leave blank to use the standard term below' : 'e.g. 1 year from delivery — leave blank to leave it out'}
              value={details.warrantyTerms}
              onChange={(e) => onChange({ warrantyTerms: e.target.value })}
            />
          </div>
        </div>
        <div className={styles.row}>
          <QuotationTermsPicker standard={standardTerms} value={details.terms} onChange={(terms) => onChange({ terms })} deliveryPeriod={details.deliveryPeriod} warrantyTerms={details.warrantyTerms} />
        </div>
      </div>
    </>
  );
}
