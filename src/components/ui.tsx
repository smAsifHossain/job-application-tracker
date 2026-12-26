import type { ReactNode } from 'react';
import { daysBetween, formatShort, todayISO } from '../lib/dates';
import type { Profile } from '../lib/api';
import { StarIcon } from './icons';

export type Tone = 'ok' | 'wait' | 'reply' | 'bad' | 'muted' | 'todo';

export function toneOf(status: string): Tone {
  switch (status) {
    case 'Applied':
    case 'Accepted':
    case 'Offer':
      return 'ok';
    case 'Follow-up sent':
    case 'Follow-up email not found':
    case 'In progress':
    case 'Preparing':
    case 'Under Review':
    case 'Waitlisted':
      return 'wait';
    case 'Follow-up reply received':
    case 'Interviewing':
    case 'Interview':
      return 'reply';
    case 'Rejected':
      return 'bad';
    case 'To apply':
    case 'Need to Apply':
      return 'todo';
    default:
      return 'muted';
  }
}

export function Dot({ tone }: { tone: Tone }) {
  return <span className={`dot dot-${tone}`} aria-hidden />;
}

export function StatusLabel({ status }: { status: string }) {
  if (!status) return <span className="faint">No status</span>;
  return (
    <span className="status">
      <Dot tone={toneOf(status)} />
      {status}
    </span>
  );
}

export function actionClass(nextAction: string): string {
  if (nextAction === 'Follow up now') return 'act act-due';
  if (nextAction === 'Reply to follow-up') return 'act act-reply';
  if (nextAction === 'Add applied date') return 'act act-warn';
  return 'act';
}

/** "Dec 17 · 7d late" when the follow-up is overdue. */
export function DueDate({ iso, nextAction }: { iso: string; nextAction: string }) {
  if (!iso) return <span className="faint">—</span>;
  const late = daysBetween(iso, todayISO());
  const due = nextAction === 'Follow up now';
  return (
    <span className={due ? 'due due-late' : 'due'}>
      {formatShort(iso)}
      {due && late > 0 && <span className="late"> · {late}d late</span>}
      {due && late === 0 && <span className="late"> · today</span>}
    </span>
  );
}

const URL_RE = /(https?:\/\/[^\s<>"]+[^\s<>"().,;:!?'\]])/g;

function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'mail.google.com') return 'Gmail message';
    if (host.endsWith('linkedin.com')) return 'LinkedIn';
    if (host === 'drive.google.com') return 'Drive folder';
    if (host === 'docs.google.com') return 'Google Doc';
    return host;
  } catch {
    return url;
  }
}

/** Plain text with URLs turned into short links. Keeps line breaks (via CSS). */
export function Linkified({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    out.push(
      <a key={i} href={m[0]} target="_blank" rel="noreferrer" title={m[0]}>
        {linkLabel(m[0])}
      </a>,
    );
    last = i + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function Avatar({ profile, size = 28 }: { profile: Profile; size?: number }) {
  const initial = (profile.name || profile.username).trim().charAt(0).toUpperCase();
  return profile.picture ? (
    <img className="avatar" src={profile.picture} alt="" width={size} height={size} referrerPolicy="no-referrer" />
  ) : (
    <span className="avatar avatar-letter" style={{ width: size, height: size }} aria-hidden>
      {initial}
    </span>
  );
}

/** The Favourite checkbox from the sheet, as a star. Clicks don't open the row underneath. */
export function FavButton({ on, onToggle, label, disabled, withText }: {
  on: boolean;
  onToggle: () => void;
  label: string;
  disabled?: boolean;
  withText?: boolean;
}) {
  return (
    <button
      type="button"
      className={[withText ? 'btn btn-small fav fav-text' : 'fav', on && 'is-on'].filter(Boolean).join(' ')}
      aria-pressed={on}
      aria-label={withText ? undefined : on ? `Remove ${label} from favourites` : `Add ${label} to favourites`}
      title={on ? 'Favourite. Click to remove' : 'Add to favourites'}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <StarIcon filled={on} width={withText ? 14 : 16} height={withText ? 14 : 16} />
      {withText && (on ? 'Favourite' : 'Add to favourites')}
    </button>
  );
}
