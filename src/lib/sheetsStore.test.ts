/**
 * Runs SheetsStore against an in-memory fake of the Google Sheets API, shaped like the real
 * tracker sheet: formula columns, prefilled formula rows, HYPERLINK cells, Explore tabs without IDs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetsStore } from './sheetsStore';
import { ConflictError, draftOf, type Job } from './types';

type Cell = { v?: string | number | boolean; f?: string; link?: string; date?: boolean; checkbox?: boolean } | undefined;
interface FakeSheet {
  title: string;
  sheetId: number;
  rowCount: number;
  colCount: number;
  rows: Cell[][];
}
interface Body {
  requests: Record<string, any>[];
}

let sheets: FakeSheet[] = [];
let writes: Record<string, any>[] = [];

vi.mock('./api', () => ({
  sheetsApi: (path: string, init?: { method?: string; body?: Body }) => fake(path, init),
}));

// ---------- fake API ----------

const HYPERLINK = /^=HYPERLINK\("((?:[^"]|"")*)",\s*"((?:[^"]|"")*)"\)$/;
const evalCell = (c: Cell): string | number | boolean => {
  if (!c) return '';
  if (c.f) {
    const m = c.f.match(HYPERLINK);
    return m ? m[2].replace(/""/g, '"') : ''; // other formulas: treat as evaluating to blank
  }
  return c.v ?? '';
};
const linkOf = (c: Cell) => c?.link ?? c?.f?.match(HYPERLINK)?.[1];
const us = (n: number) => {
  const d = new Date(Date.UTC(1899, 11, 30) + n * 86_400_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
};
const formatted = (c: Cell) => {
  const v = evalCell(c);
  if (v === '') return undefined;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return typeof v === 'number' ? (c?.date ? us(v) : String(v)) : v;
};
const tabOf = (range: string) => decodeURIComponent(range).match(/^'((?:[^']|'')*)'!/)![1].replace(/''/g, "'");
const byTitle = (t: string) => sheets.find((s) => s.title === t)!;
const byId = (id: number) => sheets.find((s) => s.sheetId === id)!;
const trim = <T,>(row: T[]) => {
  let n = row.length;
  while (n > 0 && (row[n - 1] === '' || row[n - 1] == null)) n--;
  return row.slice(0, n);
};

async function fake(path: string, init?: { method?: string; body?: Body }): Promise<unknown> {
  if (path.includes(':batchUpdate')) {
    for (const r of init!.body!.requests) apply(r);
    writes.push(...init!.body!.requests);
    return {};
  }
  if (path.includes('/values/')) {
    const [range, qs] = path.split('/values/')[1].split('?');
    const s = byTitle(tabOf(range));
    const formula = qs.includes('valueRenderOption=FORMULA');
    const values = s.rows.map((row) => trim(Array.from(row, (c) => (formula ? c?.f ?? c?.v ?? '' : evalCell(c)))));
    while (values.length && !values[values.length - 1].length) values.pop();
    return { values };
  }
  const titles = [...path.matchAll(/ranges=([^&]+)/g)].map((m) => tabOf(m[1]));
  return {
    sheets: sheets
      .filter((s) => titles.includes(s.title))
      .map((s) => ({
        properties: { sheetId: s.sheetId, title: s.title, gridProperties: { rowCount: s.rowCount, columnCount: s.colCount } },
        data: [
          {
            rowData: s.rows.map((row) => ({
              values: Array.from(row, (c) => {
                const v = evalCell(c);
                return {
                  formattedValue: formatted(c),
                  hyperlink: linkOf(c),
                  effectiveValue:
                    typeof v === 'number' ? { numberValue: v } : typeof v === 'boolean' ? { boolValue: v } : undefined,
                  userEnteredValue: c?.f ? { formulaValue: c.f } : undefined,
                };
              }),
            })),
          },
        ],
      })),
  };
}

function apply(r: Record<string, any>) {
  if (r.updateCells) {
    const { range, rows } = r.updateCells;
    const s = byId(range.sheetId);
    const row = range.startRowIndex;
    const col = range.startColumnIndex;
    if (row >= s.rowCount || col >= s.colCount) throw new Error(`Out of grid: ${row},${col}`);
    s.rows[row] ??= [];
    const prev = s.rows[row][col];
    const uev = rows[0].values[0].userEnteredValue;
    s.rows[row][col] = !uev
      ? { date: prev?.date }
      : 'formulaValue' in uev
        ? { f: uev.formulaValue, date: prev?.date }
        : { v: uev.stringValue ?? uev.numberValue ?? uev.boolValue, date: prev?.date, checkbox: prev?.checkbox };
  } else if (r.setDataValidation) {
    const { range, rule } = r.setDataValidation;
    const s = byId(range.sheetId);
    if (range.endColumnIndex > s.colCount) throw new Error('Validation out of grid');
    for (let row = range.startRowIndex; row < Math.min(range.endRowIndex, s.rowCount); row++) {
      s.rows[row] ??= [];
      const c = (s.rows[row][range.startColumnIndex] ??= {});
      c.checkbox = rule.condition.type === 'BOOLEAN';
    }
  } else if (r.appendDimension) {
    const s = byId(r.appendDimension.sheetId);
    if (r.appendDimension.dimension === 'ROWS') s.rowCount += r.appendDimension.length;
    else s.colCount += r.appendDimension.length;
  } else if (r.deleteDimension) {
    const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
    const s = byId(sheetId);
    s.rows.splice(startIndex, endIndex - startIndex);
    s.rowCount -= endIndex - startIndex;
  } else if (r.copyPaste) {
    const { source: src, destination: dst, pasteType } = r.copyPaste;
    const s = byId(src.sheetId);
    if (dst.startRowIndex >= s.rowCount || dst.endColumnIndex > s.colCount) throw new Error('Paste out of grid');
    s.rows[dst.startRowIndex] ??= [];
    for (let i = 0; i < src.endColumnIndex - src.startColumnIndex; i++) {
      const from = s.rows[src.startRowIndex]?.[src.startColumnIndex + i];
      const to = (s.rows[dst.startRowIndex][dst.startColumnIndex + i] ??= {});
      if (pasteType === 'PASTE_FORMAT') to.date = from?.date;
      if (pasteType === 'PASTE_FORMULA' && from?.f) {
        to.f = from.f.replace(new RegExp(`(\\$?[A-Z])${src.startRowIndex + 1}\\b`, 'g'), `$1${dst.startRowIndex + 1}`);
      }
    }
  } else {
    throw new Error('Unexpected request ' + Object.keys(r)[0]);
  }
}

// ---------- fixture shaped like the real sheet ----------

const APP_HEADER = ['Job ID', 'Employer', 'Role', 'Status', 'Applied on', 'Follow-up due', 'Next action', 'Original job link', 'Contact info', 'Email used', 'Duties and requirements', 'Notes'];
const EXP_HEADER = APP_HEADER.slice(1);
const F_DUE = (r: number) => `=IF(AND($C${r}<>"",$D${r}="Applied",COUNT($E${r})=1),WORKDAY($E${r},7),"")`;
const F_NEXT = (r: number) => `=IF($C${r}="","",IF($D${r}="Applied","Follow up now",""))`;
const DEC_8 = 46364;
const DEC_10 = 46366;
const isoSerial = (iso: string) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000);

function appRow(r: number, id: Cell, emp: string, role: string, status: string, applied: number | null, link: Cell): Cell[] {
  return [id, { v: emp }, { v: role }, { v: status }, applied ? { v: applied, date: true } : { date: true }, { f: F_DUE(r), date: true }, { f: F_NEXT(r) }, link, {}, { v: 'me@example.com' }, { v: 'Duties' }, { v: 'Notes' }];
}
const emptyAppRow = (r: number): Cell[] => [{}, {}, {}, {}, { date: true }, { f: F_DUE(r), date: true }, { f: F_NEXT(r) }];

function setup({ prefilled = 2 } = {}) {
  const appRows: Cell[][] = [
    APP_HEADER.map((v) => ({ v })),
    appRow(2, { f: '=HYPERLINK("https://drive.example/folder1","12-08-2026-1")' }, 'Acme', 'Analyst', 'Applied', DEC_8, { v: 'Open posting', link: 'https://jobs.example/a' }),
    appRow(3, { v: '12-08-2026-2' }, 'Beta', 'Engineer', 'Rejected', DEC_8, { f: '=HYPERLINK("https://jobs.example/b","Open posting")' }),
    appRow(4, { v: '12-10-2026-1' }, 'Gamma', 'Manager', 'Applied', DEC_10, {}),
  ];
  for (let i = 0; i < prefilled; i++) appRows.push(emptyAppRow(appRows.length + 1));
  sheets = [
    { title: 'Applications', sheetId: 1, rowCount: appRows.length, colCount: 12, rows: appRows },
    {
      title: 'Explore',
      sheetId: 2,
      rowCount: 10,
      colCount: 11,
      rows: [
        EXP_HEADER.map((v) => ({ v })),
        [{}, {}, {}, { date: true }, { f: '=IF(AND($B2<>"",$C2="Applied"),1,"")' }, { f: '=IF($B2="","","x")' }],
        [{ v: 'Delta' }, { v: 'Consultant' }, { v: 'To apply' }, { date: true }, { f: '=IF(AND($B3<>"",$C3="Applied"),1,"")' }, { f: '=IF($B3="","","x")' }, { f: '=HYPERLINK("https://jobs.example/d","Open posting")' }],
        [{ v: 'Epsilon' }, { v: 'Analyst' }, { v: 'Skip' }],
      ],
    },
    {
      title: 'Explore-academia',
      sheetId: 3,
      rowCount: 5,
      colCount: 11,
      rows: [EXP_HEADER.map((v) => ({ v })), [{ v: 'Zeta U' }, { v: 'Lecturer' }, { v: 'To apply' }, {}, {}, {}, { v: 'https://jobs.zeta.edu/1' }]],
    },
  ];
  writes = [];
}

const cell = (title: string, row1: number, col0: number) => byTitle(title).rows[row1 - 1]?.[col0];
const find = (jobs: Job[], employer: string) => jobs.find((j) => j.employer === employer)!;

// ---------- tests ----------

describe('SheetsStore', () => {
  let store: SheetsStore;
  beforeEach(() => {
    setup();
    store = new SheetsStore('sheet-id');
  });

  it('reads all three tabs, with real link URLs and dates', async () => {
    const jobs = await store.load();
    expect(jobs.filter((j) => j.list === 'applied')).toHaveLength(3);
    const acme = find(jobs, 'Acme');
    expect(acme).toMatchObject({ id: '12-08-2026-1', appliedOn: '2026-12-08', link: 'https://jobs.example/a', driveLink: 'https://drive.example/folder1', row: 2 });
    expect(find(jobs, 'Beta').link).toBe('https://jobs.example/b');
    expect(find(jobs, 'Zeta U').link).toBe('https://jobs.zeta.edu/1');
    expect(jobs.find((j) => j.list === 'industry' && !j.employer)).toBeUndefined(); // blank formula row skipped
  });

  it('adds a Job ID column to the Explore tabs and fills IDs, once', async () => {
    const jobs = await store.load();
    expect(byTitle('Explore').colCount).toBe(12);
    expect(cell('Explore', 1, 11)?.v).toBe('Job ID');
    expect(cell('Explore', 3, 11)?.v).toBe('EX-001');
    expect(cell('Explore', 4, 11)?.v).toBe('EX-002');
    expect(cell('Explore-academia', 2, 11)?.v).toBe('AC-001');
    expect(find(jobs, 'Delta').id).toBe('EX-001');

    writes = [];
    await new SheetsStore('sheet-id').load();
    expect(writes).toHaveLength(0);
  });

  it('updates only changed cells and never touches formula columns', async () => {
    const jobs = await store.load();
    writes = [];
    const gamma = find(jobs, 'Gamma');
    await store.update(gamma, { ...draftOf(gamma), status: 'Follow-up sent', notes: 'Emailed HR' });
    expect(writes).toHaveLength(2);
    expect(cell('Applications', 4, 3)?.v).toBe('Follow-up sent');
    expect(cell('Applications', 4, 11)?.v).toBe('Emailed HR');
    expect(cell('Applications', 4, 5)?.f).toBe(F_DUE(4));
  });

  it('keeps the Drive link when the Job ID is renamed, and writes links as HYPERLINK', async () => {
    const jobs = await store.load();
    const acme = find(jobs, 'Acme');
    await store.update(acme, { ...draftOf(acme), id: '12-08-2026-9', link: 'https://jobs.example/new' });
    expect(cell('Applications', 2, 0)?.f).toBe('=HYPERLINK("https://drive.example/folder1","12-08-2026-9")');
    expect(cell('Applications', 2, 7)?.f).toBe('=HYPERLINK("https://jobs.example/new","Open posting")');
  });

  it('writes dates as real date values', async () => {
    const jobs = await store.load();
    const gamma = find(jobs, 'Gamma');
    await store.update(gamma, { ...draftOf(gamma), appliedOn: '2026-12-08' });
    expect(cell('Applications', 4, 4)).toMatchObject({ v: DEC_8, date: true });
  });

  it('finds the right row even after rows move in the sheet', async () => {
    const jobs = await store.load();
    byTitle('Applications').rows.splice(1, 0, appRow(2, { v: '12-01-2026-1' }, 'Inserted', 'Role', 'Applied', DEC_8, {}));
    byTitle('Applications').rowCount++;
    const gamma = find(jobs, 'Gamma');
    await store.update(gamma, { ...draftOf(gamma), notes: 'moved' });
    expect(cell('Applications', 5, 1)?.v).toBe('Gamma');
    expect(cell('Applications', 5, 11)?.v).toBe('moved');
    expect(cell('Applications', 2, 11)?.v).toBe('Notes');
  });

  it('refuses to overwrite a field someone changed in the sheet, unless forced', async () => {
    const jobs = await store.load();
    byTitle('Applications').rows[3][11] = { v: 'Edited in the sheet' };
    const gamma = find(jobs, 'Gamma');
    await expect(store.update(gamma, { ...draftOf(gamma), notes: 'Mine' })).rejects.toBeInstanceOf(ConflictError);
    await store.update(gamma, { ...draftOf(gamma), notes: 'Mine' }, true);
    expect(cell('Applications', 4, 11)?.v).toBe('Mine');
  });

  it('adds a new application into the first prefilled row after the data', async () => {
    const jobs = await store.load();
    writes = [];
    const base = draftOf(find(jobs, 'Gamma'));
    const id = await store.create('applied', { ...base, id: '', employer: 'Omega', role: 'Dev', status: 'Applied', appliedOn: '2026-12-10', link: '' });
    expect(id).toBe('12-10-2026-2');
    expect(cell('Applications', 5, 0)?.v).toBe('12-10-2026-2');
    expect(cell('Applications', 5, 1)?.v).toBe('Omega');
    expect(cell('Applications', 5, 4)).toMatchObject({ v: DEC_10, date: true });
    expect(cell('Applications', 5, 5)?.f).toBe(F_DUE(5)); // existing formula kept
    expect(writes.some((w) => w.appendDimension || w.copyPaste)).toBe(false);
  });

  it('grows the sheet and copies formulas when there is no prefilled row', async () => {
    setup({ prefilled: 0 });
    store = new SheetsStore('sheet-id');
    const jobs = await store.load();
    await store.create('applied', { ...draftOf(find(jobs, 'Gamma')), id: '', employer: 'Omega', role: 'Dev' });
    expect(byTitle('Applications').rowCount).toBe(5);
    expect(cell('Applications', 5, 1)?.v).toBe('Omega');
    expect(cell('Applications', 5, 5)?.f).toBe(F_DUE(5));
    expect(cell('Applications', 5, 6)?.f).toBe(F_NEXT(5));
    expect(cell('Applications', 5, 4)?.date).toBe(true);
  });

  it('never reuses an existing Job ID', async () => {
    const jobs = await store.load();
    const id = await store.create('applied', { ...draftOf(find(jobs, 'Gamma')), id: '12-08-2026-2', employer: 'Dup', appliedOn: '2026-12-08' });
    expect(id).toBe('12-08-2026-3');
  });

  it('marks a To apply job as applied in one batch', async () => {
    const jobs = await store.load();
    writes = [];
    const id = await store.markApplied(find(jobs, 'Delta'), '2026-12-10');
    expect(id).toBe('12-10-2026-2');
    expect(cell('Applications', 5, 1)?.v).toBe('Delta');
    expect(cell('Applications', 5, 3)?.v).toBe('Applied');
    expect(cell('Applications', 5, 7)?.f).toBe('=HYPERLINK("https://jobs.example/d","Open posting")');
    expect(cell('Explore', 3, 2)?.v).toBe('Applied');
    expect(cell('Explore', 3, 3)?.v).toBe(DEC_10);
  });

  it('adds a Favourite checkbox column the first time you star something', async () => {
    const jobs = await store.load();
    expect(jobs.every((j) => j.favourite === false)).toBe(true);
    await store.setFavourite(find(jobs, 'Beta'), true);
    expect(cell('Applications', 1, 12)?.v).toBe('Favourite');
    expect(cell('Applications', 3, 12)).toMatchObject({ v: true, checkbox: true });
    expect(cell('Applications', 2, 12)?.checkbox).toBe(true); // the whole column becomes checkboxes
    const after = await store.load();
    expect(after.filter((j) => j.favourite).map((j) => j.employer)).toEqual(['Beta']);
    await store.setFavourite(find(after, 'Beta'), false);
    expect(find(await store.load(), 'Beta').favourite).toBe(false);
  });

  it('reads an existing Favourite column wherever it is', async () => {
    const app = byTitle('Applications');
    app.rows[0].splice(3, 0, { v: 'Favourite' });
    app.rows[1].splice(3, 0, { v: true, checkbox: true });
    app.rows[2].splice(3, 0, { v: false, checkbox: true });
    app.colCount++;
    const jobs = await store.load();
    expect(find(jobs, 'Acme')).toMatchObject({ favourite: true, status: 'Applied' });
    expect(find(jobs, 'Beta')).toMatchObject({ favourite: false, status: 'Rejected' });
    await store.setFavourite(find(jobs, 'Gamma'), true);
    expect(cell('Applications', 4, 3)?.v).toBe(true);
  });

  it('keeps the star when a favourite To apply job is marked as applied', async () => {
    let jobs = await store.load();
    await store.setFavourite(find(jobs, 'Acme'), true); // gives Applications its Favourite column
    await store.setFavourite(find(jobs, 'Delta'), true);
    jobs = await store.load();
    await store.markApplied(find(jobs, 'Delta'), '2026-12-10');
    const after = await store.load();
    expect(after.find((j) => j.list === 'applied' && j.employer === 'Delta')?.favourite).toBe(true);
  });

  it('lets you type over the follow-up formula, and puts the formula back when cleared', async () => {
    const jobs = await store.load();
    const acme = find(jobs, 'Acme');
    expect(acme.followUpManual).toBe(false);
    await store.update(acme, { ...draftOf(acme), followUpDue: '2026-12-20', nextAction: 'Call Sam' });
    expect(cell('Applications', 2, 5)).toMatchObject({ v: isoSerial('2026-12-20') });
    expect(cell('Applications', 2, 5)?.f).toBeUndefined();
    expect(cell('Applications', 2, 6)?.v).toBe('Call Sam');
    const typed = find(await store.load(), 'Acme');
    expect(typed).toMatchObject({ followUpDue: '2026-12-20', followUpManual: true, nextAction: 'Call Sam', nextActionManual: true });
    await store.update(typed, { ...draftOf(typed), followUpDue: '', nextAction: '' });
    expect(cell('Applications', 2, 5)?.f).toBe(F_DUE(2));
    expect(cell('Applications', 2, 6)?.f).toBe(F_NEXT(2));
    expect(find(await store.load(), 'Acme')).toMatchObject({ followUpManual: false, nextActionManual: false });
  });

  it('edits the Drive folder link behind the Job ID, and the star, from the form', async () => {
    const jobs = await store.load();
    const beta = find(jobs, 'Beta');
    await store.update(beta, { ...draftOf(beta), driveLink: 'https://drive.example/new', favourite: true });
    expect(cell('Applications', 3, 0)?.f).toBe('=HYPERLINK("https://drive.example/new","12-08-2026-2")');
    expect(find(await store.load(), 'Beta')).toMatchObject({ driveLink: 'https://drive.example/new', favourite: true });
    const acme = find(jobs, 'Acme');
    await store.update(acme, { ...draftOf(acme), driveLink: '' });
    expect(cell('Applications', 2, 0)?.v).toBe('12-08-2026-1');
  });

  it('records the email used when a To apply job is marked as applied', async () => {
    const jobs = await store.load();
    await store.markApplied(find(jobs, 'Delta'), '2026-12-10', 'me@work.example');
    expect(cell('Applications', 5, 9)?.v).toBe('me@work.example');
    expect(cell('Explore', 3, 8)?.v).toBe('me@work.example');
    expect(cell('Applications', 5, 5)?.f).toBe(F_DUE(5)); // the formula decides the new row's follow-up
  });

  it('deletes the right row', async () => {
    const jobs = await store.load();
    await store.remove(find(jobs, 'Beta'));
    const after = await store.load();
    expect(after.filter((j) => j.list === 'applied').map((j) => j.employer)).toEqual(['Acme', 'Gamma']);
  });

  it('explains a missing tab clearly', async () => {
    sheets = sheets.filter((s) => s.title !== 'Explore');
    await expect(store.load()).rejects.toThrow(/no "Explore" tab/);
  });
});
