/**
 * Runs the PhD store against an in-memory fake of the Sheets API, shaped like a real PhD tracker:
 * a Dashboard tab to ignore, a Europe tab with dropdowns, HYPERLINK cells and a Days Left formula.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PhdSheetsStore, phdTemplateRequests, daysLeftFormula } from './phdStore';
import { PhdConflictError, phdDraftOf, type Phd } from './phd';

type Cell = { v?: string | number; f?: string } | undefined;
interface FakeSheet {
  title: string;
  sheetId: number;
  rowCount: number;
  colCount: number;
  rows: Cell[][];
  validation?: Record<number, { values: string[]; strict: boolean }>;
}
let sheets: FakeSheet[] = [];
let calls: { path: string; tracker?: string }[] = [];

vi.mock('./api', () => ({
  sheetsApi: (path: string, init?: { body?: { requests: Record<string, any>[] } }, tracker?: string) => {
    calls.push({ path, tracker });
    return fake(path, init);
  },
}));

const HL = /^=HYPERLINK\("((?:[^"]|"")*)","((?:[^"]|"")*)"\)$/;
const evalCell = (c: Cell) => (c?.f ? (c.f.match(HL)?.[2] ?? 'formula') : (c?.v ?? ''));
const tabOf = (range: string) => decodeURIComponent(range).match(/^'((?:[^']|'')*)'!/)![1];
const byId = (id: number) => sheets.find((s) => s.sheetId === id)!;
const serial = (iso: string) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86_400_000);

async function fake(path: string, init?: { body?: { requests: Record<string, any>[] } }): Promise<unknown> {
  if (path.includes(':batchUpdate')) {
    for (const r of init!.body!.requests) apply(r);
    return {};
  }
  if (path.includes('/values/')) {
    const [range, qs] = path.split('/values/')[1].split('?');
    const s = sheets.find((x) => x.title === tabOf(range))!;
    const formula = qs.includes('FORMULA');
    return { values: s.rows.map((r) => Array.from(r, (c) => (formula ? (c?.f ?? c?.v ?? '') : evalCell(c)))) };
  }
  if (!path.includes('includeGridData')) {
    return { sheets: sheets.map((s) => ({ properties: { title: s.title } })) };
  }
  const ranges = [...path.matchAll(/ranges=([^&]+)/g)].map((m) => decodeURIComponent(m[1]));
  if (path.includes('dataValidation')) {
    const s = sheets.find((x) => x.title === tabOf(ranges[0]))!;
    const values = Array.from({ length: s.colCount }, (_, i) =>
      s.validation?.[i]
        ? {
            dataValidation: {
              condition: { type: 'ONE_OF_LIST', values: s.validation[i].values.map((userEnteredValue) => ({ userEnteredValue })) },
              strict: s.validation[i].strict,
            },
          }
        : {},
    );
    return { sheets: [{ data: [{ rowData: [{ values }] }] }] };
  }
  return {
    sheets: ranges.map((r) => {
      const s = sheets.find((x) => x.title === tabOf(r))!;
      return {
        properties: { sheetId: s.sheetId, title: s.title, gridProperties: { rowCount: s.rowCount, columnCount: s.colCount } },
        data: [
          {
            rowData: s.rows.map((row) => ({
              values: Array.from(row, (c) => {
                const v = evalCell(c);
                const isDate = typeof v === 'number';
                return {
                  formattedValue: v === '' ? undefined : isDate ? new Date(Date.UTC(1899, 11, 30) + v * 86_400_000).toISOString().slice(0, 10) : String(v),
                  effectiveValue: isDate ? { numberValue: v } : undefined,
                  hyperlink: c?.f?.match(HL)?.[1],
                  userEnteredValue: c?.f ? { formulaValue: c.f } : undefined,
                };
              }),
            })),
          },
        ],
      };
    }),
  };
}

function apply(r: Record<string, any>) {
  if (r.updateCells) {
    const { range, rows } = r.updateCells;
    const s = byId(range.sheetId);
    if (range.startRowIndex >= s.rowCount) throw new Error('Out of grid');
    s.rows[range.startRowIndex] ??= [];
    const u = rows[0].values[0].userEnteredValue;
    s.rows[range.startRowIndex][range.startColumnIndex] = !u ? undefined : 'formulaValue' in u ? { f: u.formulaValue } : { v: u.stringValue ?? u.numberValue };
  } else if (r.copyPaste) {
    const { source, destination, pasteType } = r.copyPaste;
    const s = byId(source.sheetId);
    if (pasteType !== 'PASTE_FORMULA') return;
    for (let c = source.startColumnIndex; c < source.endColumnIndex; c++) {
      const f = s.rows[source.startRowIndex]?.[c]?.f;
      if (!f) continue;
      s.rows[destination.startRowIndex] ??= [];
      s.rows[destination.startRowIndex][c] = { f: f.replace(/([A-Z])(\d+)/g, (_, col) => col + (destination.startRowIndex + 1)) };
    }
  } else if (r.appendDimension) {
    byId(r.appendDimension.sheetId).rowCount += r.appendDimension.length;
  } else if (r.deleteDimension) {
    const { range } = r.deleteDimension;
    byId(range.sheetId).rows.splice(range.startIndex, range.endIndex - range.startIndex);
  } else if (r.setDataValidation) {
    const { range, rule } = r.setDataValidation;
    const s = byId(range.sheetId);
    s.validation ??= {};
    s.validation[range.startColumnIndex] = { values: rule.condition.values.map((x: any) => x.userEnteredValue), strict: rule.strict };
  }
}

const HEAD = ['ID', 'Priority', 'Personal Fit', 'Application Status', 'Application Date', 'Country', 'Institution', 'Ranking (QS 2027)', 'Category', 'Position', 'Deadline', 'Days Left / Status', 'Supervisor / Email'];
const dl = (r: number) => `=IF(A${r}="","",IF(K${r}="","Rolling / verify","x"))`;

beforeEach(() => {
  calls = [];
  sheets = [
    { title: 'Dashboard', sheetId: 1, rowCount: 50, colCount: 26, rows: [[{ v: 'Europe PhD Dashboard' }]] },
    {
      title: 'Europe',
      sheetId: 2,
      rowCount: 5,
      colCount: 13,
      validation: {
        1: { values: ['High', 'Medium', 'Low'], strict: true },
        3: { values: ['Need to Apply', 'Preparing', 'Applied', 'Rejected'], strict: true },
        5: { values: ['Germany', 'Sweden'], strict: true },
      },
      rows: [
        HEAD.map((v) => ({ v })),
        [
          { v: 'DE-KIT-HEALTH' }, { v: 'High' }, { v: 'Very Strong' }, { v: 'Applied' }, { v: serial('2026-12-19') }, { v: 'Germany' },
          { v: 'Karlsruhe Institute of Technology' }, { f: '=HYPERLINK("https://qs.example/kit","QS 2027 #110")' }, { v: 'Medical AI' },
          { f: '=HYPERLINK("https://kit.example/jobs","PhD — Health AI")' }, undefined, { f: dl(2) }, { v: 'Prof. B\nb@kit.example' },
        ],
        [
          { v: 'SW-UU-3852' }, { v: 'High' }, { v: 'Exceptional' }, { v: 'Need to Apply' }, undefined, { v: 'Sweden' },
          { v: 'Uppsala University' }, { v: 'QS 2027 #103' }, { v: 'Multimodal' }, { v: 'PhD in Multimodal Learning' },
          { v: serial('2027-01-04') }, { f: dl(3) }, { v: 'Dr. C' },
        ],
      ],
    },
  ];
});

const find = (rows: Phd[], id: string) => rows.find((r) => r.id === id)!;

describe('PhdSheetsStore', () => {
  it('reads the positions tab, skips the Dashboard, and reads links and dropdowns', async () => {
    const store = new PhdSheetsStore('sheet');
    const { rows, options, tabs } = await store.load();
    expect(tabs).toEqual(['Europe']);
    expect(rows).toHaveLength(2);
    expect(find(rows, 'DE-KIT-HEALTH')).toMatchObject({
      tab: 'Europe',
      status: 'Applied',
      appliedOn: '2026-12-19',
      position: 'PhD — Health AI',
      link: 'https://kit.example/jobs',
      ranking: 'QS 2027 #110',
      rankingLink: 'https://qs.example/kit',
      supervisor: 'Prof. B\nb@kit.example',
    });
    expect(find(rows, 'SW-UU-3852')).toMatchObject({ deadline: '2027-01-04', link: '', country: 'Sweden' });
    expect(options.status).toEqual(['Need to Apply', 'Preparing', 'Applied', 'Rejected']);
    expect(options.strict.country).toBe(true);
    expect(calls.every((c) => c.tracker === 'phd')).toBe(true); // never the job sheet
  });

  it('adds a row with the Days Left formula copied from another row', async () => {
    const store = new PhdSheetsStore('sheet');
    const { rows } = await store.load();
    const draft = { ...phdDraftOf(find(rows, 'SW-UU-3852')), id: '', institution: 'Lund University', position: 'PhD in ML', link: 'https://lund.example', deadline: '2027-02-01' };
    const id = await store.create(draft);
    expect(id).toBe('PHD-001');
    const row = sheets[1].rows[3];
    expect(row[0]?.v).toBe('PHD-001');
    expect(row[9]?.f).toBe('=HYPERLINK("https://lund.example","PhD in ML")');
    expect(row[10]?.v).toBe(serial('2027-02-01'));
    expect(row[11]?.f).toBe(dl(4));
  });

  it('grows the sheet when it is full, and adds a new country to a strict dropdown', async () => {
    sheets[1].rowCount = 3;
    const store = new PhdSheetsStore('sheet');
    const { rows } = await store.load();
    await store.create({ ...phdDraftOf(find(rows, 'SW-UU-3852')), id: 'NL-1', country: 'Netherlands' });
    expect(sheets[1].rowCount).toBe(4);
    expect(sheets[1].validation![5].values).toEqual(['Germany', 'Sweden', 'Netherlands']);
    expect(sheets[1].rows[3][5]?.v).toBe('Netherlands');
  });

  it('edits only the changed cells, keeping links inside their cells', async () => {
    const store = new PhdSheetsStore('sheet');
    const { rows } = await store.load();
    const kit = find(rows, 'DE-KIT-HEALTH');
    await store.update(kit, { ...phdDraftOf(kit), status: 'Interview', position: 'PhD — Health and AI', deadline: '2027-03-01' });
    const r = sheets[1].rows[1];
    expect(r[3]?.v).toBe('Interview');
    expect(r[9]?.f).toBe('=HYPERLINK("https://kit.example/jobs","PhD — Health and AI")');
    expect(r[10]?.v).toBe(serial('2027-03-01'));
    expect(r[11]?.f).toBe(dl(2)); // formula untouched
    await store.update(find((await store.load()).rows, 'DE-KIT-HEALTH'), { ...phdDraftOf(find((await store.load()).rows, 'DE-KIT-HEALTH')), link: '' });
    expect(r[9]?.v).toBe('PhD — Health and AI');
  });

  it('finds the row by ID after the sheet was re-sorted', async () => {
    const store = new PhdSheetsStore('sheet');
    const { rows } = await store.load();
    const rs = sheets[1].rows;
    [rs[1], rs[2]] = [rs[2], rs[1]];
    const uu = find(rows, 'SW-UU-3852');
    await store.update(uu, { ...phdDraftOf(uu), status: 'Preparing' });
    expect(rs[1][3]?.v).toBe('Preparing');
    expect(rs[2][3]?.v).toBe('Applied');
  });

  it('refuses to overwrite a cell someone changed in the sheet', async () => {
    const store = new PhdSheetsStore('sheet');
    const { rows } = await store.load();
    sheets[1].rows[2][3] = { v: 'Rejected' };
    const uu = find(rows, 'SW-UU-3852');
    await expect(store.update(uu, { ...phdDraftOf(uu), status: 'Applied' })).rejects.toBeInstanceOf(PhdConflictError);
    await store.update(uu, { ...phdDraftOf(uu), status: 'Applied' }, true);
    expect(sheets[1].rows[2][3]?.v).toBe('Applied');
  });

  it('deletes the right row', async () => {
    const store = new PhdSheetsStore('sheet');
    const { rows } = await store.load();
    await store.remove(find(rows, 'DE-KIT-HEALTH'));
    expect(sheets[1].rows).toHaveLength(2);
    expect(sheets[1].rows[1][0]?.v).toBe('SW-UU-3852');
  });

  it('makes a template tab whose Days Left formula points at the ID and Deadline columns', () => {
    expect(daysLeftFormula()).toContain('IF(A2="","",IF(K2="","Rolling / verify"');
    const reqs = phdTemplateRequests(9);
    expect(JSON.stringify(reqs)).toContain('"Application Status"');
  });
});
