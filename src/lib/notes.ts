/**
 * Notes: free-form notes, each filed under a date. They live in a "Notes" tab of your job
 * tracker sheet (Date | Note | Added | Edited | Note ID), which Job Ledger adds the first time.
 * Rows are found by Note ID right before every write, so sorting the tab in Sheets is safe.
 */
import { sheetsApi } from './api';
import { parseLooseDate, serialToISO, todayISO } from './dates';

export const NOTES_TAB = 'Notes';

export interface Note {
  id: string;
  /** The day the note is filed under (ISO date). */
  date: string;
  text: string;
  /** When it was written and last changed: local time, "2026-12-30T14:05", or ''. */
  added: string;
  edited: string;
  /** Sheet row (1-based); 0 in sample data. */
  row: number;
}

export interface NoteDraft {
  date: string;
  text: string;
}

export interface NotesStore {
  readonly kind: 'sheets' | 'demo';
  load(): Promise<Note[]>;
  create(draft: NoteDraft): Promise<Note>;
  update(note: Note, draft: NoteDraft): Promise<void>;
  remove(note: Note): Promise<void>;
}

// ---------- helpers (pure, tested) ----------

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = 86_400_000;
const SHEETS_EPOCH = Date.UTC(1899, 11, 30);
export const cleanText = (s: string) => s.replace(/\r\n/g, '\n').trim();

