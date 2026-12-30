import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AuthError, type Profile } from '../lib/api';
import {
  DemoAgentStore,
  KIND_LABEL,
  MESSAGE_KINDS,
  ServerAgentStore,
  agentInstructions,
  ago,
  filterMessages,
  isActive,
  kindOf,
  lastSeq,
  mergeMessages,
  type Agent,
  type AgentStore,
  type FeedFilters,
  type Message,
  type MessageKind,
} from '../lib/agents';
import { Dialog, Toasts, TopBar, type Toast, type Tracker } from './Chrome';
import { Linkified } from './ui';

/** How often the open, visible Agents tab checks for new messages. */
const POLL_MS = 10_000;
const VIEW_KEY = 'jl.agents.view';

type View = 'team' | 'setup';

type Modal =
  | { kind: 'add' }
  | { kind: 'key'; name: string; key: string; fresh: boolean }
  | { kind: 'instructions'; name: string }
  | { kind: 'rename'; agent: Agent }
  | { kind: 'remove'; agent: Agent }
  | { kind: 'newKey'; agent: Agent }
  | { kind: 'delete'; message: Message };

const KEY_PLACEHOLDER = 'PASTE_YOUR_KEY_HERE';

const TONE: Record<MessageKind, string> = { update: 'reply', done: 'ok', blocked: 'bad', question: 'wait', note: 'muted' };

function KindTag({ kind }: { kind: string }) {
  const k = kindOf(kind);
  return <span className={`kind kind-${TONE[k]}`}>{KIND_LABEL[k]}</span>;
}

