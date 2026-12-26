import { isoToSerial, parseLooseDate, serialToISO } from './dates';
import { jobKey, nextAppliedId, nextListId } from './derive';
import { sheetsApi } from './api';
import { COMPUTED_FIELDS, HEADERS, LISTS, listDef } from './schema';
import {
  ConflictError,
  EDITABLE_FIELDS,
  FORMULA_FIELDS,
  draftOf,
  type DataStore,
  type FieldKey,
  type Job,
  type JobDraft,
  type ListKind,
} from './types';

export interface CellData {
  formattedValue?: string;
  hyperlink?: string;
  effectiveValue?: { numberValue?: number; stringValue?: string; boolValue?: boolean };
  userEnteredValue?: { formulaValue?: string };
}
interface GridResponse {
  sheets: {
    properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } };
    data?: { rowData?: { values?: CellData[] }[] }[];
  }[];
}
type Cols = Partial<Record<FieldKey, number>>;
interface TabMeta {
  list: ListKind;
  title: string;
  sheetId: number;
  rowCount: number;
  colCount: number;
  cols: Cols;
}
type Row = (string | number | boolean | null)[];
type Request = Record<string, unknown>;
type CellValue = { stringValue: string } | { numberValue: number } | { formulaValue: string } | { boolValue: boolean } | null;

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
const clean = (s: string) => s.replace(/\r\n/g, '\n').trim();
export const quoteTab = (t: string) => `'${t.replace(/'/g, "''")}'`;
export const esc = (s: string) => s.replace(/"/g, '""');
const unesc = (s: string) => s.replace(/""/g, '"');
const HYPERLINK_URL = /^=\s*HYPERLINK\(\s*"((?:[^"]|"")*)"/i;
const HYPERLINK_LABEL = /,\s*"((?:[^"]|"")*)"\s*\)\s*$/;

/** Text of a cell from the values API; for =HYPERLINK(url,"label") formulas, the label. */
export function cellText(v: unknown): string {
  if (v == null) return '';
  const s = String(v);
  if (s.startsWith('=')) {
    const m = s.match(HYPERLINK_LABEL);
    return m ? unesc(m[1]) : s;
  }
  return s;
}

export function dateOf(c?: CellData): string {
  const n = c?.effectiveValue?.numberValue;
  if (typeof n === 'number') return serialToISO(n);
  return parseLooseDate(c?.formattedValue ?? '');
}

/** A ticked checkbox, or TRUE / yes / ✓ typed into the cell. */
function boolOf(c?: CellData): boolean {
  if (typeof c?.effectiveValue?.boolValue === 'boolean') return c.effectiveValue.boolValue;
  return /^(true|yes|y|x|✓|✔|★|1)$/i.test((c?.formattedValue ?? '').trim());
}

/** A value someone typed where the column's formula would normally be. */
function typedOver(c?: CellData): boolean {
  return !!(c?.formattedValue ?? '').trim() && !c?.userEnteredValue?.formulaValue;
}

export function linkOf(c: CellData | undefined, allowPlainUrl = true): string {
  if (!c) return '';
  if (c.hyperlink) return c.hyperlink;
  const f = c.userEnteredValue?.formulaValue?.match(HYPERLINK_URL);
  if (f) return unesc(f[1]);
  const v = (c.formattedValue ?? '').trim();
  return allowPlainUrl && /^https?:\/\/\S+$/i.test(v) ? v : '';
}

/**
 * Reads and writes the three tabs of the Google Sheet.
 * Rows are found by Job ID (not row number) right before every write, so sorting or
 * inserting rows in the sheet doesn't make the app write to the wrong row.
 */
export class SheetsStore implements DataStore {
  readonly kind = 'sheets' as const;
  private tabs = new Map<ListKind, TabMeta>();

  constructor(private spreadsheetId: string) {}

  private tab(list: ListKind): TabMeta {
    const t = this.tabs.get(list);
    if (!t) throw new Error('The sheet has not loaded yet.');
    return t;
  }

