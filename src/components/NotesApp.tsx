import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { AuthError, type Profile } from '../lib/api';
import { formatLong, formatShort, todayISO } from '../lib/dates';
import { sheetUrl } from '../lib/account';
import {
  DemoNotesStore,
  SheetsNotesStore,
  cleanText,
  filterNotes,
  groupByDate,
  localStamp,
  type Note,
  type NoteDraft,
  type NotesStore,
} from '../lib/notes';
import { Dialog, Toasts, TopBar, type Toast, type Tracker } from './Chrome';
import { SearchIcon } from './icons';
import { Linkified } from './ui';

/** While the tab is on screen, pick up notes added in the sheet about once a minute. */
const POLL_MS = 60_000;
const DRAFT_KEY = 'jl.notes.draft';

function dayLabel(iso: string): string {
  if (!iso) return 'No date';
  const today = todayISO();
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (iso === today) return 'Today';
  if (iso === localStamp(y).slice(0, 10)) return 'Yesterday';
  return formatLong(iso);
}

function timeOf(stamp: string): string {
  const m = stamp.match(/T(\d{2}):(\d{2})/);
  if (!m) return '';
  const h = +m[1];
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}

/** "Edited Dec 30, 4:10 pm", or "Edited 4:10 pm" on the day the note was written. */
function editedLabel(n: Note): string {
  if (!n.edited) return '';
  const sameDay = n.edited.slice(0, 10) === n.added.slice(0, 10);
  return `Edited ${sameDay ? '' : `${formatShort(n.edited.slice(0, 10))}, `}${timeOf(n.edited)}`;
}

/** Ctrl+Enter or Cmd+Enter. */
const isSaveKey = (e: ReactKeyboardEvent) => e.key === 'Enter' && (e.ctrlKey || e.metaKey);