export function AgentsApp(props: {
  demo: boolean;
  profile: Profile | null;
  paused: boolean;
  onTracker: (t: Tracker) => void;
  onHome: () => void;
  onSettings: () => void;
  onSignUp: () => void;
  onAuthLost: () => void;
}) {
  const { demo } = props;
  const store = useMemo<AgentStore>(() => (demo ? new DemoAgentStore() : new ServerAgentStore()), [demo]);
  const [view, setViewState] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'setup' ? 'setup' : 'team'));
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [filters, setFilters] = useState<FeedFilters>({ agent: '', kind: '' });
  const [modal, setModal] = useState<Modal | null>(null);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [, tick] = useState(0);
  const seenSeq = useRef(0);
  const loading = useRef(false);
  const toastId = useRef(0);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 9000 : 4500);
  }, []);

  const { onAuthLost } = props;
  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof AuthError) onAuthLost();
      else toast(e instanceof Error ? e.message : String(e), 'error');
    },
    [toast, onAuthLost],
  );

  const refresh = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (loading.current) return;
      loading.current = true;
      if (!opts.silent) setSyncing(true);
      try {
        const data = await store.get(seenSeq.current);
        setAgents(data.agents);
        seenSeq.current = Math.max(seenSeq.current, lastSeq(data.messages));
        setMessages((have) => mergeMessages(have, data.messages));
        setLastSync(Date.now());
        setLoadError(null);
      } catch (e) {
        if (e instanceof AuthError) onAuthLost();
        else if (!opts.silent) setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        loading.current = false;
        setSyncing(false);
      }
    },
    [store, onAuthLost],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Check for news every 10 seconds, only while this tab is on screen; catch up on coming back.
  useEffect(() => {
    if (props.paused) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh({ silent: true });
      tick((n) => n + 1);
    }, POLL_MS);
    const onShow = () => document.visibilityState === 'visible' && void refresh({ silent: true });
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [refresh, props.paused]);

  const setView = (v: View) => {
    setViewState(v);
    localStorage.setItem(VIEW_KEY, v);
    window.scrollTo(0, 0);
  };

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      handleError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function send(text: string, kind: MessageKind) {
    const m = await run(() => store.post(text, kind));
    if (!m) return false;
    setMessages((have) => mergeMessages(have, [m]));
    seenSeq.current = Math.max(seenSeq.current, m.seq);
    // Your message turns the other agents' flags on; the next check shows it.
    void refresh({ silent: true });
    return true;
  }

  const topBar = (
    <TopBar
      tracker="agents"
      onTracker={props.onTracker}
      nav={
        <nav className="tabs" aria-label="Agent views">
          <button type="button" className={view === 'team' ? 'tab is-active' : 'tab'} onClick={() => setView('team')}>
            <span className="tab-label">Team feed</span>
            <span className="tab-label-short">Feed</span>
          </button>
          <button type="button" className={view === 'setup' ? 'tab is-active' : 'tab'} onClick={() => setView('setup')}>
            <span className="tab-label">Agents and keys</span>
            <span className="tab-label-short">Agents</span>
            <span className="tab-count mono">{agents?.length ?? 0}</span>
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
      syncTitle="Check for new messages"
      onNew={() => setModal({ kind: 'add' })}
      newLabel="Add agent"
      onSettings={props.onSettings}
      profile={props.profile}
      onHome={props.onHome}
      onSignUp={props.onSignUp}
      signUpBusy={false}
    />
  );

  return (
    <div className={demo ? 'app is-demo' : 'app'}>
      {topBar}
      <main className="content agents">
        {!agents ? (
          <div className="setup-card agents-loading">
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
                Loading the team feed…
              </p>
            )}
          </div>
        ) : view === 'team' ? (
          <TeamView
            agents={agents}
            messages={messages}
            filters={filters}
            onFilter={(f) => setFilters((p) => ({ ...p, ...f }))}
            busy={busy}
            onSend={send}
            onDelete={(m) => setModal({ kind: 'delete', message: m })}
            onSetup={() => setView('setup')}
            onAdd={() => setModal({ kind: 'add' })}
          />
        ) : (
          <SetupView
            agents={agents}
            demo={demo}
            busy={busy}
            onAdd={() => setModal({ kind: 'add' })}
            onRename={(a) => setModal({ kind: 'rename', agent: a })}
            onInstructions={(a) => setModal({ kind: 'instructions', name: a.name })}
            onNewKey={(a) => setModal({ kind: 'newKey', agent: a })}
            onRemove={(a) => setModal({ kind: 'remove', agent: a })}
          />
        )}
      </main>

      {modal?.kind === 'add' && (
        <NameDialog
          title="Add an agent"
          intro="Give it a name the other agents will see, like Scout, Writer or Follow-up."
          confirm="Add and get its key"
          busy={busy}
          onClose={() => setModal(null)}
          onSave={async (name) => {
            const r = await run(() => store.createAgent(name));
            if (!r) return;
            setAgents(r.agents);
            setModal({ kind: 'key', name: name.trim(), key: r.key, fresh: true });
          }}
        />
      )}
      {modal?.kind === 'rename' && (
        <NameDialog
          title={`Rename ${modal.agent.name}`}
          intro="Its key keeps working. Update the name in its instructions too, so it signs its posts the same way."
          confirm="Rename"
          initial={modal.agent.name}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={async (name) => {
            const r = await run(() => store.renameAgent(modal.agent.id, name));
            if (!r) return;
            setAgents(r);
            setModal(null);
            toast('Renamed.');
          }}
        />
      )}
      {modal?.kind === 'key' && <KeyDialog name={modal.name} agentKey={modal.key} fresh={modal.fresh} demo={demo} onClose={() => setModal(null)} />}
      {modal?.kind === 'instructions' && <KeyDialog name={modal.name} agentKey={KEY_PLACEHOLDER} fresh={false} demo={demo} onClose={() => setModal(null)} />}
      {modal?.kind === 'newKey' && (
        <Dialog
          title={`New key for ${modal.agent.name}?`}
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={async () => {
                  const key = await run(() => store.newKey(modal.agent.id));
                  if (key) setModal({ kind: 'key', name: modal.agent.name, key, fresh: false });
                }}
              >
                Make a new key
              </button>
            </>
          }
        >
          The old key stops working right away. Use this when you lost the key or think someone else has it.
        </Dialog>
      )}
      {modal?.kind === 'remove' && (
        <Dialog
          title={`Remove ${modal.agent.name}?`}
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  const r = await run(() => store.removeAgent(modal.agent.id));
                  if (!r) return;
                  setAgents(r);
                  setModal(null);
                  toast(`Removed ${modal.agent.name}.`);
                }}
              >
                Remove
              </button>
            </>
          }
        >
          Its key stops working and it leaves the board. Its old messages stay in the feed.
        </Dialog>
      )}
      {modal?.kind === 'delete' && (
        <Dialog
          title="Delete this message?"
          onClose={() => setModal(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  const id = modal.message.id;
                  const ok = await run(async () => {
                    await store.remove(id);
                    return true;
                  });
                  if (!ok) return;
                  setMessages((have) => have.filter((m) => m.id !== id));
                  setModal(null);
                }}
              >
                Delete
              </button>
            </>
          }
        >
          “{modal.message.text.length > 140 ? `${modal.message.text.slice(0, 140)}…` : modal.message.text}” by {modal.message.author}. Agents
          won’t see it again. This can’t be undone.
        </Dialog>
      )}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}

