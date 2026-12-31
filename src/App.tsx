import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApplyDialog, Dialog, Summary, Toasts, Toolbar, TopBar, type Toast, type Tracker } from './components/Chrome';
import { PhdApp, usePhdSheet } from './components/PhdApp';
import { NotesApp } from './components/NotesApp';
import { DemoNotesStore } from './lib/notes';
import { PhdDemoStore } from './lib/phdStore';
import { JobPanel, type PanelState } from './components/JobPanel';
import { Dashboard } from './components/Dashboard';
import { JobTable } from './components/JobTable';
import { Landing } from './components/Landing';
import { AccountDialog, AuthScreen, ConnectSheet, type AuthMode } from './components/Setup';
import { connectSheet, ensureTrackerTabs, loadUserSheet } from './lib/account';
import { AuthError, checkSession, logOut, onAuthChange, savedProfile, type Profile } from './lib/api';
import { backendReady, cacheSheet, loadCachedSheet, loadConfig, saveConfig, type AppConfig, type Mode, type SheetRef } from './lib/config';
import { todayISO } from './lib/dates';
import { jobKey } from './lib/derive';
import { DemoStore } from './lib/demoStore';
import { HEADERS, LISTS, listDef } from './lib/schema';
import { SheetsStore } from './lib/sheetsStore';
import { ConflictError, draftOf, type DataStore, type Job, type JobDraft, type ListKind } from './lib/types';
import { defaultSort, emptyFilters, filterJobs, sortJobs, type Filters, type Sort, type SortKey } from './lib/view';

const POLL_MS = 30_000;

interface Confirm {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  extra?: { label: string; run: () => void };
}

const byList = <T,>(make: (l: ListKind) => T) =>
  Object.fromEntries(LISTS.map((l) => [l.kind, make(l.kind)])) as Record<ListKind, T>;

