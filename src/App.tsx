import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dialog, Summary, Toasts, Toolbar, TopBar, type Toast } from './components/Chrome';
import { JobPanel, type PanelState } from './components/JobPanel';
import { JobTable } from './components/JobTable';
import { Landing } from './components/Landing';
import { AccountDialog, ChooseSheet, SignIn } from './components/Setup';
import { createTrackerSheet, ensureTrackerTabs, loadUserSheet, pickSpreadsheet, saveUserSheet } from './lib/account';
import { cacheSheet, loadCachedSheet, loadConfig, saveConfig, type AppConfig, type Mode, type SheetRef } from './lib/config';
import { todayISO } from './lib/dates';
import { jobKey } from './lib/derive';
import { DemoStore } from './lib/demoStore';
import { AuthError, getStoredProfile, hasValidToken, preloadGoogle, signIn, signOut, type Profile } from './lib/google';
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
  const [authed, setAuthed] = useState(hasValidToken);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(getStoredProfile);

  // The signed-in user's tracker sheet: cached here, remembered in their Drive.
  const [sheet, setSheet] = useState<SheetRef | null>(loadCachedSheet);
  const [sheetLookup, setSheetLookup] = useState<'idle' | 'loading' | 'none'>('idle');
  const [sheetBusy, setSheetBusy] = useState<'create' | 'pick' | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const lookedUp = useRef(false);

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
  const [filters, setFilters] = useState(() => byList<Filters>(() => emptyFilters));
  const [sorts, setSorts] = useState(() => byList(defaultSort));

  const [panel, setPanel] = useState<PanelState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingKeys, setPendingKeys] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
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
        setNeedsReauth(true);
        toast('Your Google sign-in expired. Sign in again, then retry.', 'error');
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
        setNeedsReauth(false);
      } catch (e) {
        if (e instanceof AuthError) {
          setNeedsReauth(true);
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
    if (!ready || needsReauth) return;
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
  }, [ready, needsReauth, refresh, lastSync]);

  useEffect(() => {
    if (config.mode !== 'demo') void preloadGoogle();
  }, [config.mode]);

  // Browser Back / Forward move between the landing page and the app.
  useEffect(() => {
    // Opened straight into the app (a returning visit): put the landing page one step back.
    const start = loadConfig().mode;
    if (start && !history.state?.jl) {
      history.replaceState(null, '', location.pathname + location.search);
      history.pushState({ jl: start }, '', start === 'demo' ? '#demo' : '#app');
    }
    const onPop = () => {
      const want = (history.state?.jl ?? null) as Mode | null;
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
          if (found.id !== cached?.id) {
            cacheSheet(found);
            setSheet(found);
          }
          setSheetLookup('idle');
        } else if (cached) {
          setSheetLookup('idle');
          void saveUserSheet(cached).catch(() => {});
        } else {
          setSheetLookup('none');
        }
      })
      .catch((e) => {
        lookedUp.current = false;
        if (e instanceof AuthError) setAuthed(false);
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
      localStorage.setItem('jl.list', l);
      setPanel(null);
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

  async function setStatus(job: Job, status: string) {
    setPendingKeys((p) => new Set(p).add(job.key));
    setJobs((js) => js?.map((j) => (j.key === job.key ? { ...j, status } : j)) ?? js);
    try {
      await mutate((s) => s.update(job, { ...draftOf(job), status }, true));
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

  function quickStatus(job: Job, status: string) {
    if (job.list !== 'applied' && status === 'Applied') {
      setConfirm({
        title: 'Add it to Applied too?',
        body: (
          <>
            You can copy <strong>{job.role || job.employer}</strong> into the Applied list with today’s date and a new Job ID, or
            only change its status here.
          </>
        ),
        confirmLabel: 'Add to Applied',
        cancelLabel: 'Cancel',
        onConfirm: () => void doMarkApplied(job),
        extra: { label: 'Only change status', run: () => void setStatus(job, status) },
      });
      return;
    }
    void setStatus(job, status);
  }

  async function doMarkApplied(job: Job) {
    try {
      const id = await mutate((s) => s.markApplied(job, todayISO()));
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
    setConfirm({
      title: 'Mark as applied today?',
      body: (
        <>
          This adds <strong>{job.role || job.employer}</strong> to the Applied list with today’s date and a new Job ID, and sets
          its status here to Applied.
        </>
      ),
      confirmLabel: 'Mark as applied',
      onConfirm: () => void doMarkApplied(job),
    });
  }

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

  async function doSignIn() {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const p = await signIn(config.clientId);
      if (p.email !== profile?.email) {
        // A different account: forget the previous person's sheet and view.
        lookedUp.current = false;
        setSheet(loadCachedSheet());
        setJobs(null);
      }
      setProfile(p);
      setAccountOpen(false);
      if (config.mode !== 'sheets') enter('sheets');
      setAuthed(true);
      setNeedsReauth(false);
      if (jobs) void refresh({ silent: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setAuthError(msg);
      if (config.mode === 'demo') toast(msg, 'error');
    } finally {
      setAuthBusy(false);
    }
  }

  function doSignOut() {
    signOut();
    lookedUp.current = false;
    setAuthed(false);
    setProfile(null);
    setSheet(null);
    setSheetLookup('idle');
    setSheetError(null);
    setJobs(null);
    setAccountOpen(false);
    applyConfig({ ...config, mode: null });
    if (history.state?.jl) history.replaceState(null, '', location.pathname + location.search);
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
      else applyConfig({ ...config, mode: null });
    });
  }

  async function adoptSheet(s: SheetRef) {
    await saveUserSheet(s);
    cacheSheet(s);
    setSheetLookup('idle');
    setAccountOpen(false);
    setSheet(s);
  }

  function sheetFailed(e: unknown) {
    if (e instanceof AuthError) {
      setAuthed(false);
      return;
    }
    if (jobs) handleError(e);
    else setSheetError(e instanceof Error ? e.message : String(e));
  }

  async function doCreateSheet() {
    setSheetBusy('create');
    setSheetError(null);
    try {
      const s = await createTrackerSheet();
      await adoptSheet(s);
      toast(`Created “${s.title}” in your Google Drive.`);
    } catch (e) {
      sheetFailed(e);
    } finally {
      setSheetBusy(null);
    }
  }

  async function doPickSheet() {
    setSheetBusy('pick');
    setSheetError(null);
    try {
      const picked = await pickSpreadsheet();
      if (!picked) return;
      const { title, added } = await ensureTrackerTabs(picked.id);
      await adoptSheet({ id: picked.id, title });
      toast(added.length ? `Using “${title}”. Added the ${added.join(', ')} tab${added.length > 1 ? 's' : ''}.` : `Using “${title}”.`);
    } catch (e) {
      sheetFailed(e);
    } finally {
      setSheetBusy(null);
    }
  }

  // ---------- keyboard ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (confirm || accountOpen) return;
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

  // ---------- screens ----------

  const settings = accountOpen && (
    <AccountDialog
      demo={config.mode === 'demo'}
      profile={profile}
      sheet={sheet}
      onClose={() => setAccountOpen(false)}
      onSignOut={doSignOut}
      onPick={() => void doPickSheet()}
      onCreate={() => void doCreateSheet()}
      onDemo={() => enter('demo')}
      onUseGoogle={() => {
        if (authed) enter('sheets');
        else void doSignIn();
      }}
      onResetDemo={() => {
        DemoStore.reset();
        setAccountOpen(false);
        void refresh();
        toast('Sample data reset.');
      }}
    />
  );

  if (!config.mode) {
    return (
      <Landing
        busy={authBusy}
        error={authError}
        account={authed ? profile : null}
        onSignIn={() => void doSignIn()}
        onOpen={() => enter('sheets')}
        onDemo={() => enter('demo')}
      />
    );
  }

  if (config.mode === 'sheets' && !authed) {
    return <SignIn profile={profile} busy={authBusy} error={authError} onSignIn={() => void doSignIn()} onSwitch={doSignOut} onHome={goHome} />;
  }

  if (config.mode === 'sheets' && !sheet) {
    if (sheetLookup !== 'none') {
      return (
        <main className="setup">
          <div className="setup-card">
            <p className="loading">
              <span className="loading-bar" />
              Finding your tracker…
            </p>
          </div>
        </main>
      );
    }
    return (
      <ChooseSheet
        onHome={goHome}
        profile={profile}
        busy={sheetBusy}
        error={sheetError}
        onCreate={() => void doCreateSheet()}
        onPick={() => void doPickSheet()}
        onSignOut={doSignOut}
      />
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
                  <button type="button" className="btn" onClick={() => void doPickSheet()} disabled={!!sheetBusy}>
                    Choose another sheet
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
        list={list}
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
        onSignUp={() => void doSignIn()}
        signUpBusy={authBusy}
      />
      {needsReauth && (
        <div className="banner">
          <span>Your Google sign-in expired, so changes aren’t syncing.</span>
          <button type="button" className="btn btn-small btn-primary" onClick={() => void doSignIn()} disabled={authBusy}>
            {authBusy ? 'Opening Google…' : 'Sign in again'}
          </button>
        </div>
      )}
      <div className="workspace">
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
            onOpenKey={(key) => {
              setListState('applied');
              setPanel({ mode: 'view', key });
            }}
            onDirtyChange={setDirty}
          />
        )}
      </div>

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
