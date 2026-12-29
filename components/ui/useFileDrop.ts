'use client';

import { useEffect, useState, type DragEvent } from 'react';
import { useToast } from './ToastProvider';

/** Images and PDFs, the same as accept="image/*,.pdf". Some systems give a dropped file no type, so its name counts too. */
export function isBillFile(f: { type: string; name: string }): boolean {
  return f.type.startsWith('image/') || f.type === 'application/pdf' || (!f.type && /\.(jpe?g|png|webp|gif|bmp|heic|heif|pdf)$/i.test(f.name));
}

const hasFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer?.types.includes('Files');

/**
 * Drag and drop for a bill upload. Spread `dropProps` on the box and highlight
 * it while `over` is true. A file dropped beside the box does nothing: without
 * this the browser would open it and lose the form.
 */
export function useFileDrop({ onFiles, disabled = false, multiple = true }: { onFiles: (files: File[]) => void; disabled?: boolean; multiple?: boolean }) {
  const toast = useToast();
  const [over, setOver] = useState(false);

  useEffect(() => {
    const block = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  const dropProps = {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (disabled || !hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setOver(true);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      setOver(false);
      if (disabled || !hasFiles(e)) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      const good = files.filter(isBillFile);
      if (!multiple && files.length > 1) { toast.error('Drop one bill at a time here.'); return; }
      if (good.length < files.length || !files.length) toast.error(good.length ? 'Only images and PDFs were added. The other files were left out.' : 'Only images and PDF files can be added as a bill.');
      if (good.length) onFiles(good);
    }
  };
  return { over: over && !disabled, dropProps };
}