  async load(): Promise<Job[]> {
    const ranges = LISTS.map((l) => 'ranges=' + encodeURIComponent(`${quoteTab(l.tab)}!A1:Z`)).join('&');
    const fields =
      'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),' +
      'data(rowData(values(formattedValue,hyperlink,effectiveValue,userEnteredValue/formulaValue))))';
    let res: GridResponse;
    try {
      res = await sheetsApi<GridResponse>(
        `${this.spreadsheetId}?includeGridData=true&${ranges}&fields=${encodeURIComponent(fields)}`,
      );
    } catch (e) {
      if (e instanceof Error && /unable to parse range/i.test(e.message)) {
        throw new Error(`The sheet needs tabs named ${LISTS.map((l) => `"${l.tab}"`).join(', ')}.`);
      }
      throw e;
    }

    const jobs: Job[] = [];
    const fixes: Request[] = [];
    this.tabs.clear();

    for (const def of LISTS) {
      const sheet = res.sheets.find((s) => s.properties.title === def.tab);
      if (!sheet) throw new Error(`The sheet has no "${def.tab}" tab.`);
      const rows = sheet.data?.[0]?.rowData ?? [];
      const header = (rows[0]?.values ?? []).map((c) => norm(c.formattedValue));
      const cols: Cols = {};
      for (const k of Object.keys(HEADERS) as FieldKey[]) {
        const i = header.indexOf(norm(HEADERS[k]));
        if (i >= 0) cols[k] = i;
      }
      for (const k of ['employer', 'role', 'status'] as const) {
        if (cols[k] == null) throw new Error(`The "${def.tab}" tab has no "${HEADERS[k]}" column.`);
      }
      const meta: TabMeta = {
        list: def.kind,
        title: def.tab,
        sheetId: sheet.properties.sheetId,
        rowCount: sheet.properties.gridProperties.rowCount,
        colCount: sheet.properties.gridProperties.columnCount,
        cols,
      };
      this.tabs.set(def.kind, meta);

      const listJobs: Job[] = [];
      for (let r = 1; r < rows.length; r++) {
        const cells = rows[r].values ?? [];
        const cell = (k: FieldKey) => (cols[k] == null ? undefined : cells[cols[k]!]);
        const text = (k: FieldKey) => clean(cell(k)?.formattedValue ?? '');
        const employer = text('employer');
        const role = text('role');
        const id = text('id');
        if (!employer && !role && !id) continue;
        listJobs.push({
          key: '',
          list: def.kind,
          id,
          employer,
          role,
          favourite: boolOf(cell('favourite')),
          status: text('status'),
          appliedOn: dateOf(cell('appliedOn')),
          followUpDue: dateOf(cell('followUpDue')),
          nextAction: text('nextAction'),
          followUpManual: typedOver(cell('followUpDue')),
          nextActionManual: typedOver(cell('nextAction')),
          link: linkOf(cell('link')),
          contact: text('contact'),
          emailUsed: text('emailUsed'),
          duties: text('duties'),
          notes: text('notes'),
          driveLink: linkOf(cell('id'), false),
          row: r + 1,
        });
      }
      const missing = listJobs.filter((j) => !j.id);
      if (missing.length) fixes.push(...this.assignIds(meta, header.length, listJobs, missing));
      jobs.push(...listJobs);
    }

    // Give every row a Job ID (adds the column to the Explore tabs the first time).
    if (fixes.length) await this.batch(fixes);

    const seen = new Set<string>();
    for (const j of jobs) {
      let k = jobKey(j.list, j.id);
      if (seen.has(k)) k += `#${j.row}`;
      seen.add(k);
      j.key = k;
    }
    return jobs;
  }

  private assignIds(meta: TabMeta, headerLength: number, all: Job[], missing: Job[]): Request[] {
    const reqs: Request[] = [];
    if (meta.cols.id == null) {
      const idx = headerLength;
      if (idx >= meta.colCount) {
        reqs.push({ appendDimension: { sheetId: meta.sheetId, dimension: 'COLUMNS', length: idx - meta.colCount + 1 } });
        meta.colCount = idx + 1;
      }
      if (idx > 0) reqs.push(copyReq(meta, 0, 0, idx - 1, idx, idx, 'PASTE_FORMAT'));
      reqs.push(cellReq(meta, 0, idx, { stringValue: HEADERS.id }));
      meta.cols.id = idx;
    }
    const def = listDef(meta.list);
    const ids = all.map((j) => j.id).filter(Boolean);
    for (const job of missing) {
      job.id = def.idPrefix ? nextListId(ids, def.idPrefix) : nextAppliedId(ids, job.appliedOn);
      ids.push(job.id);
      reqs.push(cellReq(meta, job.row - 1, meta.cols.id, { stringValue: job.id }));
    }
    return reqs;
  }

