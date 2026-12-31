'use client';

import { Award, Cake, CalendarDays, X } from 'lucide-react';
import Modal from './ui/Modal';
import CommonButton from './ui/CommonButton';
import type { CelebrationToday } from '@/lib/celebrationStore';
import styles from './celebrationsDialog.module.css';

export type CelebrationPerson = Pick<CelebrationToday, 'userId' | 'name' | 'type' | 'years'> &
  Partial<Pick<CelebrationToday, 'department' | 'designation'>>;

export interface CelebrationsDialogProps {
  celebrations: CelebrationPerson[];
  festival: { name: string; greeting: string } | null;
  /** The signed-in person's own row is worded to them, not about them. */
  viewerId: string;
  onClose: () => void;
}

const GROUPS = [
  { type: 'birthday', one: 'Birthday', many: 'Birthdays', icon: Cake },
  { type: 'anniversary', one: 'Work anniversary', many: 'Work anniversaries', icon: Award }
] as const;

function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
}

function yearsLabel(years = 0): string {
  return `${years} year${years === 1 ? '' : 's'}`;
}

function ownMessage(person: CelebrationPerson): string {
  return person.type === 'birthday'
    ? 'Wishing you a very happy birthday.'
    : `Congratulations on completing ${yearsLabel(person.years)} with us.`;
}

// The notice shown once per login on a day with a birthday, a work
// anniversary or a festival. When to show it is Dashboard.tsx's decision; this
// component only draws it.
export default function CelebrationsDialog({ celebrations, festival, viewerId, onClose }: CelebrationsDialogProps) {
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const colleagues = new Set(celebrations.filter((c) => c.userId !== viewerId).map((c) => c.userId)).size;

  return (
    <Modal
      title={
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>Today&apos;s celebrations</h2>
            <p className={styles.date}>{today}</p>
          </div>
          <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<X size={18} />} onClick={onClose} aria-label="Close" />
        </div>
      }
      ariaLabel="Today's celebrations"
      onClose={onClose}
      footer={<CommonButton variant="secondary" size="md" onClick={onClose}>Close</CommonButton>}
    >
      <div className={`${styles.body} mx-nice-scroll`}>
        {festival && (
          <section className={styles.group}>
            <h3 className={styles.groupTitle}><CalendarDays size={15} aria-hidden="true" />Festival</h3>
            <div className={styles.festival}>
              <div className={styles.name}>{festival.name}</div>
              <p className={styles.greeting}>{festival.greeting}</p>
            </div>
          </section>
        )}

        {GROUPS.map(({ type, one, many, icon: Icon }) => {
          const people = celebrations.filter((c) => c.type === type);
          if (!people.length) return null;
          return (
            <section key={type} className={styles.group}>
              <h3 className={styles.groupTitle}><Icon size={15} aria-hidden="true" />{people.length === 1 ? one : many}</h3>
              <ul className={styles.list}>
                {people.map((person) => {
                  const isViewer = person.userId === viewerId;
                  const role = [person.designation, person.department].filter(Boolean).join(' · ');
                  return (
                    <li key={person.userId} className={styles.row}>
                      <span className={styles.avatar} aria-hidden="true">{initialsOf(person.name)}</span>
                      <div className={styles.person}>
                        <div className={styles.name}>{person.name}{isViewer && <span className={styles.you}> (you)</span>}</div>
                        {(isViewer || role) && <div className={styles.meta}>{isViewer ? ownMessage(person) : role}</div>}
                      </div>
                      {type === 'anniversary' && <span className={styles.years}>{yearsLabel(person.years)}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {colleagues > 0 && (
        <p className={styles.note}>Please take a moment to congratulate your {colleagues === 1 ? 'colleague' : 'colleagues'}.</p>
      )}
    </Modal>
  );
}