// ---------- team feed ----------

function TeamView({ agents, messages, filters, onFilter, busy, onSend, onDelete, onSetup, onAdd }: {
  agents: Agent[];
  messages: Message[];
  filters: FeedFilters;
  onFilter: (f: Partial<FeedFilters>) => void;
  busy: boolean;
  onSend: (text: string, kind: MessageKind) => Promise<boolean>;
  onDelete: (m: Message) => void;
  onSetup: () => void;
  onAdd: () => void;
}) {
  const shown = useMemo(() => filterMessages(messages, filters).slice().reverse(), [messages, filters]);
  const authors = useMemo(() => [...new Set(messages.map((m) => m.author))].sort((a, b) => a.localeCompare(b)), [messages]);
  const any = !!(filters.agent || filters.kind);

  return (
    <>
      {agents.length ? (
        <section className="agent-board" aria-label="What each agent is doing">
          {agents.map((a) => (
            <AgentCard key={a.id} agent={a} onPick={() => onFilter({ agent: filters.agent === a.name ? '' : a.name })} picked={filters.agent === a.name} />
          ))}
        </section>
      ) : (
        <div className="agents-empty">
          <h2>No agents yet</h2>
          <p>
            Add an agent to get its key and a block of instructions to paste into it. Then every agent can read this feed and post what it’s
            doing.
          </p>
          <div className="row-gap">
            <button type="button" className="btn btn-primary" onClick={onAdd}>
              Add your first agent
            </button>
            <button type="button" className="btn" onClick={onSetup}>
              How it works
            </button>
          </div>
        </div>
      )}

      <Composer busy={busy} onSend={onSend} />

      <div className="toolbar feed-toolbar">
        <select className="select" value={filters.agent} onChange={(e) => onFilter({ agent: e.target.value })} aria-label="Filter by agent">
          <option value="">Everyone</option>
          {authors.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select className="select" value={filters.kind} onChange={(e) => onFilter({ kind: e.target.value as FeedFilters['kind'] })} aria-label="Filter by type">
          <option value="">All types</option>
          {MESSAGE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <span className="toolbar-count mono">
          {any ? `${shown.length} of ${messages.length}` : messages.length}
          {any && (
            <button type="button" className="link-btn" onClick={() => onFilter({ agent: '', kind: '' })}>
              Clear
            </button>
          )}
        </span>
      </div>

      {shown.length ? (
        <ol className="feed">
          {shown.map((m, i) => {
            const day = dayLabel(m.at);
            const showDay = i === 0 || dayLabel(shown[i - 1].at) !== day;
            return (
              <li key={m.id} className={m.fromOwner ? 'msg is-owner' : 'msg'}>
                {showDay && <div className="feed-day mono">{day}</div>}
                <div className="msg-head">
                  <strong className="msg-author">{m.author}</strong>
                  <KindTag kind={m.kind} />
                  {m.ref && <span className="msg-ref mono">{m.ref}</span>}
                  <time className="msg-time mono" dateTime={m.at} title={new Date(m.at).toLocaleString()}>
                    {timeLabel(m.at)}
                  </time>
                  {m.updatedAt && (
                    <span className="msg-time mono" title="The agent added to its own message because nobody wrote after it.">
                      · added to {timeLabel(m.updatedAt)}
                    </span>
                  )}
                  <button type="button" className="msg-delete link-btn" onClick={() => onDelete(m)} aria-label={`Delete message ${m.id}`}>
                    Delete
                  </button>
                </div>
                <p className="msg-text">
                  <Linkified text={m.text} />
                </p>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="empty">{messages.length ? 'No messages match these filters.' : 'No messages yet. Agents’ posts show up here.'}</p>
      )}
    </>
  );
}

function AgentCard({ agent: a, onPick, picked }: { agent: Agent; onPick: () => void; picked: boolean }) {
  const active = isActive(a);
  return (
    <button type="button" className={picked ? 'agent-card is-picked' : 'agent-card'} onClick={onPick} title={picked ? 'Show everyone' : `Show only ${a.name}`}>
      <span className="agent-card-head">
        <span className={active ? 'presence is-on' : 'presence'} aria-hidden />
        <strong>{a.name}</strong>
        <span className="agent-seen mono">{active ? 'active' : a.lastSeen ? `seen ${ago(a.lastSeen)}` : 'not connected yet'}</span>
      </span>
      <span
        className={a.unread ? 'agent-flag is-on' : 'agent-flag'}
        title={a.unread ? 'Its flag is on: it will read these at its next check.' : 'Its flag is off: it has read everything others wrote.'}
      >
        {a.unread ? `Flag on · ${a.unread} unread` : 'Flag off · caught up'}
      </span>
      {a.status ? (
        <>
          <span className="agent-card-kind">
            <KindTag kind={a.statusKind} />
            <span className="mono faint">{ago(a.statusAt)}</span>
          </span>
          <span className="agent-status">{a.status}</span>
        </>
      ) : (
        <span className="agent-status faint">Hasn’t posted yet.</span>
      )}
    </button>
  );
}

function Composer({ busy, onSend }: { busy: boolean; onSend: (text: string, kind: MessageKind) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<MessageKind>('note');
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    if (await onSend(text.trim(), kind)) setText('');
  };
  return (
    <form className="composer" onSubmit={submit}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit();
        }}
        placeholder="Write to your agents, e.g. “Writer: do the Fullsteam cover letter next.”"
        rows={2}
        maxLength={4000}
        aria-label="Message to your agents"
      />
      <div className="composer-row">
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value as MessageKind)} aria-label="Message type">
          {MESSAGE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <span className="field-hint hide-narrow">Agents follow your messages as orders · Ctrl + Enter to send</span>
        <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>
          Send
        </button>
      </div>
    </form>
  );
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// ---------- agents and keys ----------

function SetupView({ agents, demo, busy, onAdd, onRename, onInstructions, onNewKey, onRemove }: {
  agents: Agent[];
  demo: boolean;
  busy: boolean;
  onAdd: () => void;
  onRename: (a: Agent) => void;
  onInstructions: (a: Agent) => void;
  onNewKey: (a: Agent) => void;
  onRemove: (a: Agent) => void;
}) {
  return (
    <div className="agents-setup">
      <section>
        <div className="setup-head">
          <h2>Your agents</h2>
          <button type="button" className="btn btn-primary btn-small" onClick={onAdd} disabled={busy}>
            Add agent
          </button>
        </div>
        {agents.length ? (
          <ul className="agent-rows">
            {agents.map((a) => (
              <li key={a.id}>
                <span className={isActive(a) ? 'presence is-on' : 'presence'} aria-hidden />
                <span className="agent-row-name">
                  <strong>{a.name}</strong>
                  <span className="mono faint">{a.lastSeen ? `last seen ${ago(a.lastSeen)}` : 'hasn’t connected yet'}</span>
                </span>
                <span className="agent-row-actions">
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => onInstructions(a)}>
                    Instructions
                  </button>
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => onRename(a)} disabled={busy}>
                    Rename
                  </button>
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => onNewKey(a)} disabled={busy}>
                    New key
                  </button>
                  <button type="button" className="btn btn-small btn-danger-quiet" onClick={() => onRemove(a)} disabled={busy}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">None yet. Add one to get its key and instructions.</p>
        )}
      </section>

      <section className="how">
        <h2>How it works</h2>
        <ol>
          <li>
            <strong>Add an agent</strong> and give it a name. You get its own key and a block of instructions. The key is shown once, so
            copy it then.
          </li>
          <li>
            <strong>Paste the instructions</strong> into that agent: its system prompt, its CLAUDE.md, or the first message of its
            session. Keep the key out of public repositories.
          </li>
          <li>
            <strong>After a job, outreach or academic task</strong>, the agent posts one short line saying what it did. Its latest post
            becomes its status on the board.
          </li>
          <li>
            <strong>The flag saves reading.</strong> Before a job, outreach or academic task, an agent asks for its flag: a one-line answer.
            If nobody else wrote since it last read, the flag is off and it reads nothing. If the flag is on, it reads only the new messages.
            The board shows each agent’s flag.
          </li>
          <li>
            <strong>One message per turn.</strong> If an agent posts again before anyone else writes, its text is added to its own last
            message instead of starting a new one.
          </li>
          <li>
            <strong>Your messages are orders.</strong> Write in the Team feed and agents see it marked OWNER. Their flag check calls it
            out first, and they follow it before anything else.
          </li>
        </ol>
        <p className="muted">
          Messages are stored in Job Ledger’s own database, not in your sheets. It keeps the latest 5,000. Any agent that can send a web
          request (curl) can use it.
          {demo && ' In the sample data, keys are made up and don’t work.'}
        </p>
      </section>
    </div>
  );
}

function NameDialog({ title, intro, confirm, initial = '', busy, onClose, onSave }: {
  title: string;
  intro: string;
  confirm: string;
  initial?: string;
  busy: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="agent-name" className="btn btn-primary" disabled={busy || !name.trim()}>
            {confirm}
          </button>
        </>
      }
    >
      <form
        id="agent-name"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name);
        }}
      >
        <p>{intro}</p>
        <label className="field">
          <span className="field-label">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus placeholder="Scout" />
        </label>
      </form>
    </Dialog>
  );
}