  async create(list: ListKind, draft: JobDraft): Promise<string> {
    const meta = this.tab(list);
    const rows = await this.readValues(meta, 'FORMULA');
    const { requests, id } = this.buildCreate(meta, rows, draft);
    await this.batch(requests);
    return id;
  }

  async update(original: Job, draft: JobDraft, force = false): Promise<void> {
    const meta = this.tab(original.list);
    const before = draftOf(original);
    const changed = EDITABLE_FIELDS.filter((k) => meta.cols[k] != null && clean(draft[k]) !== clean(before[k]));
    const linkChanged = meta.cols.id != null && clean(draft.driveLink) !== clean(original.driveLink);
    const favChanged = draft.favourite !== original.favourite;
    if (!changed.length && !linkChanged && !favChanged) return;

    const rows = await this.readValues(meta, 'UNFORMATTED_VALUE');
    const idx = findRow(rows, meta, original);
    if (idx < 0) {
      throw new Error('This row is no longer in the sheet. It may have been deleted, or its Job ID changed. Refresh and try again.');
    }
    if (!force) {
      // Formula columns change on their own (they depend on today's date), so they never count as a conflict.
      const conflicts = changed.filter(
        (k) =>
          k !== 'link' &&
          !(FORMULA_FIELDS as readonly string[]).includes(k) &&
          clean(sheetValue(rows[idx], meta, k)) !== clean(original[k]),
      );
      if (conflicts.length) throw new ConflictError(conflicts);
    }
    if (changed.includes('id')) {
      const newId = clean(draft.id);
      const taken = rows.some((r, i) => i > 0 && i !== idx && cellText(r?.[meta.cols.id!]).trim() === newId);
      if (taken) throw new Error(`Job ID ${newId} is already used by another row.`);
    }
    const reqs: Request[] = [];
    const restore: number[] = [];
    for (const k of changed) {
      if (k === 'id') continue;
      const v = clean(draft[k]);
      if ((FORMULA_FIELDS as readonly string[]).includes(k) && !v) restore.push(meta.cols[k]!);
      else reqs.push(cellReq(meta, idx, meta.cols[k]!, valueFor(k, v)));
    }
    if (changed.includes('id') || linkChanged) {
      reqs.push(cellReq(meta, idx, meta.cols.id!, idValue(clean(draft.id), clean(draft.driveLink))));
    }
    if (restore.length) reqs.push(...(await this.restoreFormulas(meta, idx, restore)));
    if (favChanged) {
      if (meta.cols.favourite == null) reqs.push(...this.addFavouriteColumn(meta, rows));
      reqs.push(checkboxReq(meta, idx, idx + 1, meta.cols.favourite!));
      reqs.push(cellReq(meta, idx, meta.cols.favourite!, { boolValue: draft.favourite }));
    }
    await this.batch(reqs);
  }

  /** Puts the column's formula back in this row, copied from another row that still has it. */
  private async restoreFormulas(meta: TabMeta, idx: number, cols: number[]): Promise<Request[]> {
    const rows = await this.readValues(meta, 'FORMULA');
    return cols.map((col) => {
      const from = rows.findIndex((r, i) => i > 0 && i !== idx && String(r?.[col] ?? '').startsWith('='));
      return from > 0 ? copyReq(meta, from, idx, col, col + 1, col, 'PASTE_FORMULA') : cellReq(meta, idx, col, null);
    });
  }

  async remove(job: Job): Promise<void> {
    const meta = this.tab(job.list);
    const rows = await this.readValues(meta, 'UNFORMATTED_VALUE');
    const idx = findRow(rows, meta, job);
    if (idx < 0) throw new Error('This row is already gone from the sheet.');
    await this.batch([
      { deleteDimension: { range: { sheetId: meta.sheetId, dimension: 'ROWS', startIndex: idx, endIndex: idx + 1 } } },
    ]);
  }

  async setFavourite(job: Job, on: boolean): Promise<void> {
    const meta = this.tab(job.list);
    const rows = await this.readValues(meta, 'UNFORMATTED_VALUE');
    const idx = findRow(rows, meta, job);
    if (idx < 0) throw new Error('This row is no longer in the sheet. Refresh and try again.');
    const reqs: Request[] = meta.cols.favourite == null ? this.addFavouriteColumn(meta, rows) : [];
    const col = meta.cols.favourite!;
    // Make sure this cell is a checkbox (rows added outside the template may not be), then tick or clear it.
    reqs.push(checkboxReq(meta, idx, idx + 1, col));
    reqs.push(cellReq(meta, idx, col, { boolValue: on }));
    await this.batch(reqs);
  }

