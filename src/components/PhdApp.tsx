/**
 * The PhD tracker: its own sheet, list, details panel and dashboard, kept apart from job applications.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { connectSheet, loadUserSheet } from '../lib/account';
import { AuthError, type Profile } from '../lib/api';
import type { SheetRef } from '../lib/config';
import { formatLong, formatShort, todayISO } from '../lib/dates';
import {
  PHD_FIELDS,
  PhdConflictError,
  SUBMITTED,
  UNAPPLIED,
  countByField,
  daysLeftText,
  defaultPhdSort,
  emptyPhdFilters,
  filterPhds,
  phdDraftOf,
  phdHeadline,
  phdKey,
  sortPhds,
  upcoming,
  urgency,
  type Phd,
  type PhdData,
  type PhdDraft,
  type PhdFilters,
  type PhdSort,
  type PhdSortKey,
  type PhdStore,
  type When,
} from '../lib/phd';
import { PhdDemoStore, PhdSheetsStore, ensurePhdTab } from '../lib/phdStore';
import { Dialog, Toasts, TopBar, type Toast, type Tracker } from './Chrome';
import { Activity, Card, MeterList, PerMonth, Tile, statusRows, useTip } from './Dashboard';
import { ExternalIcon, SearchIcon, SortIcon } from './icons';
import { Field, PanelHeader } from './JobPanel';
import { useIsNarrow } from './JobTable';
import { Dot, Linkified, hostOf, toneOf } from './ui';

const POLL_MS = 30_000;
const SHEET_KEY = 'jl.phdSheet';
const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
const clean = (s: string) => s.trim();

// ---------- which sheet is the PhD tracker ----------

function cachedSheet(): SheetRef | null {
  try {
    return JSON.parse(localStorage.getItem(SHEET_KEY) ?? 'null') as SheetRef | null;
  } catch {
    return null;
  }
}

/** The account's PhD sheet: cached on this device, remembered by the server. Looked up the first time it's needed. */
export function usePhdSheet(active: boolean, account: string) {
  const [sheet, setSheet] = useState<SheetRef | null>(cachedSheet);
  const [lookup, setLookup] = useState<'idle' | 'loading' | 'none'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const looked = useRef('');

  useEffect(() => {
    // Someone else logged in: forget the previous person's sheet.
    looked.current = '';
    setSheet(cachedSheet());
    setLookup('idle');
  }, [account]);

  useEffect(() => {
    if (!active || !account || looked.current === account) return;
    looked.current = account;
    const cached = cachedSheet();
    if (!cached) setLookup('loading');
    loadUserSheet('phd')
      .then((found) => {
        if (found) localStorage.setItem(SHEET_KEY, JSON.stringify(found));
        else localStorage.removeItem(SHEET_KEY);
        setSheet(found);
        setLookup(found ? 'idle' : 'none');
      })
      .catch((e) => {
        looked.current = '';
        if (!cached) {
          setError(e instanceof AuthError ? 'Please log in again.' : e instanceof Error ? e.message : String(e));
          setLookup('none');
        }
      });
  }, [active, account]);

  const connect = async (id: string): Promise<SheetRef | null> => {
    setBusy(true);
    setError(null);
    try {
      const linked = await connectSheet(id, 'phd');
      await ensurePhdTab(linked.id);
      localStorage.setItem(SHEET_KEY, JSON.stringify(linked));
      setSheet(linked);
      setLookup('idle');
      setChanging(false);
      return linked;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  return { sheet, lookup, busy, error, changing, setChanging, connect };
}

// ---------- the app ----------

type Panel = { mode: 'view' | 'edit'; key: string } | { mode: 'new' };
interface Confirm {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

export function PhdApp(props: {
  demo: boolean;
  sheetId: string | null;
  profile: Profile | null;
  onTracker: (t: Tracker) => void;
  onHome: () => void;
  onSettings: () => void;
  onSignUp: () => void;
  onAuthLost: () => void;
  /** A dialog outside this view is open: ignore keyboard shortcuts. */
  paused?: boolean;
}) {
  const { demo, sheetId } = props;
  const store = useMemo<PhdStore | null>(() => (demo ? new PhdDemoStore() : sheetId ? new PhdSheetsStore(sheetId) : null), [demo, sheetId]);
  const today = todayISO();

  const [data, setData] = useState<PhdData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [view, setViewState] = useState<'dashboard' | 'list'>(() => (localStorage.getItem('jl.phd.view') === 'list' ? 'list' : 'dashboard'));
  const [filters, setFilters] = useState<PhdFilters>(emptyPhdFilters);
  const [sort, setSort] = useState<PhdSort>(defaultPhdSort);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const loading = useRef(false);
  const busyRef = useRef(false);
  const toastId = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 9000 : 4500);
  }, []);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof AuthError) props.onAuthLost();
      else toast(e instanceof Error ? e.message : String(e), 'error');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toast],
  );

  const refresh = useCallback(
    async (silent = false) => {
      if (!store || loading.current) return;
      loading.current = true;
      setSyncing(true);
      try {
        setData(await store.load());
        setLastSync(Date.now());
        setLoadError(null);
      } catch (e) {
        if (e instanceof AuthError) props.onAuthLost();
        else if (!silent) setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        loading.current = false;
        setSyncing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );

  useEffect(() => {
    setData(null);
    setPanel(null);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible' && !busyRef.current) void refresh(true);
    };
    const t = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refresh]);

  const mutate = useCallback(
    async <T,>(fn: (s: PhdStore) => Promise<T>): Promise<T> => {
      if (!store) throw new Error('Not connected.');
      setBusy(true);
      busyRef.current = true;
      try {
        const r = await fn(store);
        await refresh(true);
        return r;
      } finally {
        setBusy(false);
        busyRef.current = false;
      }
    },
    [store, refresh],
  );

  const guard = useCallback(
    (fn: () => void) => {
      if (!dirty) return fn();
      setConfirm({
        title: 'Discard your changes?',
        body: 'You have edits that aren’t saved to the sheet yet.',
        confirmLabel: 'Discard',
        danger: true,
        onConfirm: () => {
          setDirty(false);
          fn();
        },
      });
    },
    [dirty],
  );

  const setView = (v: 'dashboard' | 'list') =>
    guard(() => {
      setViewState(v);
      localStorage.setItem('jl.phd.view', v);
      setPanel(null);
      window.scrollTo(0, 0);
    });
  const showList = (f: Partial<PhdFilters>) =>
    guard(() => {
      setFilters({ ...emptyPhdFilters, ...f });
      setViewState('list');
      localStorage.setItem('jl.phd.view', 'list');
      setPanel(null);
      window.scrollTo(0, 0);
    });
  const openNew = () => guard(() => setPanel({ mode: 'new' }));
  const close = () => guard(() => setPanel(null));

  // Keyboard: N new, / search, Esc close.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (confirm || props.paused) return;
      const t = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
      if (e.key === 'Escape' && panel) {
        e.preventDefault();
        close();
      } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          openNew();
        } else if (e.key === '/' && view === 'list') {
          e.preventDefault();
          searchRef.current?.focus();
        } else if ((e.key === 'e' || e.key === 'E') && panel?.mode === 'view') {
          e.preventDefault();
          setPanel({ mode: 'edit', key: panel.key });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const rows = data?.rows ?? [];
  const panelRow = panel && panel.mode !== 'new' ? rows.find((r) => r.key === panel.key) ?? null : null;

  async function save(draft: PhdDraft, force = false): Promise<boolean> {
    if (!panel) return false;
    try {
      if (panel.mode === 'new') {
        const id = await mutate((s) => s.create(draft));
        setDirty(false);
        setPanel({ mode: 'view', key: phdKey(draft.tab, id) });
        toast(`Added ${id} to the sheet.`);
      } else if (panelRow) {
        await mutate((s) => s.update(panelRow, draft, force));
        setDirty(false);
        setPanel({ mode: 'view', key: phdKey(panelRow.tab, clean(draft.id) || panelRow.id) });
        toast('Saved to the sheet.');
      }
      return true;
    } catch (e) {
      if (e instanceof PhdConflictError) {
        setConfirm({
          title: 'Changed in the sheet',
          body: `Someone changed ${e.fields.length === 1 ? 'this field' : 'these fields'} in the sheet after you opened it: ${e.fields.join(', ')}. Save yours over it?`,
          confirmLabel: 'Save mine',
          danger: true,
          onConfirm: () => void save(draft, true),
        });
      } else handleError(e);
      return false;
    }
  }

  async function quickStatus(p: Phd, status: string) {
    // Applying today: fill in the date too, unless it's already there.
    const appliedOn = status === 'Applied' && !p.appliedOn ? today : p.appliedOn;
    setPending((s) => new Set(s).add(p.key));
    setData((d) => d && { ...d, rows: d.rows.map((r) => (r.key === p.key ? { ...r, status, appliedOn } : r)) });
    try {
      await mutate((s) => s.update(p, { ...phdDraftOf(p), status, appliedOn }, true));
      toast(status === 'Applied' && appliedOn !== p.appliedOn ? `Marked as applied today.` : `Status set to ${status}.`);
    } catch (e) {
      handleError(e);
      void refresh(true);
    } finally {
      setPending((s) => {
        const n = new Set(s);
        n.delete(p.key);
        return n;
      });
    }
  }

  function askDelete(p: Phd) {
    setConfirm({
      title: 'Delete this position?',
      body: (
        <>
          This removes row <strong>{p.id}</strong> ({p.position || p.institution}) from the sheet. You can get it back from the sheet’s
          version history.
        </>
      ),
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          await mutate((s) => s.remove(p));
          setPanel(null);
          toast('Deleted from the sheet.');
        } catch (e) {
          handleError(e);
        }
      },
    });
  }

  const topBar = (
    <TopBar
      tracker="phd"
      onTracker={(t) => guard(() => props.onTracker(t))}
      nav={
        <nav className="tabs" aria-label="PhD views">
          <button type="button" className={view === 'dashboard' ? 'tab is-active' : 'tab'} onClick={() => setView('dashboard')}>
            <span className="tab-label">Dashboard</span>
            <span className="tab-label-short">Stats</span>
          </button>
          <button type="button" className={view === 'list' ? 'tab is-active' : 'tab'} onClick={() => setView('list')}>
            <span className="tab-label">Positions</span>
            <span className="tab-label-short">Positions</span>
            <span className="tab-count mono">{rows.length}</span>
          </button>
        </nav>
      }
      list="applied"
      dashboard={false}
      onDashboard={() => undefined}
      counts={{ applied: 0, industry: 0, academia: 0 }}
      onList={() => undefined}
      lastSync={lastSync}
      syncing={syncing}
      demo={demo}
      onRefresh={() => void refresh()}
      onNew={openNew}
      onSettings={props.onSettings}
      profile={props.profile}
      onHome={props.onHome}
      onSignUp={props.onSignUp}
      signUpBusy={false}
    />
  );

  if (!data) {
    return (
      <div className={demo ? 'app is-demo' : 'app'}>
        {topBar}
        <main className="setup">
          <div className="setup-card">
            {loadError ? (
              <>
                <h1 className="setup-title">Couldn’t open the PhD sheet.</h1>
                <p className="field-error">{loadError}</p>
                <div className="row-gap">
                  <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
                    Try again
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={props.onSettings}>
                    Account
                  </button>
                </div>
              </>
            ) : (
              <p className="loading">
                <span className="loading-bar" />
                Loading your {demo ? 'sample PhD positions' : 'PhD sheet'}…
              </p>
            )}
          </div>
        </main>
      </div>
    );
  }

  const shown = sortPhds(filterPhds(rows, filters, today), sort, today);
  const setF = (patch: Partial<PhdFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const onSort = (key: PhdSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'appliedOn' ? 'desc' : 'asc' }));

  return (
    <div className={['app', panel && 'has-panel', demo && 'is-demo'].filter(Boolean).join(' ')}>
      {topBar}
      <div className="workspace">
        <main className="content">
          {view === 'dashboard' ? (
            <PhdDashboard rows={rows} today={today} onShow={showList} onOpen={(p) => guard(() => setPanel({ mode: 'view', key: p.key }))} />
          ) : (
            <>
              <PhdSummary rows={rows} today={today} filters={filters} onFilter={setF} />
              <PhdToolbar data={data} filters={filters} onFilter={setF} shown={shown.length} searchRef={searchRef} />
              {shown.length ? (
                <PhdTable
                  rows={shown}
                  statuses={data.options.status}
                  today={today}
                  sort={sort}
                  onSort={onSort}
                  selectedKey={panel && panel.mode !== 'new' ? panel.key : null}
                  onOpen={(p) => guard(() => setPanel({ mode: 'view', key: p.key }))}
                  onStatus={(p, s) => void quickStatus(p, s)}
                  pending={pending}
                />
              ) : (
                <div className="empty">
                  {rows.length ? (
                    <>
                      <p>Nothing matches these filters.</p>
                      <button type="button" className="link-btn" onClick={() => setFilters(emptyPhdFilters)}>
                        Clear filters
                      </button>
                    </>
                  ) : (
                    <>
                      <p>No positions yet.</p>
                      <button type="button" className="btn btn-primary" onClick={openNew}>
                        Add the first one
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </main>
        {panel && (
          <aside className="panel" tabIndex={-1} aria-label="Position details">
            {panel.mode === 'view' && panelRow ? (
              <PhdView
                p={panelRow}
                today={today}
                busy={busy}
                statuses={data.options.status}
                statusBusy={pending.has(panelRow.key)}
                onStatus={(s) => void quickStatus(panelRow, s)}
                onClose={close}
                onEdit={() => setPanel({ mode: 'edit', key: panelRow.key })}
                onDelete={() => askDelete(panelRow)}
                onApplied={() => void quickStatus(panelRow, 'Applied')}
              />
            ) : panel.mode !== 'new' && !panelRow ? (
              <>
                <PanelHeader kicker="" onClose={close} />
                <div className="panel-body">
                  <p className="muted">This row is no longer in the sheet.</p>
                </div>
              </>
            ) : (
              <PhdForm
                key={panel.mode === 'new' ? 'new' : panelRow!.key}
                original={panel.mode === 'new' ? null : panelRow}
                data={data}
                today={today}
                busy={busy}
                onSave={save}
                onClose={close}
                onCancel={() => guard(() => (panel.mode === 'new' ? setPanel(null) : setPanel({ mode: 'view', key: panel.key })))}
                onDirtyChange={setDirty}
              />
            )}
          </aside>
        )}
      </div>
      {confirm && (
        <Dialog
          title={confirm.title}
          onClose={() => setConfirm(null)}
          actions={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={confirm.danger ? 'btn btn-danger' : 'btn btn-primary'}
                autoFocus
                onClick={() => {
                  const run = confirm.onConfirm;
                  setConfirm(null);
                  run();
                }}
              >
                {confirm.confirmLabel}
              </button>
            </>
          }
        >
          {confirm.body}
        </Dialog>
      )}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}

// ---------- deadline label ----------

export function DaysLeft({ p, today, long }: { p: Phd; today: string; long?: boolean }) {
  const done = !UNAPPLIED.has(p.status);
  const u = urgency(p.deadline, today);
  const text = daysLeftText(p.deadline, today);
  if (!p.deadline) return <span className="faint">{long ? 'Rolling / verify' : 'Rolling'}</span>;
  const short = u === 'expired' ? 'Expired' : text.replace(/ · .*$/, '').replace(' days left', 'd left').replace('Due today', 'Today');
  return (
    <span className={`dl dl-${done ? 'done' : u}`}>
      <span className="mono">{formatShort(p.deadline)}</span>
      {!done && <span className="dl-left">{long ? text : short}</span>}
    </span>
  );
}

// ---------- summary + toolbar ----------

function PhdSummary({ rows, today, filters, onFilter }: {
  rows: Phd[];
  today: string;
  filters: PhdFilters;
  onFilter: (f: Partial<PhdFilters>) => void;
}) {
  const h = phdHeadline(rows, today);
  const figs: { value: number; label: string; filter: Partial<PhdFilters>; tone?: 'due' | 'bad' | 'reply' }[] = [
    { value: h.needToApply, label: 'to apply', filter: { status: 'Need to Apply' } },
    { value: h.preparing, label: 'preparing', filter: { status: 'Preparing' } },
    { value: h.dueSoon, label: 'due in 14 days', filter: { when: 'soon' }, tone: 'due' },
    { value: h.submitted, label: 'submitted', filter: { when: null, status: null } },
    { value: h.interviews, label: 'interviews', filter: { status: 'Interview' }, tone: 'reply' },
  ];
  const isActive = (f: Partial<PhdFilters>) => (f.status ? filters.status === f.status : f.when ? filters.when === f.when : false);
  return (
    <section className="summary" aria-label="Summary">
      {figs.map((f) => {
        const active = isActive(f.filter);
        const inner = (
          <>
            <span className={`fig-value${f.tone && f.value > 0 ? ` fig-${f.tone}` : ''}`}>{f.value}</span>
            <span className="fig-label">{f.label}</span>
          </>
        );
        if (!f.filter.status && !f.filter.when) return <div key={f.label} className="fig">{inner}</div>;
        return (
          <button
            key={f.label}
            type="button"
            className={active ? 'fig fig-btn is-active' : 'fig fig-btn'}
            aria-pressed={active}
            onClick={() => onFilter(active ? { status: null, when: null } : { status: null, when: null, ...f.filter })}
          >
            {inner}
          </button>
        );
      })}
    </section>
  );
}

const WHEN_LABEL: Record<When, string> = {
  soon: 'Due in 14 days',
  overdue: 'Deadline passed',
  rolling: 'No fixed deadline',
  open: 'Not applied yet',
};

function PhdToolbar({ data, filters, onFilter, shown, searchRef }: {
  data: PhdData;
  filters: PhdFilters;
  onFilter: (f: Partial<PhdFilters>) => void;
  shown: number;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { rows, options, tabs } = data;
  const statusCounts = countByField(rows, 'status', options.status).filter((c) => c.key !== 'Not set');
  const countries = countByField(rows, 'country').filter((c) => c.key !== 'Not set');
  const any = Object.entries(filters).some(([k, v]) => (k === 'query' ? !!String(v).trim() : v != null));
  return (
    <div className="toolbar">
      <label className="search">
        <SearchIcon />
        <input
          ref={searchRef}
          type="search"
          placeholder="Search institution, position, supervisor"
          value={filters.query}
          onChange={(e) => onFilter({ query: e.target.value })}
          aria-label="Search"
        />
        <kbd className="hide-narrow">/</kbd>
      </label>
      <select className="select" value={filters.status ?? ''} onChange={(e) => onFilter({ status: e.target.value || null })} aria-label="Filter by status">
        <option value="">All statuses</option>
        {statusCounts.map((c) => (
          <option key={c.key} value={c.key}>
            {c.key} ({c.count})
          </option>
        ))}
      </select>
      <select className="select" value={filters.country ?? ''} onChange={(e) => onFilter({ country: e.target.value || null })} aria-label="Filter by country">
        <option value="">All countries</option>
        {countries.map((c) => (
          <option key={c.key} value={c.key}>
            {c.key} ({c.count})
          </option>
        ))}
      </select>
      <select className="select" value={filters.priority ?? ''} onChange={(e) => onFilter({ priority: e.target.value || null })} aria-label="Filter by priority">
        <option value="">Any priority</option>
        {options.priority.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <select className="select" value={filters.when ?? ''} onChange={(e) => onFilter({ when: (e.target.value || null) as When | null })} aria-label="Filter by deadline">
        <option value="">Any deadline</option>
        {(Object.keys(WHEN_LABEL) as When[]).map((w) => (
          <option key={w} value={w}>
            {WHEN_LABEL[w]}
          </option>
        ))}
      </select>
      {tabs.length > 1 && (
        <select className="select" value={filters.tab ?? ''} onChange={(e) => onFilter({ tab: e.target.value || null })} aria-label="Filter by tab">
          <option value="">All tabs</option>
          {tabs.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      )}
      <span className="toolbar-count mono">
        {any ? `${shown} of ${rows.length}` : `${rows.length}`}
        {any && (
          <button type="button" className="link-btn" onClick={() => onFilter(emptyPhdFilters)}>
            Clear
          </button>
        )}
      </span>
    </div>
  );
}

// ---------- the list ----------

function StatusSelect({ p, statuses, onChange, disabled, className = 'status-select' }: {
  p: Phd;
  statuses: string[];
  onChange: (s: string) => void;
  disabled: boolean;
  className?: string;
}) {
  const all = statuses.includes(p.status) || !p.status ? statuses : [p.status, ...statuses];
  return (
    <label className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <Dot tone={toneOf(p.status)} />
      <select value={p.status} disabled={disabled} aria-label={`Status for ${p.position || p.institution}`} onChange={(e) => onChange(e.target.value)}>
        {!p.status && <option value="">No status</option>}
        {all.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}

interface TableProps {
  rows: Phd[];
  statuses: string[];
  today: string;
  sort: PhdSort;
  onSort: (k: PhdSortKey) => void;
  selectedKey: string | null;
  onOpen: (p: Phd) => void;
  onStatus: (p: Phd, s: string) => void;
  pending: Set<string>;
}

function rowKeys(e: KeyboardEvent<HTMLElement>, p: Phd, onOpen: (p: Phd) => void) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onOpen(p);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    ((e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null)?.focus();
  }
}

const isDim = (p: Phd) => !UNAPPLIED.has(p.status) && !SUBMITTED.has(p.status);

function PhdTable(props: TableProps) {
  const narrow = useIsNarrow();
  const { rows, statuses, today, sort, onSort, selectedKey, onOpen, onStatus, pending } = props;
  if (narrow) {
    return (
      <ul className="cards">
        {rows.map((p) => (
          <li
            key={p.key}
            tabIndex={0}
            className={['card', p.key === selectedKey && 'is-selected', isDim(p) && 'is-dim'].filter(Boolean).join(' ')}
            onClick={() => onOpen(p)}
            onKeyDown={(e) => rowKeys(e, p, onOpen)}
          >
            <div className="card-top">
              <span className="card-emp">{p.institution || 'No institution'}</span>
              <StatusSelect p={p} statuses={statuses} disabled={pending.has(p.key)} onChange={(s) => onStatus(p, s)} />
            </div>
            <div className="card-role">{p.position || 'No position'}</div>
            <div className="card-meta mono">
              {p.country && <span>{p.country}</span>}
              {p.priority && <span>{p.priority}</span>}
              <DaysLeft p={p} today={today} />
            </div>
          </li>
        ))}
      </ul>
    );
  }
  const cols: { key: PhdSortKey; label: string; cls: string }[] = [
    { key: 'institution', label: 'Institution', cls: 'c-inst' },
    { key: 'position', label: 'Position', cls: 'c-pos' },
    { key: 'country', label: 'Country', cls: 'c-country' },
    { key: 'priority', label: 'Priority', cls: 'c-pri' },
    { key: 'status', label: 'Status', cls: 'c-status' },
    { key: 'deadline', label: 'Deadline', cls: 'c-deadline' },
  ];
  return (
    <table className="grid grid-phd">
      <thead>
        <tr>
          {cols.map((c) => {
            const active = sort.key === c.key;
            return (
              <th key={c.key} className={c.cls} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                <button type="button" className="th-btn" onClick={() => onSort(c.key)}>
                  {c.label}
                  <SortIcon dir={active ? sort.dir : null} />
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr
            key={p.key}
            tabIndex={0}
            className={[p.key === selectedKey && 'is-selected', isDim(p) && 'is-dim', pending.has(p.key) && 'is-pending'].filter(Boolean).join(' ')}
            onClick={() => onOpen(p)}
            onKeyDown={(e) => rowKeys(e, p, onOpen)}
          >
            <td className="c-inst">
              <span className="cell-clip" title={p.institution}>
                {p.institution || <span className="faint">No institution</span>}
              </span>
            </td>
            <td className="c-pos">
              <span className="cell-clip" title={p.position}>
                {p.position || <span className="faint">No position</span>}
              </span>
            </td>
            <td className="c-country">{p.country}</td>
            <td className="c-pri">
              <span className={`pri pri-${p.priority.toLowerCase()}`}>{p.priority}</span>
            </td>
            <td className="c-status">
              <StatusSelect p={p} statuses={statuses} disabled={pending.has(p.key)} onChange={(s) => onStatus(p, s)} />
            </td>
            <td className="c-deadline">
              <DaysLeft p={p} today={today} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- details ----------

const Unset = () => <span className="faint">Not set</span>;
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PhdView({ p, today, busy, statuses, statusBusy, onStatus, onClose, onEdit, onDelete, onApplied }: {
  p: Phd;
  statuses: string[];
  statusBusy: boolean;
  onStatus: (status: string) => void;
  today: string;
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onApplied: () => void;
}) {
  return (
    <>
      <PanelHeader kicker={`${p.tab} · ${p.id}`} onClose={onClose} onEdit={onEdit} busy={busy} />
      <div className="panel-body">
        <h2 className="panel-title">{p.institution || <span className="faint">No institution</span>}</h2>
        <p className="panel-role">{p.position || <span className="faint">No position</span>}</p>
        <div className="panel-links">
          <StatusSelect
            p={p}
            statuses={statuses}
            disabled={busy || statusBusy}
            onChange={onStatus}
            className="status-select status-select-btn"
          />
          {p.link && (
            <a className="btn btn-small" href={p.link} target="_blank" rel="noreferrer">
              Open posting <ExternalIcon />
            </a>
          )}
        </div>
        <dl className="facts">
          <Fact label="Deadline">
            {p.deadline ? (
              <>
                {formatLong(p.deadline)}
                <span className={`dl-left dl-${UNAPPLIED.has(p.status) ? urgency(p.deadline, today) : 'done'}`}> · {daysLeftText(p.deadline, today)}</span>
              </>
            ) : (
              <span className="faint">Rolling / verify</span>
            )}
          </Fact>
          <Fact label="Applied">{p.appliedOn ? formatLong(p.appliedOn) : <Unset />}</Fact>
          <Fact label="Priority">{p.priority || <Unset />}</Fact>
          <Fact label="Personal fit">{p.fit || <Unset />}</Fact>
          <Fact label="Country">{p.country || <Unset />}</Fact>
          <Fact label="Category">{p.category || <Unset />}</Fact>
          <Fact label="Ranking">
            {p.ranking ? (
              p.rankingLink ? (
                <a href={p.rankingLink} target="_blank" rel="noreferrer">
                  {p.ranking}
                </a>
              ) : (
                p.ranking
              )
            ) : (
              <Unset />
            )}
          </Fact>
          <Fact label="Posting">
            {p.link ? (
              <a href={p.link} target="_blank" rel="noreferrer" className="break">
                {hostOf(p.link)}
              </a>
            ) : (
              <Unset />
            )}
          </Fact>
        </dl>
        <section className="prose-block">
          <h3>Supervisor / contact</h3>
          {p.supervisor ? (
            <p className="prose">
              <Linkified text={p.supervisor} />
            </p>
          ) : (
            <p className="faint">None yet.</p>
          )}
        </section>
      </div>
      <div className="panel-foot">
        <button type="button" className="btn btn-primary" onClick={onEdit} disabled={busy}>
          Edit
        </button>
        {UNAPPLIED.has(p.status) && (
          <button type="button" className="btn" onClick={onApplied} disabled={busy}>
            Mark as applied
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn btn-danger-quiet" onClick={onDelete} disabled={busy}>
          Delete
        </button>
      </div>
    </>
  );
}

// ---------- add / edit ----------

function PhdForm({ original, data, today, busy, onSave, onClose, onCancel, onDirtyChange }: {
  original: Phd | null;
  data: PhdData;
  today: string;
  busy: boolean;
  onSave: (d: PhdDraft) => Promise<boolean>;
  onClose: () => void;
  onCancel: () => void;
  onDirtyChange: (d: boolean) => void;
}) {
  const { options, tabs, rows } = data;
  const initial = useMemo<PhdDraft>(
    () =>
      original
        ? phdDraftOf(original)
        : {
            tab: tabs[0] ?? 'Europe',
            id: '',
            priority: options.priority[0] ?? 'High',
            fit: '',
            status: options.status[0] ?? 'Need to Apply',
            appliedOn: '',
            country: '',
            institution: '',
            ranking: '',
            rankingLink: '',
            category: '',
            position: '',
            link: '',
            deadline: '',
            supervisor: '',
          },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [d, setD] = useState<PhdDraft>(initial);
  const [tried, setTried] = useState(false);
  const dirty = PHD_FIELDS.some((k) => clean(d[k]) !== clean(initial[k])) || d.tab !== initial.tab;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const set = <K extends keyof PhdDraft>(k: K, v: PhdDraft[K]) => setD((p) => ({ ...p, [k]: v }));
  const isNew = !original;
  const idTaken = clean(d.id) !== '' && clean(d.id) !== (original?.id ?? '') && rows.some((r) => r.id === clean(d.id));
  const missing = !clean(d.institution) && !clean(d.position);
  const categories = useMemo(() => [...new Set(rows.map((r) => r.category).filter(Boolean))].sort(), [rows]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (missing || idTaken || (!isNew && !clean(d.id))) return;
    await onSave(d);
  };

  const select = (k: 'status' | 'priority' | 'fit', list: string[]) => {
    const all = d[k] && !list.includes(d[k]) ? [d[k], ...list] : list;
    return (
      <select value={d[k]} onChange={(e) => onStatusOrPick(k, e.target.value)}>
        {k !== 'status' && <option value="">Not set</option>}
        {all.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    );
  };
  const onStatusOrPick = (k: 'status' | 'priority' | 'fit', v: string) =>
    setD((p) => {
      const next = { ...p, [k]: v };
      if (k === 'status' && SUBMITTED.has(v) && !p.appliedOn && UNAPPLIED.has(initial.status)) next.appliedOn = today;
      return next;
    });

  return (
    <form className="panel-form" onSubmit={submit} noValidate>
      <PanelHeader kicker={isNew ? 'New PhD position' : `Editing · ${original!.id}`} onClose={onClose} onBack={isNew ? undefined : onCancel} />
      <div className="panel-body">
        <Field label="Institution" error={tried && missing ? 'Add an institution or a position.' : undefined}>
          <input value={d.institution} onChange={(e) => set('institution', e.target.value)} autoFocus={isNew} autoComplete="off" />
        </Field>
        <Field label="Position">
          <input value={d.position} onChange={(e) => set('position', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Posting link" hint="The Position cell in the sheet links here.">
          <input type="url" inputMode="url" placeholder="https://" value={d.link} onChange={(e) => set('link', e.target.value)} />
        </Field>
        <div className="field-row two">
          <Field label="Status">{select('status', options.status)}</Field>
          <Field label="Application date">
            <input type="date" value={d.appliedOn} onChange={(e) => set('appliedOn', e.target.value)} />
          </Field>
        </div>
        <div className="field-row two">
          <Field label="Deadline" hint={d.deadline ? daysLeftText(d.deadline, today) : 'Leave empty for rolling / no fixed deadline.'}>
            <input type="date" value={d.deadline} onChange={(e) => set('deadline', e.target.value)} />
          </Field>
          <Field label="Country" hint={options.strict.country && d.country && !options.country.includes(d.country) ? 'New: it will be added to the sheet’s Country list.' : undefined}>
            <input list="phd-countries" value={d.country} onChange={(e) => set('country', e.target.value)} autoComplete="off" />
            <datalist id="phd-countries">
              {options.country.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
        </div>
        <div className="field-row two">
          <Field label="Priority">{select('priority', options.priority)}</Field>
          <Field label="Personal fit">{select('fit', options.fit)}</Field>
        </div>
        <Field label="Category">
          <input list="phd-categories" value={d.category} onChange={(e) => set('category', e.target.value)} autoComplete="off" />
          <datalist id="phd-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <div className="field-row two">
          <Field label="Ranking">
            <input value={d.ranking} placeholder="QS 2027 #110" onChange={(e) => set('ranking', e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Ranking link">
            <input type="url" inputMode="url" placeholder="https://" value={d.rankingLink} onChange={(e) => set('rankingLink', e.target.value)} />
          </Field>
        </div>
        <Field label="Supervisor / email">
          <textarea rows={3} value={d.supervisor} onChange={(e) => set('supervisor', e.target.value)} />
        </Field>
        <div className="field-row two">
          <Field
            label="ID"
            error={tried && idTaken ? 'Another position already has this ID.' : tried && !isNew && !clean(d.id) ? 'The ID can’t be empty.' : undefined}
            hint={isNew ? 'Leave empty for the next PHD-number.' : 'Rows are matched by ID, so keep it unique.'}
          >
            <input className="mono" value={d.id} onChange={(e) => set('id', e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          {isNew && tabs.length > 1 && (
            <Field label="Tab">
              <select value={d.tab} onChange={(e) => set('tab', e.target.value)}>
                {tabs.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <p className="hint">Days Left / Status is worked out by the sheet from the deadline.</p>
      </div>
      <div className="panel-foot">
        <button type="submit" className="btn btn-primary" disabled={busy || (!dirty && !isNew)}>
          {busy ? 'Saving…' : isNew ? 'Add to sheet' : 'Save changes'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <span className="grow" />
        {dirty && <span className="faint small">Unsaved changes</span>}
      </div>
    </form>
  );
}

// ---------- dashboard ----------

function PhdDashboard({ rows, today, onShow, onOpen }: {
  rows: Phd[];
  today: string;
  onShow: (f: Partial<PhdFilters>) => void;
  onOpen: (p: Phd) => void;
}) {
  const h = useMemo(() => phdHeadline(rows, today), [rows, today]);
  const submitted = useMemo(() => rows.filter((r) => SUBMITTED.has(r.status)), [rows]);
  const unapplied = useMemo(() => rows.filter((r) => UNAPPLIED.has(r.status)), [rows]);
  const next = useMemo(() => upcoming(rows, today, 8), [rows, today]);
  const { bind, node } = useTip();
  const countries = countByField(rows, 'country').filter((c) => c.key !== 'Not set');
  const show = (f: Partial<PhdFilters>) => () => onShow(f);

  return (
    <div className="dash">
      <section className="dash-hero" aria-label="Totals">
        <div className="hero">
          <span className="hero-value">{fmt(h.total)}</span>
          <span className="hero-label">
            PhD positions in {plural(h.countries, 'country', 'countries')}
            <span className="muted"> · {fmt(h.submitted)} submitted</span>
          </span>
        </div>
        <div className="tiles">
          <Tile label="Need to apply" value={fmt(h.needToApply)} onClick={h.needToApply ? show({ status: 'Need to Apply' }) : undefined} />
          <Tile label="Preparing" value={fmt(h.preparing)} onClick={h.preparing ? show({ status: 'Preparing' }) : undefined} />
          <Tile
            label="Due in 14 days"
            value={fmt(h.dueSoon)}
            tone={h.dueSoon ? 'due' : undefined}
            note="not applied yet"
            onClick={h.dueSoon ? show({ when: 'soon' }) : undefined}
          />
          <Tile
            label="Deadline passed"
            value={fmt(h.overdue)}
            tone={h.overdue ? 'bad' : undefined}
            note="not applied"
            onClick={h.overdue ? show({ when: 'overdue' }) : undefined}
          />
          <Tile label="No fixed deadline" value={fmt(h.rolling)} note="rolling / verify" onClick={h.rolling ? show({ when: 'rolling' }) : undefined} />
          <Tile
            label="High priority"
            value={fmt(h.highUnapplied)}
            note="not applied yet"
            onClick={h.highUnapplied ? show({ priority: 'High', when: 'open' }) : undefined}
          />
          <Tile label="Submitted" value={fmt(h.submitted)} note={`${fmt(h.appliedThisMonth)} this month`} />
          <Tile label="Under review" value={fmt(h.underReview)} note="incl. waitlisted" />
          <Tile label="Interviews" value={fmt(h.interviews)} tone={h.interviews ? 'reply' : undefined} onClick={h.interviews ? show({ status: 'Interview' }) : undefined} />
          <Tile label="Offers" value={fmt(h.offers)} tone={h.offers ? 'ok' : undefined} note={`${fmt(h.rejected)} rejected`} />
        </div>
      </section>

      <Card title="Deadlines coming up" sub="Not applied yet, soonest first">
        {next.length ? (
          <ul className="deadlines">
            {next.map((p) => (
              <li key={p.key}>
                <button type="button" className="deadline-row" onClick={() => onOpen(p)}>
                  <DaysLeft p={p} today={today} />
                  <span className="deadline-text">
                    <strong>{p.institution}</strong>
                    <span className="muted">{p.position}</span>
                  </span>
                  <span className={`pri pri-${p.priority.toLowerCase()}`}>{p.priority}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No upcoming deadlines for positions you haven’t applied to.</p>
        )}
      </Card>

      <Activity applied={submitted} today={today} bind={bind} />

      <div className="dash-two">
        <Card title="Every status" sub="Click one to see those positions">
          <MeterList
            bind={bind}
            unit="position"
            total={h.total}
            rows={statusRows(countByField(rows, 'status', ['Need to Apply', 'Preparing', 'Applied', 'Under Review', 'Interview', 'Waitlisted', 'Offer', 'Accepted', 'Rejected', 'Withdrawn', 'Canceled', 'Not Pursuing']).map((c) => ({ status: c.key, count: c.count }))).filter(
              (r) => r.count > 0 || ['Need to Apply', 'Preparing', 'Applied', 'Interview', 'Offer'].includes(r.key),
            )}
            onPick={(status) => onShow({ status })}
          />
        </Card>
        <Card title="By country" sub={`${fmt(unapplied.length)} not applied yet · click one to see them`}>
          <MeterList
            bind={bind}
            unit="position"
            total={h.total}
            rows={countries.map((c) => ({ key: c.key, text: c.key, label: c.key, count: c.count }))}
            onPick={(country) => onShow({ country })}
          />
        </Card>
      </div>

      <div className="dash-two">
        <PerMonth applied={submitted} today={today} bind={bind} />
        <Card title="Priority and fit" sub="Positions not applied to yet">
          <MeterList
            bind={bind}
            unit="position"
            total={unapplied.length}
            rows={countByField(unapplied, 'priority', ['High', 'Medium', 'Low']).map((c) => ({ key: c.key, text: `${c.key} priority`, label: `${c.key} priority`, count: c.count }))}
            onPick={(priority) => onShow({ priority, when: 'open' })}
          />
          <MeterList
            bind={bind}
            unit="position"
            total={unapplied.length}
            rows={countByField(unapplied, 'fit', ['Exceptional', 'Very Strong', 'Strong', 'Moderate', 'Weak'])
              .filter((c) => c.count > 0)
              .map((c) => ({ key: c.key, text: `${c.key} fit`, label: `${c.key} fit`, count: c.count }))}
          />
        </Card>
      </div>
      {node}
    </div>
  );
}
