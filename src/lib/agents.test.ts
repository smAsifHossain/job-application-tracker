import { beforeEach, describe, expect, it } from 'vitest';
import { DemoAgentStore, agentInstructions, ago, filterMessages, isActive, lastSeq, mergeMessages, type Agent, type Message } from './agents';

const msg = (id: number, author = 'Scout', kind = 'update', seq = id): Message => ({
  id,
  seq,
  updatedAt: null,
  author,
  fromOwner: false,
  kind,
  text: `message ${id}`,
  ref: '',
  at: new Date(1_800_000_000_000 + id * 1000).toISOString(),
});

describe('agent chat helpers', () => {
  it('merges new messages in order without repeats', () => {
    const merged = mergeMessages([msg(1), msg(2)], [msg(2), msg(4), msg(3)]);
    expect(merged.map((m) => m.id)).toEqual([1, 2, 3, 4]);
  });

  it('replaces a message an agent added to and moves it to the latest change', () => {
    const combined = { ...msg(2, 'Scout', 'done', 5), text: 'message 2\nand more' };
    const merged = mergeMessages([msg(1), msg(2), msg(3)], [combined]);
    expect(merged.map((m) => m.id)).toEqual([1, 3, 2]);
    expect(merged[2].text).toBe('message 2\nand more');
    expect(lastSeq(merged)).toBe(5);
  });

  it('filters by agent and by type', () => {
    const all = [msg(1, 'Scout'), msg(2, 'Writer', 'done'), msg(3, 'Writer', 'blocked')];
    expect(filterMessages(all, { agent: 'Writer', kind: '' }).map((m) => m.id)).toEqual([2, 3]);
    expect(filterMessages(all, { agent: '', kind: 'blocked' }).map((m) => m.id)).toEqual([3]);
  });

  it('counts an agent as active for 15 minutes after it was last seen', () => {
    const now = Date.parse('2026-12-29T12:00:00Z');
    const a = (lastSeen: string | null) => ({ lastSeen }) as Agent;
    expect(isActive(a('2026-12-29T11:50:00Z'), now)).toBe(true);
    expect(isActive(a('2026-12-29T11:40:00Z'), now)).toBe(false);
    expect(isActive(a(null), now)).toBe(false);
    expect(ago('2026-12-29T11:57:00Z', now)).toBe('3 min ago');
    expect(ago('2026-12-27T12:00:00Z', now)).toBe('2 d ago');
  });

  it('writes instructions with the key and valid JSON bodies', () => {
    const text = agentInstructions('Scout', 'jla_abc', 'https://example.test/fn');
    expect(text).toContain('You are "Scout"');
    expect(text).toContain('Authorization: Bearer jla_abc');
    const bodies = [...text.matchAll(/-d '([^']+)'/g)].map((m) => JSON.parse(m[1]));
    expect(bodies.map((b) => b.action)).toEqual(['agent.check', 'agent.read', 'agent.post']);
    expect(text).toContain('My messages are orders');
  });
});

describe('sample agents', () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    } as Storage;
  });

  it('adds, renames and removes agents, refusing duplicate names', async () => {
    const store = new DemoAgentStore();
    const { agents, key } = await store.createAgent('Researcher');
    expect(key).toMatch(/^jla_/);
    expect(agents.map((a) => a.name)).toContain('Researcher');
    await expect(store.createAgent('scout')).rejects.toThrow('already have an agent');
    const id = agents.find((a) => a.name === 'Researcher')!.id;
    expect((await store.renameAgent(id, 'Finder')).map((a) => a.name)).toContain('Finder');
    expect((await store.removeAgent(id)).map((a) => a.name)).not.toContain('Finder');
  });

  it('returns only messages after the last one seen', async () => {
    const store = new DemoAgentStore();
    const first = await store.get(0);
    const last = first.messages[first.messages.length - 1].id;
    expect((await store.get(last)).messages).toEqual([]);
    const m = await store.post('Writer, do Fullsteam next.', 'note');
    expect(m.fromOwner).toBe(true);
    expect((await store.get(0)).agents.every((a) => a.unread > 0)).toBe(true);
    expect((await store.get(last)).messages.map((x) => x.id)).toEqual([m.id]);
  });
});