  /** Sheets made before the Favourite column existed get one at the end, as checkboxes. */
  private addFavouriteColumn(meta: TabMeta, rows: Row[]): Request[] {
    const idx = Math.max(rows[0]?.length ?? 0, ...Object.values(meta.cols).map((c) => (c ?? -1) + 1));
    const reqs: Request[] = [];
    if (idx >= meta.colCount) {
      reqs.push({ appendDimension: { sheetId: meta.sheetId, dimension: 'COLUMNS', length: idx - meta.colCount + 1 } });
      meta.colCount = idx + 1;
    }
    if (idx > 0) reqs.push(copyReq(meta, 0, 0, idx - 1, idx, idx, 'PASTE_FORMAT'));
    reqs.push(cellReq(meta, 0, idx, { stringValue: HEADERS.favourite }));
    reqs.push(checkboxReq(meta, 1, meta.rowCount, idx));
    meta.cols.favourite = idx;
    return reqs;
  }

  async markApplied(job: Job, appliedOn: string, emailUsed?: string): Promise<string> {
    const app = this.tab('applied');
    const src = this.tab(job.list);
    const [appRows, srcRows] = await Promise.all([
      this.readValues(app, 'FORMULA'),
      this.readValues(src, 'UNFORMATTED_VALUE'),
    ]);
    const idx = findRow(srcRows, src, job);
    if (idx < 0) throw new Error('This job is no longer in the sheet. Refresh and try again.');

    const email = emailUsed === undefined ? job.emailUsed : clean(emailUsed);
    // The new row's follow-up date and next action come from the Applications formulas.
    const draft: JobDraft = { ...draftOf(job), id: '', status: 'Applied', appliedOn, emailUsed: email, followUpDue: '', nextAction: '' };
    const { requests, id } = this.buildCreate(app, appRows, draft);
    requests.push(cellReq(src, idx, src.cols.status!, { stringValue: 'Applied' }));
    if (src.cols.emailUsed != null && email !== job.emailUsed) {
      requests.push(cellReq(src, idx, src.cols.emailUsed, email ? { stringValue: email } : null));
    }
    if (src.cols.appliedOn != null) {
      requests.push(cellReq(src, idx, src.cols.appliedOn, { numberValue: isoToSerial(appliedOn) }));
    }
    await this.batch(requests); // one request: both tabs change together or not at all
    return id;
  }

  /** New row goes right after the last row with data, reusing the sheet's own formulas. */
  private buildCreate(meta: TabMeta, rows: Row[], draft: JobDraft): { requests: Request[]; id: string } {
    const def = listDef(meta.list);
    const c = meta.cols;
    const has = (r: Row | undefined, k: FieldKey) => c[k] != null && cellText(r?.[c[k]!]).trim() !== '';
    const ids = c.id == null ? [] : rows.slice(1).map((r) => cellText(r?.[c.id!]).trim()).filter(Boolean);

    let id = clean(draft.id);
    if (!id || ids.includes(id)) {
      id = def.idPrefix ? nextListId(ids, def.idPrefix) : nextAppliedId(ids, draft.appliedOn);
    }

    let last = 0;
    rows.forEach((r, i) => {
      if (i > 0 && (has(r, 'id') || has(r, 'employer') || has(r, 'role'))) last = i;
    });
    const idx = last + 1;

    const isFormula = (r: Row | undefined, col: number) => String(r?.[col] ?? '').startsWith('=');
    const computedCols = COMPUTED_FIELDS.map((k) => c[k]).filter((x): x is number => x != null);
    const template = rows.findIndex((r, i) => i > 0 && computedCols.some((col) => isFormula(r, col)));

    const reqs: Request[] = [];
    if (idx >= meta.rowCount) {
      reqs.push({ appendDimension: { sheetId: meta.sheetId, dimension: 'ROWS', length: idx - meta.rowCount + 1 } });
      meta.rowCount = idx + 1;
    }
    const needsFormulas = computedCols.filter((col) => !isFormula(rows[idx], col));
    if (template > 0 && needsFormulas.length) {
      // Row has no formulas yet: copy formats, dropdowns and formulas from a row that does.
      reqs.push(copyReq(meta, template, idx, 0, meta.colCount, 0, 'PASTE_FORMAT'));
      for (const col of needsFormulas) reqs.push(copyReq(meta, template, idx, col, col + 1, col, 'PASTE_FORMULA'));
    }
    const full: JobDraft = { ...draft, id };
    for (const k of EDITABLE_FIELDS) {
      const col = c[k];
      const v = clean(full[k]);
      if (col == null || !v) continue;
      reqs.push(cellReq(meta, idx, col, k === 'id' ? idValue(v, clean(full.driveLink ?? '')) : valueFor(k, v)));
    }
    if (full.favourite && c.favourite != null) {
      reqs.push(checkboxReq(meta, idx, idx + 1, c.favourite));
      reqs.push(cellReq(meta, idx, c.favourite, { boolValue: true }));
    }
    return { requests: reqs, id };
  }