export default function App() {
  const [config, setConfig] = useState<AppConfig>(loadConfig);
  /** Jobs or PhD (two trackers, each with its own sheet), or notes (kept in the job sheet). */
  const [tracker, setTrackerState] = useState<Tracker>(() => {
    const t = localStorage.getItem('jl.tracker');
    return t === 'phd' || t === 'notes' ? t : 'jobs';
  });
  /** Bumped to reload the PhD tracker from scratch (after resetting sample data). */
  const [phdEpoch, setPhdEpoch] = useState(0);
  // Account (username + password). A saved login is used right away and checked in the background.
  const [profile, setProfile] = useState<Profile | null>(() => (backendReady() ? savedProfile() : null));
  const [session, setSession] = useState<'in' | 'out'>(() => (profile ? 'in' : 'out'));
  const authed = session === 'in';
  /** Sign up / log in screen opened from the landing page or the sample data. */
  const [authView, setAuthView] = useState<AuthMode | null>(null);

  // The signed-in user's tracker sheet: cached here, remembered by the server.
  const [sheet, setSheet] = useState<SheetRef | null>(loadCachedSheet);
  const [sheetLookup, setSheetLookup] = useState<'idle' | 'loading' | 'none'>('idle');
  const [changingSheet, setChangingSheet] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const lookedUp = useRef(false);
  const phd = usePhdSheet(config.mode === 'sheets' && session === 'in' && tracker === 'phd', session === 'in' ? profile?.username ?? '' : '');

  const store = useMemo<DataStore | null>(() => {
    if (config.mode === 'demo') return new DemoStore();
    if (config.mode === 'sheets' && sheet) return new SheetsStore(sheet.id);
    return null;
  }, [config.mode, sheet?.id]);

  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);

  const [list, setListState] = useState<ListKind>(() => {
    const saved = localStorage.getItem('jl.list') as ListKind | null;
    return saved && LISTS.some((l) => l.kind === saved) ? saved : 'applied';
  });
  const [dashboard, setDashboard] = useState(() => localStorage.getItem('jl.list') === 'dashboard');
  const [filters, setFilters] = useState(() => byList<Filters>(() => emptyFilters));
  const [sorts, setSorts] = useState(() => byList(defaultSort));

  const [panel, setPanel] = useState<PanelState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingKeys, setPendingKeys] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  /** A To apply job becoming Applied: the dialog that asks for the email used. */
  const [applying, setApplying] = useState<{ job: Job; fromStatusMenu: boolean } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const searchRef = useRef<HTMLInputElement>(null);
  const loadingRef = useRef(false);
  const busyRef = useRef(false);
  const toastId = useRef(0);

  // ---------- helpers ----------

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok', action?: Toast['action']) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 9000 : 4500);
  }, []);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof AuthError) {
        setSession('out');
        toast('Please log in again.', 'error');
      } else {
        toast(e instanceof Error ? e.message : String(e), 'error');
      }
    },
    [toast],
  );

  const ready = !!store && (store.kind === 'demo' || authed);

  const refresh = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!store || loadingRef.current) return;
      loadingRef.current = true;
      setSyncing(true);
      try {
        const data = await store.load();
        setJobs(data);
        setLastSync(Date.now());
        setLoadError(null);
      } catch (e) {
        if (e instanceof AuthError) {
          setSession('out');
        } else if (!opts.silent) {
          setLoadError(e instanceof Error ? e.message : String(e));
          handleError(e);
        }
      } finally {
        loadingRef.current = false;
        setSyncing(false);
      }
    },
    [store, handleError],
  );

  // First load, and whenever the sheet or mode changes.
  useEffect(() => {
    setJobs(null);
    setLoadError(null);
    setPanel(null);
    if (ready) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, ready]);

  // Background sync: every 30 s while the page is visible, and on coming back to it.
  useEffect(() => {
    if (!ready || tracker !== 'jobs') return;
    const tick = () => {
      if (document.visibilityState === 'visible' && !busyRef.current) void refresh({ silent: true });
    };
    const t = setInterval(tick, POLL_MS);
    const onVis = () => {
      if (document.visibilityState === 'visible' && (!lastSync || Date.now() - lastSync > POLL_MS)) tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [ready, refresh, lastSync, tracker]);

  // Keep track of the logged-in account. Sessions last 90 days from the last visit.
  useEffect(() => {
    if (!backendReady()) return;
    const sub = onAuthChange((p) => {
      // Someone logged in or out: forget the previous person's sheet and view.
      lookedUp.current = false;
      setSheet(loadCachedSheet());
      setSheetLookup('idle');
      setJobs(null);
      setProfile(p);
      setSession(p ? 'in' : 'out');
    });
    if (savedProfile()) {
      void checkSession().then((p) => {
        if (!p) {
          setProfile(null);
          setSession('out');
        } else setProfile(p);
      });
    }
    return () => {
      sub.unsubscribe();
    };
  }, []);

  // Just signed up or logged in from the sign-up screen: open the tracker in place of that screen.
  useEffect(() => {
    if (session === 'in' && authView) {
      setAuthView(null);
      applyConfig({ ...config, mode: 'sheets' });
      history.replaceState({ jl: 'sheets' }, '', '#app');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, authView]);

  // Browser Back / Forward move between the landing page and the app.
  useEffect(() => {
    // Opened straight into the app (a returning visit): put the landing page one step back.
    const start = loadConfig().mode;
    if (start && !history.state?.jl) {
      history.replaceState(null, '', location.pathname + location.search);
      history.pushState({ jl: start }, '', start === 'demo' ? '#demo' : '#app');
    }
    const onPop = () => {
      const jl = (history.state?.jl ?? null) as Mode | 'auth' | null;
      const want: Mode | null = jl === 'auth' ? null : jl;
      setAuthView(jl === 'auth' ? (location.hash === '#signup' ? 'signup' : 'login') : null);
      setPanel(null);
      setAccountOpen(false);
      setConfirm(null);
      setDirty(false);
      setConfig((c) => {
        if (c.mode === want) return c;
        const next = { ...c, mode: want };
        saveConfig(next);
        return next;
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // After sign-in, find which sheet is this person's (once per session, so other devices' changes are picked up).
  useEffect(() => {
    if (config.mode !== 'sheets' || !authed || lookedUp.current) return;
    lookedUp.current = true;
    const cached = loadCachedSheet();
    if (!cached) setSheetLookup('loading');
    loadUserSheet()
      .then((found) => {
        if (found) {
          if (found.id !== cached?.id || found.title !== cached?.title) {
            cacheSheet(found);
            setSheet(found);
          }
          setSheetLookup('idle');
        } else {
          cacheSheet(null);
          setSheet(null);
          setSheetLookup('none');
        }
      })
      .catch((e) => {
        lookedUp.current = false;
        if (e instanceof AuthError) setSession('out');
        else if (!cached) {
          setSheetError(e instanceof Error ? e.message : String(e));
          setSheetLookup('none');
        }
      });
  }, [config.mode, authed]);

  /** Run a write, then reload from the source so formulas and IDs are fresh. */
  const mutate = useCallback(
    async <T,>(fn: (s: DataStore) => Promise<T>): Promise<T> => {
      if (!store) throw new Error('Not connected.');
      setBusy(true);
      busyRef.current = true;
      try {
        const r = await fn(store);
        await refresh({ silent: true });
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
        cancelLabel: 'Keep editing',
        danger: true,
        onConfirm: () => {
          setDirty(false);
          fn();
        },
      });
    },
    [dirty],
  );

  // ---------- actions ----------

  const setList = (l: ListKind) =>
    guard(() => {
      setListState(l);
      setDashboard(false);
      localStorage.setItem('jl.list', l);
      setPanel(null);
    });

  const openDashboard = () =>
    guard(() => {
      setDashboard(true);
      localStorage.setItem('jl.list', 'dashboard');
      setPanel(null);
    });

  /** From the dashboard: open a list with a filter applied. */
  const showList = (l: ListKind, filter: Partial<Filters>) =>
    guard(() => {
      setFilters((all) => ({ ...all, [l]: { ...emptyFilters, ...filter } }));
      setListState(l);
      setDashboard(false);
      localStorage.setItem('jl.list', l);
      setPanel(null);
      window.scrollTo(0, 0);
    });

  const openJob = (j: Job) => guard(() => setPanel({ mode: 'view', key: j.key }));
  const openNew = () => guard(() => setPanel({ mode: 'new', list }));
  const closePanel = () => guard(() => setPanel(null));

  const panelJob = panel && panel.mode !== 'new' ? jobs?.find((j) => j.key === panel.key) ?? null : null;

  async function saveDraft(draft: JobDraft, force = false): Promise<boolean> {
    if (!panel) return false;
    try {
      if (panel.mode === 'new') {
        const target = panel.list;
        const id = await mutate((s) => s.create(target, draft));
        setDirty(false);
        setPanel({ mode: 'view', key: jobKey(target, id) });
        toast(`Added ${id} to the ${listDef(target).tab} tab.`);
      } else if (panelJob) {
        await mutate((s) => s.update(panelJob, draft, force));
        setDirty(false);
        setPanel({ mode: 'view', key: jobKey(panelJob.list, draft.id.trim()) });
        toast('Saved to the sheet.');
        if (panelJob.list !== 'applied' && panelJob.status !== 'Applied' && draft.status === 'Applied') {
          const saved: Job = { ...panelJob, ...draft, id: draft.id.trim() };
          setConfirm({
            title: 'Add it to the Applied list too?',
            body: (
              <>
                Copy <strong>{saved.role || saved.employer}</strong> into the Applied list with a new Job ID
                {saved.emailUsed ? <> and the email {saved.emailUsed}</> : null}?
              </>
            ),
            confirmLabel: 'Add to Applied',
            cancelLabel: 'Not now',
            onConfirm: () => void doMarkApplied(saved, saved.emailUsed, saved.appliedOn || todayISO()),
          });
        }
      }
      return true;
    } catch (e) {
      if (e instanceof ConflictError) {
        setConfirm({
          title: 'Changed in the sheet',
          body: (
            <>
              <strong>{e.fields.map((f) => HEADERS[f]).join(', ')}</strong> changed in the sheet after you opened this application.
              Save your version over it?
            </>
          ),
          confirmLabel: 'Save my version',
          cancelLabel: 'Keep editing',
          onConfirm: () => void saveDraft(draft, true),
        });
      } else {
        handleError(e);
      }
      return false;
    }
  }

  async function setStatus(job: Job, status: string, emailUsed?: string) {
    const extra = emailUsed === undefined ? {} : { emailUsed: emailUsed.trim() };
    setPendingKeys((p) => new Set(p).add(job.key));
    setJobs((js) => js?.map((j) => (j.key === job.key ? { ...j, status, ...extra } : j)) ?? js);
    try {
      await mutate((s) => s.update(job, { ...draftOf(job), status, ...extra }, true));
      toast(`${job.role || job.employer}: ${status}.`);
    } catch (e) {
      handleError(e);
      void refresh({ silent: true });
    } finally {
      setPendingKeys((p) => {
        const n = new Set(p);
        n.delete(job.key);
        return n;
      });
    }
  }

  async function toggleFavourite(job: Job) {
    const on = !job.favourite;
    setPendingKeys((p) => new Set(p).add(job.key));
    setJobs((js) => js?.map((j) => (j.key === job.key ? { ...j, favourite: on } : j)) ?? js);
    try {
      await mutate((s) => s.setFavourite(job, on));
    } catch (e) {
      handleError(e);
      void refresh({ silent: true });
    } finally {
      setPendingKeys((p) => {
        const n = new Set(p);
        n.delete(job.key);
        return n;
      });
    }
  }

  function quickStatus(job: Job, status: string) {
    if (job.list !== 'applied' && status === 'Applied') {
      setApplying({ job, fromStatusMenu: true });
      return;
    }
    void setStatus(job, status);
  }

  async function doMarkApplied(job: Job, emailUsed?: string, appliedOn = todayISO()) {
    try {
      const id = await mutate((s) => s.markApplied(job, appliedOn, emailUsed));
      toast(`Added to Applied as ${id}.`, 'ok', {
        label: 'Open',
        run: () => {
          setListState('applied');
          setPanel({ mode: 'view', key: jobKey('applied', id) });
        },
      });
    } catch (e) {
      handleError(e);
    }
  }

  function askMarkApplied(job: Job) {
    setApplying({ job, fromStatusMenu: false });
  }

  /** Emails already used in the sheet, most used first, for the "which email" suggestions. */
  const knownEmails = useMemo(() => {
    const n = new Map<string, number>();
    for (const j of jobs ?? []) {
      const e = j.emailUsed.trim();
      if (e.includes('@') && e.length < 80) n.set(e, (n.get(e) ?? 0) + 1);
    }
    return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)!);
  }, [jobs]);

  function askDelete(job: Job) {
    setConfirm({
      title: 'Delete this application?',
      body: (
        <>
          <strong>
            {job.employer}
            {job.employer && job.role ? ' · ' : ''}
            {job.role}
          </strong>{' '}
          will be removed from the {listDef(job.list).tab} tab{store?.kind === 'sheets' ? ' of your Google Sheet' : ''}. You can
          only get it back from the sheet’s version history.
        </>
      ),
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          await mutate((s) => s.remove(job));
          setPanel(null);
          toast('Deleted.');
        } catch (e) {
          handleError(e);
        }
      },
    });
  }

  async function doLogOut() {
    guard(async () => {
      await logOut().catch(() => {});
      lookedUp.current = false;
      setSheet(null);
      setSheetLookup('idle');
      setSheetError(null);
      setChangingSheet(false);
      setJobs(null);
      setAccountOpen(false);
      applyConfig({ ...config, mode: null });
      if (history.state?.jl) history.replaceState(null, '', location.pathname + location.search);
      toast('Logged out.');
    });
  }

  /** Show the sign-up or log-in screen. From the app, it takes that page's place in the history. */
  function openAuth(m: AuthMode) {
    guard(() => {
      setAccountOpen(false);
      setPanel(null);
      const fromApp = !!config.mode && !!history.state?.jl;
      applyConfig({ ...config, mode: null });
      setAuthView(m);
      if (fromApp) history.replaceState({ jl: 'auth' }, '', '#' + m);
      else history.pushState({ jl: 'auth' }, '', '#' + m);
    });
  }

  function applyConfig(c: AppConfig) {
    saveConfig(c);
    setConfig(c);
  }

  // ---------- navigation: landing page <-> app, with a browser history step ----------

  /** Open the app (sample data or your tracker). Browser Back returns to the landing page. */
  function enter(mode: Mode) {
    setAccountOpen(false);
    applyConfig({ ...config, mode });
    if (history.state?.jl !== mode) history.pushState({ jl: mode }, '', mode === 'demo' ? '#demo' : '#app');
  }

  /** Back to the landing page. */
  function goHome() {
    guard(() => {
      setPanel(null);
      setAccountOpen(false);
      if (history.state?.jl) history.back();
      else {
        setAuthView(null);
        applyConfig({ ...config, mode: null });
      }
    });
  }

  async function doConnect(sheetId: string) {
    setSheetBusy(true);
    setSheetError(null);
    try {
      const linked = await connectSheet(sheetId);
      const { title, added } = await ensureTrackerTabs(linked.id);
      const s = { id: linked.id, title };
      cacheSheet(s);
      setSheetLookup('idle');
      setChangingSheet(false);
      setSheet(s);
      toast(added.length ? `Connected “${title}”. Added the ${added.join(', ')} tab${added.length > 1 ? 's' : ''}.` : `Connected “${title}”.`);
    } catch (e) {
      if (e instanceof AuthError) setSession('out');
      else setSheetError(e instanceof Error ? e.message : String(e));
    } finally {
      setSheetBusy(false);
    }
  }

  // ---------- keyboard ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (confirm || accountOpen || applying || tracker !== 'jobs') return;
      const t = e.target as HTMLElement;
      const typing = t.closest('input, textarea, select, [contenteditable="true"]');
      if (e.key === 'Escape') {
        if (!panel) return;
        if (panel.mode === 'edit') {
          if (!dirty) setPanel({ mode: 'view', key: panel.key });
        } else if (!dirty) setPanel(null);
        return;
      }
      if (typing) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openNew();
      } else if ((e.key === 'e' || e.key === 'E') && panel?.mode === 'view' && panelJob) {
        e.preventDefault();
        setPanel({ mode: 'edit', key: panel.key });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const switchTracker = (t: Tracker) =>
    guard(() => {
      setTrackerState(t);
      localStorage.setItem('jl.tracker', t);
      setPanel(null);
      setDirty(false);
      window.scrollTo(0, 0);
      if (t === 'jobs' && ready) void refresh({ silent: true });
    });

  // ---------- screens ----------

  const settings = accountOpen && (
    <AccountDialog
      demo={config.mode === 'demo'}
      profile={profile}
      sheet={sheet}
      phdSheet={phd.sheet}
      onChangePhdSheet={() => {
        setAccountOpen(false);
        phd.setChanging(true);
        switchTracker('phd');
      }}
      onClose={() => setAccountOpen(false)}
      onLogOut={() => void doLogOut()}
      onChangeSheet={() => {
        setAccountOpen(false);
        setSheetError(null);
        setChangingSheet(true);
      }}
      onDemo={() => enter('demo')}
      onSignUp={() => (authed ? enter('sheets') : openAuth('signup'))}
      onLogIn={() => (authed ? enter('sheets') : openAuth('login'))}
      onResetDemo={() => {
        DemoStore.reset();
        PhdDemoStore.reset();
        DemoNotesStore.reset();
        setPhdEpoch((n) => n + 1);
        setAccountOpen(false);
        void refresh();
        toast('Sample data reset.');
      }}
    />
  );

  if (!config.mode) {
    if (authView && !authed) return <AuthScreen key={authView} initial={authView} onHome={goHome} />;
    return (
      <Landing
        account={authed ? profile : null}
        onSignUp={() => openAuth('signup')}
        onLogIn={() => openAuth('login')}
        onOpen={() => enter('sheets')}
        onDemo={() => enter('demo')}
      />
    );
  }

  const loadingCard = (text: string) => (
    <main className="setup">
      <div className="setup-card">
        <p className="loading">
          <span className="loading-bar" />
          {text}
        </p>
      </div>
    </main>
  );

  if (config.mode === 'sheets') {
    if (session === 'out') return <AuthScreen key="login" initial="login" onHome={goHome} />;
    if (!sheet || changingSheet) {
      if (!changingSheet && sheetLookup !== 'none') return loadingCard('Finding your tracker…');
      return (
        <ConnectSheet
          profile={profile}
          busy={sheetBusy}
          error={sheetError}
          onConnect={(id) => void doConnect(id)}
          onCancel={changingSheet && sheet ? () => setChangingSheet(false) : undefined}
          onLogOut={() => void doLogOut()}
          onHome={goHome}
        />
      );
    }
  }

  // Notes live in a Notes tab of the job tracker sheet.
  if (tracker === 'notes') {
    const demo = config.mode === 'demo';
    return (
      <>
        <NotesApp
          key={`${config.mode}:${sheet?.id ?? ''}:${phdEpoch}`}
          demo={demo}
          sheetId={demo ? null : sheet!.id}
          profile={demo ? null : profile}
          paused={accountOpen}
          onTracker={switchTracker}
          onHome={goHome}
          onSettings={() => setAccountOpen(true)}
          onSignUp={() => openAuth('signup')}
          onAuthLost={() => setSession('out')}
        />
        {settings}
      </>
    );
  }

  if (tracker === 'phd') {
    const demo = config.mode === 'demo';
    if (!demo && (!phd.sheet || phd.changing)) {
      if (!phd.changing && phd.lookup !== 'none') return loadingCard('Finding your PhD tracker…');
      return (
        <>
          <ConnectSheet
            phd
            profile={profile}
            busy={phd.busy}
            error={phd.error}
            onConnect={(id) =>
              void phd.connect(id).then((s) => {
                if (s) toast(`Connected “${s.title}” as your PhD tracker.`);
              })
            }
            onCancel={phd.changing && phd.sheet ? () => phd.setChanging(false) : () => switchTracker('jobs')}
            cancelLabel={phd.changing && phd.sheet ? 'Keep my current PhD sheet' : 'Back to my job tracker'}
            onLogOut={() => void doLogOut()}
            onHome={goHome}
          />
          <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
        </>
      );
    }
    return (
      <>
        <PhdApp
          key={`${config.mode}:${phd.sheet?.id ?? ''}:${phdEpoch}`}
          demo={demo}
          sheetId={demo ? null : phd.sheet!.id}
          profile={demo ? null : profile}
          paused={accountOpen}
          onTracker={switchTracker}
          onHome={goHome}
          onSettings={() => setAccountOpen(true)}
          onSignUp={() => openAuth('signup')}
          onAuthLost={() => setSession('out')}
        />
        {settings}
        <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      </>
    );
  }

  if (!jobs) {
    return (
      <main className="setup">
        <div className="setup-card">
          {loadError ? (
            <>
              <h1 className="setup-title">Couldn’t open the sheet.</h1>
              <p className="field-error">{loadError}</p>
              <div className="row-gap">
                <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
                  Try again
                </button>
                {config.mode === 'sheets' && (
                  <button type="button" className="btn" onClick={() => setChangingSheet(true)}>
                    Connect a different sheet
                  </button>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => setAccountOpen(true)}>
                  Account
                </button>
              </div>
            </>
          ) : (
            <p className="loading">
              <span className="loading-bar" />
              Loading your {config.mode === 'demo' ? 'sample data' : 'sheet'}…
            </p>
          )}
        </div>
        {settings}
      </main>
    );
  }

  const listJobs = jobs.filter((j) => j.list === list);
  const f = filters[list];
  const sort = sorts[list];
  const shown = sortJobs(filterJobs(listJobs, f), sort);
  const counts = byList((l) => jobs.filter((j) => j.list === l).length);
  const setF = (patch: Partial<Filters>) => setFilters((all) => ({ ...all, [list]: { ...all[list], ...patch } }));
  const onSort = (key: SortKey) =>
    setSorts((all) => {
      const cur = all[list];
      const next: Sort =
        cur.key === key
          ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
          : { key, dir: key === 'appliedOn' || key === 'id' ? 'desc' : 'asc' };
      return { ...all, [list]: next };
    });

  return (
    <div className={['app', panel && 'has-panel', config.mode === 'demo' && 'is-demo'].filter(Boolean).join(' ')}>
      <TopBar
        tracker="jobs"
        onTracker={switchTracker}
        list={list}
        dashboard={dashboard}
        onDashboard={openDashboard}
        counts={counts}
        onList={setList}
        lastSync={lastSync}
        syncing={syncing}
        demo={config.mode === 'demo'}
        onRefresh={() => void refresh()}
        onNew={openNew}
        onSettings={() => setAccountOpen(true)}
        profile={config.mode === 'sheets' ? profile : null}
        onHome={goHome}
        onSignUp={() => openAuth('signup')}
        signUpBusy={false}
      />
      <div className="workspace">
        {dashboard ? (
          <main className="content">
            <Dashboard jobs={jobs} today={todayISO()} onShow={showList} />
          </main>
        ) : (
          <main className="content">
            <Summary list={list} jobs={listJobs} filters={f} onFilter={setF} />
            <Toolbar
              jobs={listJobs}
              statuses={listDef(list).statuses}
              filters={f}
              onFilter={setF}
              shown={shown.length}
              searchRef={searchRef}
            />
            {shown.length ? (
              <JobTable
                list={list}
                jobs={shown}
                sort={sort}
                onSort={onSort}
                selectedKey={panel && panel.mode !== 'new' ? panel.key : null}
                onOpen={openJob}
                onQuickStatus={quickStatus}
                onFavourite={(j) => void toggleFavourite(j)}
                pendingKeys={pendingKeys}
              />
            ) : (
              <div className="empty">
                {listJobs.length ? (
                  <>
                    <p>Nothing matches these filters.</p>
                    <button type="button" className="link-btn" onClick={() => setF({ query: '', status: null, nextAction: null })}>
                      Clear filters
                    </button>
                  </>
                ) : (
                  <>
                    <p>Nothing here yet.</p>
                    <button type="button" className="btn btn-primary" onClick={openNew}>
                      Add the first one
                    </button>
                  </>
                )}
              </div>
            )}
          </main>
        )}
        {panel && (
          <JobPanel
            state={panel}
            job={panelJob}
            jobs={jobs}
            busy={busy}
            onClose={closePanel}
            onEdit={() => panel.mode !== 'new' && setPanel({ mode: 'edit', key: panel.key })}
            onCancelEdit={() => guard(() => panel.mode !== 'new' && setPanel({ mode: 'view', key: panel.key }))}
            onSave={(d) => saveDraft(d)}
            onDelete={() => panelJob && askDelete(panelJob)}
            onMarkApplied={() => panelJob && askMarkApplied(panelJob)}
            onFavourite={() => panelJob && void toggleFavourite(panelJob)}
            onStatus={(s) => panelJob && quickStatus(panelJob, s)}
            statusBusy={!!panelJob && pendingKeys.has(panelJob.key)}
            onOpenKey={(key) => {
              setListState('applied');
              setDashboard(false);
              setPanel({ mode: 'view', key });
            }}
            onDirtyChange={setDirty}
          />
        )}
      </div>

      {applying && (
        <ApplyDialog
          job={applying.job}
          emails={knownEmails}
          onClose={() => setApplying(null)}
          onAdd={(email) => {
            setApplying(null);
            void doMarkApplied(applying.job, email);
          }}
          onOnlyStatus={
            applying.fromStatusMenu
              ? (email) => {
                  setApplying(null);
                  void setStatus(applying.job, 'Applied', email);
                }
              : undefined
          }
        />
      )}
      {confirm && (
        <Dialog
          title={confirm.title}
          onClose={() => setConfirm(null)}
          actions={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
                {confirm.cancelLabel ?? 'Cancel'}
              </button>
              {confirm.extra && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const run = confirm.extra!.run;
                    setConfirm(null);
                    run();
                  }}
                >
                  {confirm.extra.label}
                </button>
              )}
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
      {settings}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}
