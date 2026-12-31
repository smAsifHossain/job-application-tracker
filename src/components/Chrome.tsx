import { useEffect, useRef, useState, type ReactNode } from 'react';
import { relativeTime } from '../lib/dates';
import { LISTS } from '../lib/schema';
import type { Job, ListKind } from '../lib/types';
import { countBy, type Filters } from '../lib/view';
import { ArrowLeftIcon, CloseIcon, PlusIcon, RefreshIcon, SearchIcon, SettingsIcon, StarIcon } from './icons';
import { Avatar } from './ui';
import type { Profile } from '../lib/api';

// ---------- Top bar ----------

export type Tracker = 'jobs' | 'phd' | 'notes';
const TRACKER_LABEL: Record<Tracker, string> = { jobs: 'Jobs', phd: 'PhD', notes: 'Notes' };

/** Jobs | PhD | Notes: two separate trackers, each with its own sheet, and your notes (kept in the job sheet). */
export function TrackerSwitch({ value, onChange }: { value: Tracker; onChange: (t: Tracker) => void }) {
  return (
    <div className="tracker-switch" role="group" aria-label="Tracker">
      {(['jobs', 'phd', 'notes'] as const).map((t) => (
        <button key={t} type="button" aria-pressed={value === t} className={value === t ? 'is-on' : undefined} onClick={() => onChange(t)}>
          {TRACKER_LABEL[t]}
        </button>
      ))}
    </div>
  );
}