/** Now, as local wall-clock time: "2026-12-30T14:05". */
export function localStamp(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-12-30T14:05" ⇄ a Sheets date-time serial (days since 1899-12-30, with the time as a fraction). */
export function stampToSerial(stamp: string): number {
  const m = stamp.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return 0;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return Math.round(((t - SHEETS_EPOCH) / DAY) * 1e6) / 1e6;
}

export function serialToStamp(serial: number): string {
  const d = new Date(SHEETS_EPOCH + Math.round(serial * 1440) * 60_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** A date-time cell typed by hand: "12/30/2026 14:05", "2026-12-30 2:05 PM", or just a date. */
function parseStamp(v: unknown): string {
  if (typeof v === 'number') return serialToStamp(v);
  const s = String(v ?? '').trim();
  if (!s) return '';
  const m = s.match(/^(.+?)[ T](\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  const date = parseLooseDate(m ? m[1] : s);
  if (!date) return '';
  if (!m) return `${date}T00:00`;
  let h = +m[2] % 24;
  if (m[4]) h = (h % 12) + (/pm/i.test(m[4]) ? 12 : 0);
  return `${date}T${pad(h)}:${m[3]}`;
}

function parseDate(v: unknown): string {
  if (typeof v === 'number') return serialToISO(v);
  return parseLooseDate(String(v ?? ''));
}

/** "N-0007" after the highest number in use. */
export function nextNoteId(ids: string[]): string {
  let max = 0;
  for (const id of ids) {
    const m = id.match(/^N-(\d+)$/i);
    if (m) max = Math.max(max, +m[1]);
  }
  return `N-${String(max + 1).padStart(4, '0')}`;
}

export type NoteField = 'date' | 'text' | 'added' | 'edited' | 'id';
export const NOTE_HEADERS: Record<NoteField, string> = { date: 'Date', text: 'Note', added: 'Added', edited: 'Edited', id: 'Note ID' };
/** Column order for a new Notes tab. */
export const NOTE_COLUMNS: NoteField[] = ['date', 'text', 'added', 'edited', 'id'];
export type NoteCols = Partial<Record<NoteField, number>>;
type Cell = string | number | boolean | null | undefined;

export function noteColumns(header: Cell[]): NoteCols {
  const names = header.map((h) => String(h ?? '').trim().toLowerCase());
  const cols: NoteCols = {};
  for (const k of NOTE_COLUMNS) {
    const i = names.indexOf(NOTE_HEADERS[k].toLowerCase());
    if (i >= 0) cols[k] = i;
  }
  // Also accept a few obvious alternatives someone might type.
  if (cols.text == null) {
    const i = names.findIndex((n) => n === 'notes' || n === 'text');
    if (i >= 0) cols.text = i;
  }
  return cols;
}

/** Notes from the tab's values (UNFORMATTED_VALUE, dates as serials). Rows without text are skipped. */
export function parseNotes(rows: Cell[][], cols: NoteCols): Note[] {
  const get = (r: Cell[], k: NoteField) => (cols[k] == null ? undefined : r[cols[k]!]);
  const out: Note[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const text = cleanText(String(get(r, 'text') ?? ''));
    if (!text) continue;
    const added = parseStamp(get(r, 'added'));
    out.push({
      id: String(get(r, 'id') ?? '').trim(),
      date: parseDate(get(r, 'date')) || added.slice(0, 10),
      text,
      added,
      edited: parseStamp(get(r, 'edited')),
      row: i + 1,
    });
  }
  return out;
}

/** Newest day first; within a day, the latest written first. */
export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort(
    (a, b) => (b.date || '').localeCompare(a.date || '') || (b.added || '').localeCompare(a.added || '') || b.row - a.row,
  );
}

export function groupByDate(notes: Note[]): { date: string; notes: Note[] }[] {
  const groups: { date: string; notes: Note[] }[] = [];
  for (const n of sortNotes(notes)) {
    const last = groups[groups.length - 1];
    if (last && last.date === n.date) last.notes.push(n);
    else groups.push({ date: n.date, notes: [n] });
  }
  return groups;
}

export function filterNotes(notes: Note[], query: string): Note[] {
  const q = query.trim().toLowerCase();
  if (!q) return notes;
  return notes.filter((n) => n.text.toLowerCase().includes(q) || n.date.includes(q));
}

// ---------- the Notes tab in your sheet ----------

type Request = Record<string, unknown>;
type CellValue = { stringValue: string } | { numberValue: number } | null;
interface TabInfo {
  sheetId: number;
  title: string;
  rowCount: number;
  colCount: number;
}
const TEMPLATE_ROWS = 500;
const DATE_FORMAT = { type: 'DATE', pattern: 'M/d/yyyy' };
const STAMP_FORMAT = { type: 'DATE_TIME', pattern: 'M/d/yyyy h:mm am/pm' };
const quoteTab = (t: string) => `'${t.replace(/'/g, "''")}'`;

export class SheetsNotesStore implements NotesStore {
  readonly kind = 'sheets' as const;
  private tab: TabInfo | null = null;
  private cols: NoteCols = {};
  /** True once this session added the Notes tab to the sheet. */
  addedTab = false;

  constructor(private spreadsheetId: string) {}

  private api<T>(path: string, body?: unknown) {
    return sheetsApi<T>(path, body === undefined ? undefined : { method: 'POST', body });
  }

  private batch(requests: Request[]) {
    if (!requests.length) return Promise.resolve();
    return this.api(`${this.spreadsheetId}:batchUpdate`, { requests });
  }

  /** Finds the Notes tab, adding it (with headers and formats) when the sheet has none. */
  private async findTab(): Promise<TabInfo> {
    const fields = 'sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))';
    const meta = await this.api<{
      sheets: { properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }[];
    }>(`${this.spreadsheetId}?fields=${encodeURIComponent(fields)}`);
    const found = meta.sheets.find((s) => s.properties.title.trim().toLowerCase() === NOTES_TAB.toLowerCase());
    if (found) {
      const p = found.properties;
      return { sheetId: p.sheetId, title: p.title, rowCount: p.gridProperties.rowCount, colCount: p.gridProperties.columnCount };
    }
    const r = await this.api<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>(`${this.spreadsheetId}:batchUpdate`, {
      requests: [
        {
          addSheet: {
            properties: { title: NOTES_TAB, gridProperties: { rowCount: TEMPLATE_ROWS, columnCount: NOTE_COLUMNS.length, frozenRowCount: 1 } },
          },
        },
      ],
    });
    const sheetId = r.replies[0].addSheet.properties.sheetId;
    await this.batch(notesTemplate(sheetId));
    this.addedTab = true;
    return { sheetId, title: NOTES_TAB, rowCount: TEMPLATE_ROWS, colCount: NOTE_COLUMNS.length };
  }

  private async readRows(title: string): Promise<Cell[][]> {
    const range = encodeURIComponent(`${quoteTab(title)}!A1:Z`);
    const r = await this.api<{ values?: Cell[][] }>(
      `${this.spreadsheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
    );
    return r.values ?? [];
  }

  async load(): Promise<Note[]> {
    const tab = (this.tab = await this.findTab());
    const rows = await this.readRows(tab.title);
    const header = rows[0] ?? [];
    this.cols = noteColumns(header);
    const fixes: Request[] = [];

    // A Notes tab someone made by hand: add the columns it's missing, after the last one in use.
    const missing = NOTE_COLUMNS.filter((k) => this.cols[k] == null);
    if (missing.length) {
      let next = Math.max(header.length, ...Object.values(this.cols).map((c) => (c ?? -1) + 1));
      if (next + missing.length > tab.colCount) {
        fixes.push({ appendDimension: { sheetId: tab.sheetId, dimension: 'COLUMNS', length: next + missing.length - tab.colCount } });
        tab.colCount = next + missing.length;
      }
      for (const k of missing) {
        this.cols[k] = next;
        fixes.push(cellReq(tab, 0, next, { stringValue: NOTE_HEADERS[k] }, { textFormat: { bold: true } }));
        next++;
      }
    }

    // Notes typed straight into the sheet get an ID, so the app can find them again.
    const notes = parseNotes(rows, this.cols);
    const ids = notes.map((n) => n.id).filter(Boolean);
    for (const n of notes) {
      if (n.id) continue;
      n.id = nextNoteId(ids);
      ids.push(n.id);
      fixes.push(cellReq(tab, n.row - 1, this.cols.id!, { stringValue: n.id }));
    }
    await this.batch(fixes);
    return notes;
  }

  private ready(): { tab: TabInfo; cols: Required<NoteCols> } {
    if (!this.tab || NOTE_COLUMNS.some((k) => this.cols[k] == null)) throw new Error('Your notes have not loaded yet.');
    return { tab: this.tab, cols: this.cols as Required<NoteCols> };
  }

  async create(draft: NoteDraft): Promise<Note> {
    const { tab, cols } = this.ready();
    const rows = await this.readRows(tab.title);
    let last = 0;
    rows.forEach((r, i) => {
      if (i > 0 && r?.some((v) => String(v ?? '').trim() !== '')) last = i;
    });
    const idx = last + 1;
    const id = nextNoteId(rows.slice(1).map((r) => String(r?.[cols.id] ?? '').trim()));
    const added = localStamp();
    const reqs: Request[] = [];
    if (idx >= tab.rowCount) {
      reqs.push({ appendDimension: { sheetId: tab.sheetId, dimension: 'ROWS', length: idx - tab.rowCount + 50 } });
      tab.rowCount = idx + 50;
    }
    reqs.push(
      cellReq(tab, idx, cols.date, dateValue(draft.date), { numberFormat: DATE_FORMAT }),
      cellReq(tab, idx, cols.text, { stringValue: cleanText(draft.text) }, { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' }),
      cellReq(tab, idx, cols.added, { numberValue: stampToSerial(added) }, { numberFormat: STAMP_FORMAT }),
      cellReq(tab, idx, cols.id, { stringValue: id }),
    );
    await this.batch(reqs);
    return { id, date: draft.date, text: cleanText(draft.text), added, edited: '', row: idx + 1 };
  }

  private async rowOf(note: Note): Promise<{ idx: number; rows: Cell[][] }> {
    const { tab, cols } = this.ready();
    const rows = await this.readRows(tab.title);
    const hits: number[] = [];
    for (let i = 1; i < rows.length; i++) if (String(rows[i]?.[cols.id] ?? '').trim() === note.id) hits.push(i);
    if (!hits.length) throw new Error('This note is no longer in the sheet. It may have been deleted there. Refresh and try again.');
    return { idx: hits.includes(note.row - 1) ? note.row - 1 : hits[0], rows };
  }

  async update(note: Note, draft: NoteDraft): Promise<void> {
    const { tab, cols } = this.ready();
    const { idx, rows } = await this.rowOf(note);
    if (cleanText(String(rows[idx]?.[cols.text] ?? '')) !== note.text) {
      throw new Error('This note was changed in the sheet after you opened it. Refresh to see that version, then edit again.');
    }
    await this.batch([
      cellReq(tab, idx, cols.date, dateValue(draft.date), { numberFormat: DATE_FORMAT }),
      cellReq(tab, idx, cols.text, { stringValue: cleanText(draft.text) }, { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' }),
      cellReq(tab, idx, cols.edited, { numberValue: stampToSerial(localStamp()) }, { numberFormat: STAMP_FORMAT }),
    ]);
  }

  async remove(note: Note): Promise<void> {
    const { tab } = this.ready();
    const { idx } = await this.rowOf(note);
    await this.batch([{ deleteDimension: { range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: idx, endIndex: idx + 1 } } }]);
  }
}

const dateValue = (iso: string): CellValue => {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return { numberValue: Math.round((Date.UTC(y, m - 1, d) - SHEETS_EPOCH) / DAY) };
};

function cellReq(tab: TabInfo, row: number, col: number, value: CellValue, format?: Record<string, unknown>): Request {
  return {
    updateCells: {
      range: { sheetId: tab.sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: col, endColumnIndex: col + 1 },
      rows: [{ values: [{ ...(value ? { userEnteredValue: value } : {}), ...(format ? { userEnteredFormat: format } : {}) }] }],
      fields: format ? 'userEnteredValue,' + Object.keys(format).map((k) => `userEnteredFormat.${k}`).join(',') : 'userEnteredValue',
    },
  };
}

/** Headers, date formats, wrapping and widths for a new Notes tab. */
export function notesTemplate(sheetId: number): Request[] {
  const col = (k: NoteField) => NOTE_COLUMNS.indexOf(k);
  const range = (k: NoteField) => ({ sheetId, startRowIndex: 1, endRowIndex: TEMPLATE_ROWS, startColumnIndex: col(k), endColumnIndex: col(k) + 1 });
  const width = (k: NoteField, pixelSize: number) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension: 'COLUMNS', startIndex: col(k), endIndex: col(k) + 1 },
      properties: { pixelSize },
      fields: 'pixelSize',
    },
  });
  return [
    {
      updateCells: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: NOTE_COLUMNS.length },
        rows: [{ values: NOTE_COLUMNS.map((k) => ({ userEnteredValue: { stringValue: NOTE_HEADERS[k] }, userEnteredFormat: { textFormat: { bold: true } } })) }],
        fields: 'userEnteredValue,userEnteredFormat.textFormat.bold',
      },
    },
    { repeatCell: { range: range('date'), cell: { userEnteredFormat: { numberFormat: DATE_FORMAT } }, fields: 'userEnteredFormat.numberFormat' } },
    ...(['added', 'edited'] as const).map((k) => ({
      repeatCell: { range: range(k), cell: { userEnteredFormat: { numberFormat: STAMP_FORMAT } }, fields: 'userEnteredFormat.numberFormat' },
    })),
    {
      repeatCell: {
        range: range('text'),
        cell: { userEnteredFormat: { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' } },
        fields: 'userEnteredFormat.wrapStrategy,userEnteredFormat.verticalAlignment',
      },
    },
    width('date', 100),
    width('text', 520),
    width('added', 160),
    width('edited', 160),
    width('id', 90),
  ];
}

// ---------- sample data, kept in this browser ----------

const DEMO_KEY = 'jl.demo.notes';
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));

function shift(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return localStamp(d).slice(0, 10);
}

function seedNotes(): Note[] {
  const n = (id: number, days: number, time: string, text: string): Note => ({
    id: `N-${String(id).padStart(4, '0')}`,
    date: shift(days),
    text,
    added: `${shift(days)}T${time}`,
    edited: '',
    row: 0,
  });
  return [
    n(1, 6, '09:12', 'Portfolio: swap the second case study for the logistics dashboard. It shows more SQL.'),
    n(2, 3, '18:40', 'Call with a recruiter at Northwind. They hire in batches every quarter; next round opens in February.\nAsk about remote options next time.'),
    n(3, 1, '08:05', 'Rewrite the cover letter opening. Lead with the migration project, not the degree.'),
    n(4, 0, '10:30', 'Follow up with Halcyon Labs on Friday if no reply.'),
    n(5, 0, '13:15', 'Good resource for system design practice: https://example.com/system-design-notes'),
  ];
}

export class DemoNotesStore implements NotesStore {
  readonly kind = 'demo' as const;

  static reset() {
    localStorage.removeItem(DEMO_KEY);
  }

  private read(): Note[] {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) return JSON.parse(raw) as Note[];
    } catch {
      /* fall through */
    }
    const notes = seedNotes();
    this.write(notes);
    return notes;
  }

  private write(notes: Note[]) {
    localStorage.setItem(DEMO_KEY, JSON.stringify(notes));
  }

  async load(): Promise<Note[]> {
    await wait();
    return this.read();
  }

  async create(draft: NoteDraft): Promise<Note> {
    await wait();
    const notes = this.read();
    const note: Note = { id: nextNoteId(notes.map((x) => x.id)), date: draft.date || todayISO(), text: cleanText(draft.text), added: localStamp(), edited: '', row: 0 };
    this.write([...notes, note]);
    return note;
  }

  async update(note: Note, draft: NoteDraft): Promise<void> {
    await wait();
    const notes = this.read();
    const i = notes.findIndex((x) => x.id === note.id);
    if (i < 0) throw new Error('This note is gone. Refresh and try again.');
    notes[i] = { ...notes[i], date: draft.date, text: cleanText(draft.text), edited: localStamp() };
    this.write(notes);
  }

  async remove(note: Note): Promise<void> {
    await wait();
    this.write(this.read().filter((x) => x.id !== note.id));
  }
}
