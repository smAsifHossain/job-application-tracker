import { beforeEach, describe, expect, it } from 'vitest';
import {
  DemoNotesStore,
  filterNotes,
  groupByDate,
  nextNoteId,
  noteColumns,
  parseNotes,
  serialToStamp,
  stampToSerial,
  type Note,
} from './notes';

const note = (p: Partial<Note>): Note => ({ id: 'N-0001', date: '2026-12-30', text: 'x', added: '', edited: '', row: 2, ...p });

describe('notes helpers', () => {
  it('numbers new notes after the highest ID', () => {
    expect(nextNoteId([])).toBe('N-0001');
    expect(nextNoteId(['N-0002', 'n-0010', 'other', ''])).toBe('N-0011');
  });

  it('turns times into Sheets serials and back', () => {
    const s = stampToSerial('2026-12-30T14:05');
    expect(Math.floor(s)).toBe(46386);
    expect(serialToStamp(s)).toBe('2026-12-30T14:05');
    expect(serialToStamp(46386)).toBe('2026-12-30T00:00');
  });

  it('finds columns by header, in any order', () => {
    expect(noteColumns(['Note ID', 'Note', 'Date'])).toEqual({ id: 0, text: 1, date: 2 });
    expect(noteColumns(['date', 'Notes'])).toEqual({ date: 0, text: 1 });
  });

  it('reads rows: serial or typed dates, skips empty notes', () => {
    const cols = noteColumns(['Date', 'Note', 'Added', 'Edited', 'Note ID']);
    const notes = parseNotes(
      [
        ['Date', 'Note', 'Added', 'Edited', 'Note ID'],
        [46386, ' First\r\nline two ', stampToSerial('2026-12-30T09:30'), '', 'N-0001'],
        ['', '', '', '', 'N-0002'],
        ['12/29/2026', 'Typed by hand', '12/29/2026 2:05 PM'],
        [null, 'No date', '2026-12-28 08:00'],
      ],
      cols,
    );
    expect(notes).toEqual([
      { id: 'N-0001', date: '2026-12-30', text: 'First\nline two', added: '2026-12-30T09:30', edited: '', row: 2 },
      { id: '', date: '2026-12-29', text: 'Typed by hand', added: '2026-12-29T14:05', edited: '', row: 4 },
      { id: '', date: '2026-12-28', text: 'No date', added: '2026-12-28T08:00', edited: '', row: 5 },
    ]);
  });

  it('groups by day, newest first, latest written first', () => {
    const groups = groupByDate([
      note({ id: 'a', date: '2026-12-29', added: '2026-12-29T10:00' }),
      note({ id: 'b', date: '2026-12-30', added: '2026-12-30T08:00' }),
      note({ id: 'c', date: '2026-12-30', added: '2026-12-30T12:00' }),
    ]);
    expect(groups.map((g) => [g.date, g.notes.map((n) => n.id)])).toEqual([
      ['2026-12-30', ['c', 'b']],
      ['2026-12-29', ['a']],
    ]);
  });

  it('searches text and dates', () => {
    const all = [note({ id: 'a', text: 'Call Northwind' }), note({ id: 'b', date: '2026-11-02', text: 'Portfolio' })];
    expect(filterNotes(all, 'north').map((n) => n.id)).toEqual(['a']);
    expect(filterNotes(all, '2026-11').map((n) => n.id)).toEqual(['b']);
    expect(filterNotes(all, ' ')).toHaveLength(2);
  });
});

describe('sample notes', () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });

  it('adds, edits and deletes', async () => {
    const store = new DemoNotesStore();
    const before = await store.load();
    const n = await store.create({ date: '2026-12-01', text: '  New note  ' });
    expect(n).toMatchObject({ id: nextNoteId(before.map((x) => x.id)), date: '2026-12-01', text: 'New note' });
    await store.update(n, { date: '2026-12-02', text: 'Changed' });
    const after = (await store.load()).find((x) => x.id === n.id)!;
    expect(after).toMatchObject({ date: '2026-12-02', text: 'Changed' });
    expect(after.edited).not.toBe('');
    await store.remove(after);
    expect((await store.load()).some((x) => x.id === n.id)).toBe(false);
  });
});