export function TopBar(props: {
  tracker: Tracker;
  onTracker: (t: Tracker) => void;
  /** Tabs for the PhD tracker; the job tracker's list tabs when left out. */
  nav?: ReactNode;
  list: ListKind;
  dashboard: boolean;
  onDashboard: () => void;
  counts: Record<ListKind, number>;
  onList: (l: ListKind) => void;
  lastSync: number | null;
  syncing: boolean;
  demo: boolean;
  onRefresh: () => void;
  onNew: () => void;
  /** Text on the New button and the sync button's tooltip, when they mean something else. */
  newLabel?: string;
  syncTitle?: string;
  onSettings: () => void;
  profile: Profile | null;
  onHome: () => void;
  onSignUp: () => void;
  signUpBusy: boolean;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  return (
    <header className="topbar">
      {props.demo && (
        <div className="demo-strip">
          <span className="demo-strip-text">
            <strong>Sample data.</strong>
            <span className="hide-narrow"> Made-up applications, saved only in this browser.</span>
          </span>
          <span className="demo-strip-actions">
            <button type="button" className="btn btn-small btn-primary" onClick={props.onSignUp} disabled={props.signUpBusy}>
              {props.signUpBusy ? 'Opening Google…' : 'Sign up free'}
            </button>
            <button type="button" className="btn btn-small" onClick={props.onHome}>
              <ArrowLeftIcon />
              Exit
            </button>
          </span>
        </div>
      )}
      <div className="topbar-row">
        <button type="button" className="brand brand-btn" onClick={props.onHome} title="Job Ledger home">
          <span className="brand-mark" aria-hidden />
          <span className="brand-name">Job Ledger</span>
        </button>
        <TrackerSwitch value={props.tracker} onChange={props.onTracker} />
        <div className="topbar-actions">
          <button type="button" className="sync" onClick={props.onRefresh} disabled={props.syncing} title={props.syncTitle ?? 'Reload from the sheet'}>
            <RefreshIcon className={props.syncing ? 'spin' : undefined} />
            <span className="sync-text">
              {props.syncing ? 'Syncing…' : props.lastSync ? `Synced ${relativeTime(props.lastSync)}` : 'Not synced'}
            </span>
          </button>
          {props.profile ? (
            <button
              type="button"
              className="account-btn"
              onClick={props.onSettings}
              aria-label={`Account: ${props.profile.username}`}
              title={props.profile.username}
            >
              <Avatar profile={props.profile} size={28} />
            </button>
          ) : (
            <button type="button" className="btn btn-icon" onClick={props.onSettings} aria-label="Settings" title="Settings">
              <SettingsIcon />
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={props.onNew} title={props.newLabel ?? 'New (N)'} aria-label={props.newLabel}>
            <PlusIcon />
            <span className="hide-narrow">{props.newLabel ?? 'New'}</span>
          </button>
        </div>
      </div>
      {props.nav ?? (
      <nav className="tabs" aria-label="Lists">
        <button
          type="button"
          className={props.dashboard ? 'tab is-active' : 'tab'}
          aria-current={props.dashboard ? 'page' : undefined}
          onClick={props.onDashboard}
        >
          <span className="tab-label">Dashboard</span>
          <span className="tab-label-short">Stats</span>
        </button>
        {LISTS.map((l) => (
          <button
            key={l.kind}
            type="button"
            className={!props.dashboard && l.kind === props.list ? 'tab is-active' : 'tab'}
            aria-current={!props.dashboard && l.kind === props.list ? 'page' : undefined}
            onClick={() => props.onList(l.kind)}
          >
            <span className="tab-label">{l.label}</span>
            <span className="tab-label-short">{l.short}</span>
            <span className="tab-count mono">{props.counts[l.kind]}</span>
          </button>
        ))}
      </nav>
      )}
    </header>
  );
}

// ---------- Summary figures ----------

interface Figure {
  value: number;
  label: string;
  filter?: Partial<Filters>;
  tone?: 'due' | 'reply' | 'bad';
}

export function Summary({ list, jobs, filters, onFilter }: {
  list: ListKind;
  jobs: Job[];
  filters: Filters;
  onFilter: (f: Partial<Filters>) => void;
}) {
  const byStatus = countBy(jobs, (j) => j.status);
  const byAction = countBy(jobs, (j) => j.nextAction);
  let figs: Figure[];
  if (list === 'applied') {
    const employers = new Set(jobs.map((j) => j.employer.toLowerCase()).filter(Boolean)).size;
    figs = [
      { value: jobs.length, label: 'applications' },
      { value: employers, label: 'employers' },
      { value: byAction.get('Follow up now') ?? 0, label: 'follow-ups due', filter: { nextAction: 'Follow up now' }, tone: 'due' },
      { value: byAction.get('Reply to follow-up') ?? 0, label: 'replies to answer', filter: { nextAction: 'Reply to follow-up' }, tone: 'reply' },
      { value: byAction.get('Await response') ?? 0, label: 'awaiting reply', filter: { nextAction: 'Await response' } },
      { value: byStatus.get('Interviewing') ?? 0, label: 'interviewing', filter: { status: 'Interviewing' }, tone: 'reply' },
      { value: byStatus.get('Rejected') ?? 0, label: 'rejected', filter: { status: 'Rejected' }, tone: 'bad' },
    ].filter((f, i) => i < 3 || f.value > 0) as Figure[];
  } else {
    figs = [
      { value: byStatus.get('To apply') ?? 0, label: 'to apply', filter: { status: 'To apply' } },
      { value: byStatus.get('In progress') ?? 0, label: 'in progress', filter: { status: 'In progress' } },
      { value: byStatus.get('Applied') ?? 0, label: 'applied', filter: { status: 'Applied' } },
      { value: byStatus.get('Skip') ?? 0, label: 'skipped', filter: { status: 'Skip' } },
    ];
  }

  const isActive = (f?: Partial<Filters>) =>
    !!f && (f.status ? filters.status === f.status : true) && (f.nextAction ? filters.nextAction === f.nextAction : true);

  return (
    <section className="summary" aria-label="Summary">
      {figs.map((f) => {
        const inner = (
          <>
            <span className={`fig-value${f.tone && f.value > 0 ? ` fig-${f.tone}` : ''}`}>{f.value}</span>
            <span className="fig-label">{f.label}</span>
          </>
        );
        if (!f.filter) return <div key={f.label} className="fig">{inner}</div>;
        const active = isActive(f.filter);
        return (
          <button
            key={f.label}
            type="button"
            className={active ? 'fig fig-btn is-active' : 'fig fig-btn'}
            aria-pressed={active}
            onClick={() => onFilter(active ? { status: null, nextAction: null } : { status: null, nextAction: null, ...f.filter })}
          >
            {inner}
          </button>
        );
      })}
    </section>
  );
}

// ---------- Search + filters ----------

export function Toolbar({ jobs, statuses, filters, onFilter, shown, searchRef }: {
  jobs: Job[];
  statuses: string[];
  filters: Filters;
  onFilter: (f: Partial<Filters>) => void;
  shown: number;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const counts = countBy(jobs, (j) => j.status);
  const options = [...new Set([...statuses, ...counts.keys()])].filter(Boolean);
  const anyFilter = filters.query || filters.status || filters.nextAction || filters.favourite;
  const favCount = jobs.filter((j) => j.favourite).length;
  return (
    <div className="toolbar">
      <label className="search">
        <SearchIcon />
        <input
          ref={searchRef}
          type="search"
          placeholder="Search employer, role, notes"
          value={filters.query}
          onChange={(e) => onFilter({ query: e.target.value })}
          aria-label="Search"
        />
        <kbd className="hide-narrow">/</kbd>
      </label>
      <select
        className="select"
        value={filters.status ?? ''}
        onChange={(e) => onFilter({ status: e.target.value || null })}
        aria-label="Filter by status"
      >
        <option value="">All statuses</option>
        {options.map((s) => (
          <option key={s} value={s}>
            {s} ({counts.get(s) ?? 0})
          </option>
        ))}
      </select>
      <button
        type="button"
        className={filters.favourite ? 'fav-filter is-on' : 'fav-filter'}
        aria-pressed={filters.favourite}
        onClick={() => onFilter({ favourite: !filters.favourite })}
        title="Show only favourites"
      >
        <StarIcon filled={filters.favourite} width={14} height={14} />
        <span className="hide-narrow">Favourites</span>
        <span className="mono fav-count">{favCount}</span>
      </button>
      {filters.nextAction && (
        <button type="button" className="chip" onClick={() => onFilter({ nextAction: null })}>
          {filters.nextAction}
          <CloseIcon width={12} height={12} />
        </button>
      )}
      <span className="toolbar-count mono">
        {anyFilter ? `${shown} of ${jobs.length}` : `${jobs.length}`}
        {anyFilter && (
          <button type="button" className="link-btn" onClick={() => onFilter({ query: '', status: null, nextAction: null, favourite: false })}>
            Clear
          </button>
        )}
      </span>
    </div>
  );
}

// ---------- Dialog ----------

export function Dialog({ title, children, actions, onClose, wide }: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog dialog-wide' : 'dialog'}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="dialog-body">
        <h2 className="dialog-title">{title}</h2>
        <div className="dialog-text">{children}</div>
        <div className="dialog-actions">{actions}</div>
      </div>
    </dialog>
  );
}

// ---------- "Which email did you use?" ----------

/** Shown when a To apply job becomes Applied: asks for the email used, then copies it to Applied (or only changes the status). */
export function ApplyDialog({ job, emails, onAdd, onOnlyStatus, onClose }: {
  job: Job;
  emails: string[];
  onAdd: (email: string) => void;
  /** Leave out to offer only "Mark as applied". */
  onOnlyStatus?: (email: string) => void;
  onClose: () => void;
}) {
  const looksLikeEmail = (e: string) => e.includes('@') && e.length < 80;
  const [email, setEmail] = useState(() => (looksLikeEmail(job.emailUsed) ? job.emailUsed : emails[0] ?? ''));
  const name = job.role || job.employer;
  return (
    <Dialog
      title={onOnlyStatus ? 'Add it to the Applied list too?' : 'Mark as applied today?'}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {onOnlyStatus && (
            <button type="button" className="btn" onClick={() => onOnlyStatus(email)}>
              Only change status
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => onAdd(email)}>
            {onOnlyStatus ? 'Add to Applied' : 'Mark as applied'}
          </button>
        </>
      }
    >
      <p>
        This copies <strong>{name}</strong> into the Applied list with today’s date and a new Job ID, and sets its status here to
        Applied.
      </p>
      <label className="field apply-email">
        <span className="field-label">Which email did you apply with?</span>
        <input
          type="email"
          list="apply-emails"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onAdd(email);
            }
          }}
        />
        <datalist id="apply-emails">
          {emails.map((e) => (
            <option key={e} value={e} />
          ))}
        </datalist>
        <span className="field-hint">Saved in the Email used column. You can leave it blank.</span>
      </label>
    </Dialog>
  );
}

// ---------- Toasts ----------

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
  action?: { label: string; run: () => void };
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                t.action!.run();
                onDismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>
            <CloseIcon width={12} height={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
