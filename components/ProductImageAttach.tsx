'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { useToast } from '@/components/ui/ToastProvider';
import s from './productImageAttach.module.css';

const MAX_MB = 5;

/**
 * Optional product picture for the quotation PDF. Click (or drop an image on)
 * the dashed box → it uploads and shows as a preview card with Change /
 * Remove. With no picture the PDF is exactly as before.
 */
export default function ProductImageAttach({ value, onChange, hint = 'Shows next to this item in the PDF', folder = 'quotation-images' }: {
  value?: string;
  onChange: (url: string | undefined) => void;
  label?: string;
  /** Where the picture appears — shown under the preview and the drop box. */
  hint?: string;
  folder?: string;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast.error('Please choose a picture (JPG, PNG or WebP).');
    if (file.size > MAX_MB * 1024 * 1024) return toast.error(`The picture is too big — keep it under ${MAX_MB} MB.`);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('folder', folder);
      form.append('files', file);
      const res = await fetch('/api/uploads', { method: 'POST', body: form });
      if (!res.ok) throw new Error(String(res.status));
      const { urls } = (await res.json()) as { urls: string[] };
      if (!urls?.[0]) throw new Error('no url');
      onChange(urls[0]);
      toast.success('Picture added.');
    } catch {
      toast.error('Could not upload the picture. Try again.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  const pick = () => input.current?.click();
  const fileInput = <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />;

  if (value) {
    return (
      <div className={s.card}>
        {fileInput}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={s.thumb} src={value} alt="Product picture" />
        <div className={s.cardBody}>
          <span className={s.cardTitle}>Picture added</span>
          <span className={s.cardHint}>{hint}</span>
          <div className={s.cardActions}>
            <button type="button" className={s.action} onClick={pick} disabled={busy}>
              {busy ? <Loader2 size={13} className={s.spin} /> : <RefreshCw size={13} />} Change
            </button>
            <button type="button" className={`${s.action} ${s.danger}`} onClick={() => onChange(undefined)} disabled={busy}>
              <Trash2 size={13} /> Remove
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`${s.drop} ${over ? s.dropOver : ''}`}
      onClick={pick}
      disabled={busy}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        upload(e.dataTransfer.files?.[0]);
      }}
    >
      {fileInput}
      <span className={s.icon}>{busy ? <Loader2 size={18} className={s.spin} /> : <ImagePlus size={18} />}</span>
      <span className={s.dropText}>
        <span className={s.dropTitle}>{busy ? 'Uploading picture…' : 'Add product picture'}<span className={s.optional}>Optional</span></span>
        <span className={s.dropHint}>Click or drop an image · JPG / PNG / WebP up to {MAX_MB} MB · {hint.toLowerCase()}</span>
      </span>
    </button>
  );
}
