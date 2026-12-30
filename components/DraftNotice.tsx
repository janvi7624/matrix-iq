import { ReactNode } from 'react';
import { History } from 'lucide-react';
import s from './formDraft.module.css';

/** "We brought back what you typed", with the way to undo that. */
export default function DraftNotice({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className={s.notice} role="status">
      <History size={18} aria-hidden="true" />
      <span className={s.noticeText}>{children}</span>
      <span className={s.noticeActions}>{actions}</span>
    </div>
  );
}