  private async readValues(meta: TabMeta, render: 'UNFORMATTED_VALUE' | 'FORMULA'): Promise<Row[]> {
    const range = encodeURIComponent(`${quoteTab(meta.title)}!A1:Z`);
    const r = await sheetsApi<{ values?: Row[] }>(
      `${this.spreadsheetId}/values/${range}?valueRenderOption=${render}&dateTimeRenderOption=SERIAL_NUMBER`,
    );
    return r.values ?? [];
  }

  private batch(requests: Request[]) {
    if (!requests.length) return Promise.resolve();
    return sheetsApi(`${this.spreadsheetId}:batchUpdate`, { method: 'POST', body: { requests } });
  }
}

function findRow(rows: Row[], meta: TabMeta, job: Job): number {
  const c = meta.cols.id;
  if (c == null || !job.id) return -1;
  const hits: number[] = [];
  for (let i = 1; i < rows.length; i++) if (cellText(rows[i]?.[c]).trim() === job.id) hits.push(i);
  if (!hits.length) return -1;
  return hits.includes(job.row - 1) ? job.row - 1 : hits[0];
}

function sheetValue(row: Row | undefined, meta: TabMeta, k: FieldKey): string {
  const col = meta.cols[k];
  if (col == null) return '';
  const v = row?.[col];
  if (k === 'appliedOn' || k === 'followUpDue') {
    if (typeof v === 'number') return serialToISO(v);
    return parseLooseDate(cellText(v));
  }
  return cellText(v);
}

function valueFor(k: FieldKey, value: string): CellValue {
  if (!value) return null;
  switch (k) {
    case 'appliedOn':
    case 'followUpDue':
      return { numberValue: isoToSerial(value) };
    case 'link':
      return { formulaValue: `=HYPERLINK("${esc(value)}","Open posting")` };
    default:
      return { stringValue: value };
  }
}

/** The Job ID cell: a link to the Drive folder when there is one. */
function idValue(id: string, driveLink: string): CellValue {
  if (!id) return null;
  return driveLink ? { formulaValue: `=HYPERLINK("${esc(driveLink)}","${esc(id)}")` } : { stringValue: id };
}

function cellReq(meta: TabMeta, row: number, col: number, value: CellValue): Request {
  return {
    updateCells: {
      range: { sheetId: meta.sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: col, endColumnIndex: col + 1 },
      rows: [{ values: [value ? { userEnteredValue: value } : {}] }],
      fields: 'userEnteredValue',
    },
  };
}

function checkboxReq(meta: TabMeta, r0: number, r1: number, col: number): Request {
  return {
    setDataValidation: {
      range: { sheetId: meta.sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: col, endColumnIndex: col + 1 },
      rule: { condition: { type: 'BOOLEAN' }, strict: true },
    },
  };
}

function copyReq(
  meta: TabMeta,
  fromRow: number,
  toRow: number,
  c0: number,
  c1: number,
  toCol: number,
  pasteType: 'PASTE_FORMAT' | 'PASTE_FORMULA',
): Request {
  const width = c1 - c0;
  return {
    copyPaste: {
      source: { sheetId: meta.sheetId, startRowIndex: fromRow, endRowIndex: fromRow + 1, startColumnIndex: c0, endColumnIndex: c1 },
      destination: {
        sheetId: meta.sheetId,
        startRowIndex: toRow,
        endRowIndex: toRow + 1,
        startColumnIndex: toCol,
        endColumnIndex: toCol + width,
      },
      pasteType,
      pasteOrientation: 'NORMAL',
    },
  };
}