export function NotesApp(props: {
  demo: boolean;
  /** The job tracker sheet; its Notes tab holds the notes. */
  sheetId: string | null;
  profile: Profile | null;
  paused: boolean;
  onTracker: (t: Tracker) => void;
  onHome: () => void;
  onSettings: () => void;
  onSignUp: () => void;
  onAuthLost: () => void;
}) {
  const { demo, sheetId, onAuthLost } = props;
  const store = useMemo<NotesStore>(() => (demo || !sheetId ? new DemoNotesStore() : new SheetsNotesStore(sheetId)), [demo, sheetId]);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const loading = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 9000 : 4500);
  }, []);

  const refresh = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (loading.current) return;
      loading.current = true;
      if (!opts.silent) setSyncing(true);
      try {
        const list = await store.load();
        setNotes(list);
        setLastSync(Date.now());
        setLoadError(null);
        if (store instanceof SheetsNotesStore && store.addedTab) {
          store.addedTab = false;
          toast('Added a Notes tab to your sheet. Your notes are saved there.');
        }
      } catch (e) {
        if (e instanceof AuthError) onAuthLost();
        else if (!opts.silent) setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        loading.current = false;
        setSyncing(false);
      }
    },
    [store, onAuthLost, toast],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Pick up changes made in the sheet: on coming back to the tab, and now and then while it's open.
  useEffect(() => {
    if (props.paused || editing) return;
    const t = setInterval(() => document.visibilityState === 'visible' && void refresh({ silent: true }), POLL_MS);
    const onShow = () => document.visibilityState === 'visible' && void refresh({ silent: true });
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [refresh, props.paused, editing]);

  async function run(fn: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      if (e instanceof AuthError) onAuthLost();
      else toast(e instanceof Error ? e.message : String(e), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const add = (draft: NoteDraft) =>
    run(async () => {
      const n = await store.create(draft);
      setNotes((have) => [...(have ?? []), n]);
      setFresh(n.id);
      if (query && !filterNotes([n], query).length) setQuery('');
    });

  const save = (note: Note, draft: NoteDraft) =>
    run(async () => {
      await store.update(note, draft);
      setNotes((have) => (have ?? []).map((n) => (n.id === note.id ? { ...n, ...draft, text: cleanText(draft.text), edited: localStamp() } : n)));
      setEditing(null);
      toast('Note saved.');
    });

  const remove = (note: Note) =>
    run(async () => {
      await store.remove(note);
      // Rows below a deleted one move up in the sheet.
      setNotes((have) => (have ?? []).filter((n) => n.id !== note.id).map((n) => (n.row > note.row ? { ...n, row: n.row - 1 } : n)));
      setDeleting(null);
      toast('Note deleted.');
    });

  const shown = notes ? filterNotes(notes, query) : [];
  const groups = groupByDate(shown);

  return (
    <div className={demo ? 'app is-demo' : 'app'}>
      <TopBar
        tracker="notes"
        onTracker={props.onTracker}
        nav={
          <nav className="tabs" aria-label="Notes">
            <span className="tab is-active" aria-current="page">
              <span className="tab-label">All notes</span>
              <span className="tab-label-short">Notes</span>
              <span className="tab-count mono">{notes?.length ?? 0}</span>
            </span>
            {!demo && sheetId && (
              <a className="tab notes-sheet-link" href={sheetUrl(sheetId)} target="_blank" rel="noreferrer">
                <span className="tab-label">Open the Notes tab in Sheets ↗</span>
                <span className="tab-label-short">Sheet ↗</span>
              </a>
            )}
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
        onNew={() => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          composerRef.current?.focus();
        }}
        newLabel="New note"
        onSettings={props.onSettings}
        profile={props.profile}
        onHome={props.onHome}
        onSignUp={props.onSignUp}
        signUpBusy={false}
      />
      <main className="content notes">
        {!notes ? (
          <div className="setup-card notes-loading">
            {loadError ? (
              <>
                <p className="field-error">{loadError}</p>
                <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
                  Try again
                </button>
              </>
            ) : (
              <p className="loading">
                <span className="loading-bar" />
                Loading your notes…
              </p>
            )}
          </div>
        ) : (
          <>
            <Composer inputRef={composerRef} busy={busy} onAdd={add} />

            <div className="notes-bar">
              <label className="search notes-search">
                <SearchIcon />
                <input type="search" placeholder="Search notes" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search notes" />
              </label>
              <span className="faint notes-count">
                {query ? `${shown.length} of ${notes.length}` : `${notes.length} note${notes.length === 1 ? '' : 's'}`}
              </span>
            </div>

            {!notes.length ? (
              <div className="notes-empty">
                <p>
                  <strong>No notes yet.</strong>
                </p>
                <p className="faint">
                  Write anything above: a reminder, what a recruiter said, a link to keep. Each note is filed under its date
                  {demo ? '.' : ' and saved in the Notes tab of your sheet.'}
                </p>
              </div>
            ) : !shown.length ? (
              <div className="notes-empty">
                <p>No notes match “{query.trim()}”.</p>
                <button type="button" className="link-btn" onClick={() => setQuery('')}>
                  Clear the search
                </button>
              </div>
            ) : (
              <div className="note-days">
                {groups.map((g) => (
                  <section key={g.date || 'none'} className="note-day">
                    <h2 className="note-day-title">
                      <span>{dayLabel(g.date)}</span>
                      {dayLabel(g.date) !== formatLong(g.date) && g.date && <span className="faint">{formatLong(g.date)}</span>}
                      <span className="note-day-count mono">{g.notes.length}</span>
                    </h2>
                    <ul className="note-list">
                      {g.notes.map((n) =>
                        editing === n.id ? (
                          <li key={n.id} className="note is-editing">
                            <NoteEditor
                              initial={{ date: n.date || todayISO(), text: n.text }}
                              busy={busy}
                              confirm="Save"
                              onCancel={() => setEditing(null)}
                              onSave={(d) => void save(n, d)}
                            />
                          </li>
                        ) : (
                          <li key={n.id} className={n.id === fresh ? 'note is-new' : 'note'}>
                            <p className="note-text">
                              <Linkified text={n.text} />
                            </p>
                            <div className="note-foot">
                              <span className="faint">
                                {n.added ? timeOf(n.added) : n.id}
                                {n.edited && ` · ${editedLabel(n)}`}
                              </span>
                              <span className="note-actions">
                                <button type="button" className="link-btn" onClick={() => setEditing(n.id)} disabled={busy}>
                                  Edit
                                </button>
                                <button type="button" className="link-btn note-delete" onClick={() => setDeleting(n)} disabled={busy}>
                                  Delete
                                </button>
                              </span>
                            </div>
                          </li>
                        ),
                      )}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {deleting && (
        <Dialog
          title="Delete this note?"
          onClose={() => setDeleting(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void remove(deleting)}>
                Delete
              </button>
            </>
          }
        >
          {demo ? 'It’s removed from the sample data.' : 'Its row is removed from the Notes tab of your sheet.'}
          <blockquote className="note-quote">{deleting.text.length > 220 ? `${deleting.text.slice(0, 220)}…` : deleting.text}</blockquote>
        </Dialog>
      )}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}

/** The box at the top: write a note, pick its date (today unless you change it), save. */
function Composer({ inputRef, busy, onAdd }: { inputRef: RefObject<HTMLTextAreaElement | null>; busy: boolean; onAdd: (d: NoteDraft) => Promise<boolean> }) {
  const [text, setText] = useState(() => localStorage.getItem(DRAFT_KEY) ?? '');
  const [date, setDate] = useState(todayISO);

  useEffect(() => {
    if (text) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
  }, [text]);

  async function submit() {
    if (!cleanText(text) || busy) return;
    if (await onAdd({ date: date || todayISO(), text })) {
      setText('');
      setDate(todayISO());
      inputRef.current?.focus();
    }
  }

  return (
    <form
      className="note-composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={inputRef}
        className="input note-composer-text"
        placeholder="Write a note…"
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isSaveKey(e)) {
            e.preventDefault();
            void submit();
          }
        }}
        aria-label="New note"
      />
      <div className="note-composer-row">
        <label className="note-date">
          <span>Date</span>
          <input type="date" className="input" value={date} max="9999-12-31" onChange={(e) => setDate(e.target.value)} />
        </label>
        {date !== todayISO() && (
          <button type="button" className="link-btn" onClick={() => setDate(todayISO())}>
            Today
          </button>
        )}
        <span className="faint note-hint hide-narrow">Ctrl + Enter to save</span>
        <button type="submit" className="btn btn-primary" disabled={busy || !cleanText(text)}>
          {busy ? 'Saving…' : 'Save note'}
        </button>
      </div>
    </form>
  );
}

function NoteEditor({ initial, busy, confirm, onSave, onCancel }: {
  initial: NoteDraft;
  busy: boolean;
  confirm: string;
  onSave: (d: NoteDraft) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial.text);
  const [date, setDate] = useState(initial.date);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const t = ref.current;
    if (!t) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  const ok = !!cleanText(text) && !!date;
  return (
    <form
      className="note-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSave({ date, text });
      }}
    >
      <textarea
        ref={ref}
        className="input"
        rows={Math.min(12, Math.max(3, text.split('\n').length + 1))}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isSaveKey(e) && ok) {
            e.preventDefault();
            onSave({ date, text });
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        aria-label="Note"
      />
      <div className="note-composer-row">
        <label className="note-date">
          <span>Date</span>
          <input type="date" className="input" value={date} max="9999-12-31" onChange={(e) => setDate(e.target.value)} />
        </label>
        <span className="note-editor-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !ok}>
            {busy ? 'Saving…' : confirm}
          </button>
        </span>
      </div>
    </form>
  );
}
