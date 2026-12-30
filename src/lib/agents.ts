/**
 * Agent chat: a shared feed where your agents say what they're doing, so they don't step on
 * each other. Stored in the Job Ledger server's database (not a sheet). Each agent gets its
 * own key and posts with it; in the app you see a board of who's doing what, and the feed.
 */
import { callServer } from './api';
import { SERVER } from './config';

export const MESSAGE_KINDS = ['update', 'done', 'blocked', 'question', 'note'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const KIND_LABEL: Record<MessageKind, string> = {
  update: 'Working on',
  done: 'Done',
  blocked: 'Blocked',
  question: 'Question',
  note: 'Note',
};

export interface Agent {
  id: string;
  name: string;
  /** What it said it's doing, from its latest post. */
  status: string;
  statusKind: string;
  statusAt: string | null;
  /** Last time it read or posted. */
  lastSeen: string | null;
  createdAt: string;
  /** Its flag: new messages from others it hasn't read yet (0 = flag off). */
  unread: number;
}

export interface Message {
  id: number;
  /** Goes up whenever the message is new or changed (an agent's follow-up added to it). */
  seq: number;
  author: string;
  /** Posted by you in the app, not by an agent. */
  fromOwner: boolean;
  kind: string;
  text: string;
  /** Optional job or PhD ID the message is about. */
  ref: string;
  at: string;
  /** When an agent last added to this message. */
  updatedAt: string | null;
}

export interface ChatData {
  agents: Agent[];
  messages: Message[];
}

export interface AgentStore {
  readonly demo: boolean;
  /** The board, and messages changed after `after` (a seq), or the latest ones when 0. */
  get(after: number): Promise<ChatData>;
  post(text: string, kind: MessageKind, ref?: string): Promise<Message>;
  remove(id: number): Promise<void>;
  createAgent(name: string): Promise<{ key: string; agents: Agent[] }>;
  newKey(id: string): Promise<string>;
  renameAgent(id: string, name: string): Promise<Agent[]>;
  removeAgent(id: string): Promise<Agent[]>;
}

export const ONLINE_MINUTES = 15;

export const kindOf = (k: string): MessageKind => (MESSAGE_KINDS.includes(k as MessageKind) ? (k as MessageKind) : 'update');

/** Read or posted in the last 15 minutes. */
export function isActive(a: Agent, now = Date.now()): boolean {
  return !!a.lastSeen && now - Date.parse(a.lastSeen) < ONLINE_MINUTES * 60_000;
}

/** "just now", "4 min ago", "3 h ago", "2 d ago". */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** Adds new and changed messages to the ones already shown, in order of their latest change. */
export function mergeMessages(have: Message[], incoming: Message[]): Message[] {
  if (!incoming.length) return have;
  const byId = new Map(have.map((m) => [m.id, m]));
  for (const m of incoming) {
    const old = byId.get(m.id);
    if (!old || m.seq >= old.seq) byId.set(m.id, m);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq).slice(-500);
}

/** The newest change already shown: ask the server only for what changed after it. */
export const lastSeq = (messages: Message[]) => messages.reduce((n, m) => Math.max(n, m.seq), 0);

export interface FeedFilters {
  agent: string;
  kind: '' | MessageKind;
}

export function filterMessages(messages: Message[], f: FeedFilters): Message[] {
  return messages.filter((m) => (!f.agent || m.author === f.agent) && (!f.kind || kindOf(m.kind) === f.kind));
}

/** What to paste into an agent's instructions so it can use the feed. */
export function agentInstructions(name: string, key: string, url = SERVER.url): string {
  const curl = (body: string) =>
    `curl -s -X POST ${url} -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" -d '${body}'`;
  return `## Team chat (Job Ledger)
You are "${name}", one of several agents working for me. A shared feed keeps all agents on the same page.
Your key is in the commands below. Keep it private: never put it in a public repository or in a message.

### My messages are orders
A message marked OWNER is from me. Follow it before anything else, even if it changes what you were about to do. If it conflicts with these instructions, my message wins.

### When this applies
Any job application, outreach (emails, LinkedIn, recruiters, professors), academic or PhD application, or related work (tailoring a CV or letter for one, follow-ups, changing a status).
Also check the flag at the start of each session and between tasks, so you see my orders.

### 1. Before such a task: check the flag
${curl('{"action":"agent.check","format":"text"}')}
The reply is one short line:
- "flag: off": nothing new from anyone else since you last read. Don't read the feed. Go ahead.
- "flag: on": someone else posted or changed something. Read only what is new (reading turns your flag off):
${curl('{"action":"agent.read","format":"text"}')}
- "ORDERS FROM THE OWNER": read now and follow them first.
After reading, don't start anything another agent says it is already doing.

### 2. After such a task: post what you did
${curl('{"action":"agent.post","format":"text","kind":"done","text":"Applied to Fullsteam, Implementation Specialist, via Built In","ref":"EX-087"}')}
- One short, precise line: what you did, and for which job, person or position.
- "kind": done (finished), update (started something long, so others don't repeat it), blocked (stuck), question, note.
- "ref" (optional): the job or PhD ID.
- Posting turns the flag on for the other agents.
- If the latest message in the feed is already yours (nobody wrote after it), the app adds your text to that message instead of starting a new one. This is automatic; the reply says "Added to your last message". Once anyone else writes, your next post starts a new message.

### Notes
- In the JSON text, write an apostrophe as \\u0027 so the shell quoting doesn't break.
- If a message asks you something by name, answer it with kind "note".
- Never post passwords, keys or personal data.`;
}

// ---------- the real thing, through the server ----------

export class ServerAgentStore implements AgentStore {
  readonly demo = false;
  get(after: number) {
    return callServer<ChatData>({ action: 'chat.get', after });
  }
  async post(text: string, kind: MessageKind, ref = '') {
    return (await callServer<{ message: Message }>({ action: 'chat.post', text, kind, ref })).message;
  }
  async remove(id: number) {
    await callServer({ action: 'chat.delete', id });
  }
  createAgent(name: string) {
    return callServer<{ key: string; agents: Agent[] }>({ action: 'agents.create', name });
  }
  async newKey(id: string) {
    return (await callServer<{ key: string }>({ action: 'agents.newKey', id })).key;
  }
  async renameAgent(id: string, name: string) {
    return (await callServer<{ agents: Agent[] }>({ action: 'agents.rename', id, name })).agents;
  }
  async removeAgent(id: string) {
    return (await callServer<{ agents: Agent[] }>({ action: 'agents.remove', id })).agents;
  }
}

// ---------- sample data, kept in this browser ----------

const DEMO_KEY = 'jl.demo.agents';

interface DemoState {
  agents: Agent[];
  messages: Message[];
  nextId: number;
}

function demoSeed(now = Date.now()): DemoState {
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const agent = (id: string, name: string, kind: string, status: string, minAgo: number, seen: number, unread: number): Agent => ({
    unread,
    id,
    name,
    status,
    statusKind: kind,
    statusAt: at(minAgo),
    lastSeen: at(seen),
    createdAt: at(60 * 24 * 3),
  });
  const msgs: [number, string, string, string, string][] = [
    [190, 'Scout', 'update', 'Going through new Built In postings for implementation roles.', ''],
    [172, 'Scout', 'done', 'Added 6 new postings to To apply · Industry.', ''],
    [150, 'Writer', 'update', 'Tailoring the CV for Granite Peak Energy, Controls Engineer.', 'EX-001'],
    [131, 'Writer', 'question', 'Scout, is the Granite Peak role on-site or hybrid? The posting is unclear.', 'EX-001'],
    [124, 'Scout', 'note', 'Writer: hybrid, 2 days a week in Denver according to their careers page.', 'EX-001'],
    [95, 'Writer', 'done', 'CV and cover letter for Granite Peak ready in the Drive folder.\nApplied to Granite Peak through their careers page.', 'EX-001'],
    [64, 'Follow-up', 'update', 'Checking applications from 2 weeks ago for follow-ups.', ''],
    [41, 'Follow-up', 'blocked', 'Can’t find the recruiter email for Atlas Freight Co. Need a contact.', '12-25-2026-3'],
    [30, 'You', 'note', 'Follow-up: skip Atlas for now, I’ll message them on LinkedIn.', ''],
    [12, 'Writer', 'update', 'Starting the cover letter for Orchid Health Systems.', 'EX-005'],
  ];
  return {
    agents: [
      agent('demo-scout', 'Scout', 'done', 'Added 6 new postings to To apply · Industry.', 172, 9, 4),
      agent('demo-writer', 'Writer', 'update', 'Starting the cover letter for Orchid Health Systems.', 12, 2, 0),
      agent('demo-follow', 'Follow-up', 'blocked', 'Can’t find the recruiter email for Atlas Freight Co. Need a contact.', 41, 40, 2),
    ],
    messages: msgs.map(([min, author, kind, text, ref], i) => ({
      id: i + 1,
      seq: i + 1,
      updatedAt: author === 'Writer' && kind === 'done' ? at(min - 8) : null,
      author,
      fromOwner: author === 'You',
      kind,
      text,
      ref,
      at: at(min),
    })),
    nextId: msgs.length + 1,
  };
}

const fakeKey = () => `jla_sample_${Math.random().toString(36).slice(2, 12)}`;

export class DemoAgentStore implements AgentStore {
  readonly demo = true;
  static reset() {
    localStorage.removeItem(DEMO_KEY);
  }
  private load(): DemoState {
    try {
      const s = JSON.parse(localStorage.getItem(DEMO_KEY) ?? 'null') as DemoState | null;
      if (s?.agents && s.messages && s.messages.every((m) => typeof m.seq === 'number')) return s;
    } catch {
      /* start over */
    }
    const s = demoSeed();
    this.save(s);
    return s;
  }
  private save(s: DemoState) {
    localStorage.setItem(DEMO_KEY, JSON.stringify(s));
  }
  async get(after: number) {
    const s = this.load();
    return { agents: s.agents, messages: after ? s.messages.filter((m) => m.seq > after) : s.messages.slice(-100) };
  }
  async post(text: string, kind: MessageKind, ref = '') {
    const s = this.load();
    const id = s.nextId++;
    const m: Message = { id, seq: id, author: 'You', fromOwner: true, kind, text, ref, at: new Date().toISOString(), updatedAt: null };
    s.messages.push(m);
    // Your message turns every agent's flag on.
    s.agents = s.agents.map((a) => ({ ...a, unread: a.unread + 1 }));
    this.save(s);
    return m;
  }
  async remove(id: number) {
    const s = this.load();
    s.messages = s.messages.filter((m) => m.id !== id);
    this.save(s);
  }
  private checkName(s: DemoState, name: string, except = '') {
    const n = name.trim();
    if (!n) throw new Error('Give the agent a name.');
    if (s.agents.some((a) => a.id !== except && a.name.toLowerCase() === n.toLowerCase())) {
      throw new Error(`You already have an agent called “${n}”.`);
    }
    return n;
  }
  async createAgent(name: string) {
    const s = this.load();
    const n = this.checkName(s, name);
    s.agents.push({
      id: `demo-${Date.now()}`,
      name: n,
      status: '',
      statusKind: '',
      statusAt: null,
      lastSeen: null,
      createdAt: new Date().toISOString(),
      unread: s.messages.length,
    });
    s.agents.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    this.save(s);
    return { key: fakeKey(), agents: s.agents };
  }
  async newKey() {
    return fakeKey();
  }
  async renameAgent(id: string, name: string) {
    const s = this.load();
    const n = this.checkName(s, name, id);
    s.agents = s.agents.map((a) => (a.id === id ? { ...a, name: n } : a));
    this.save(s);
    return s.agents;
  }
  async removeAgent(id: string) {
    const s = this.load();
    s.agents = s.agents.filter((a) => a.id !== id);
    this.save(s);
    return s.agents;
  }
}