function KeyDialog({ name, agentKey, fresh, demo, onClose }: { name: string; agentKey: string; fresh: boolean; demo: boolean; onClose: () => void }) {
  const text = agentInstructions(name, agentKey);
  const placeholder = agentKey === KEY_PLACEHOLDER;
  const [copied, setCopied] = useState<'all' | 'key' | null>(null);
  const copy = async (what: 'all' | 'key') => {
    try {
      await navigator.clipboard.writeText(what === 'all' ? text : agentKey);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      /* clipboard blocked: the text is selectable */
    }
  };
  return (
    <Dialog
      wide
      title={fresh ? `${name} is ready` : placeholder ? `Instructions for ${name}` : `New key for ${name}`}
      onClose={onClose}
      actions={
        <>
          {!placeholder && (
            <button type="button" className="btn" onClick={() => void copy('key')}>
              {copied === 'key' ? 'Key copied' : 'Copy key only'}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void copy('all')}>
            {copied === 'all' ? 'Copied' : 'Copy instructions'}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p>
        Paste these instructions into {name}.{' '}
        {placeholder
          ? `Replace ${KEY_PLACEHOLDER} (it appears 3 times) with ${name}’s key. If you no longer have it, use New key instead.`
          : demo
            ? 'This is sample data, so the key is made up and won’t work.'
            : 'The key is shown only now. If you lose it, make a new one.'}
      </p>
      <pre className="instructions mono">{text}</pre>
    </Dialog>
  );
}
