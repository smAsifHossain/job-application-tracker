import { sheetsApi } from './api';
import { isoToSerial, parseLooseDate, serialToISO, todayISO } from './dates';
import {
  PHD_COLUMN_ORDER,
  PHD_FIELDS,
  PHD_HEADERS,
  PHD_STATUSES,
  FITS,
  PRIORITIES,
  PhdConflictError,
  daysLeftText,
  defaultOptions,
  matchHeader,
  nextPhdId,
  phdDraftOf,
  phdKey,
  type Phd,
  type PhdColumn,
  type PhdData,
  type PhdDraft,
  type PhdField,
  type PhdOptions,
  type PhdStore,
} from './phd';
import { cellText, dateOf, esc, linkOf, quoteTab, type CellData } from './sheetsStore';

type Cols = Partial<Record<PhdColumn, number>>;
interface TabMeta {
  title: string;
  sheetId: number;
  rowCount: number;
  colCount: number;
  cols: Cols;
}
type Row = (string | number | boolean | null)[];
type Request = Record<string, unknown>;
type CellValue = { stringValue: string } | { numberValue: number } | { formulaValue: string } | null;
interface Validation {
  condition?: { type?: string; values?: { userEnteredValue?: string }[] };
  strict?: boolean;
}

const clean = (s: string) => s.replace(/\r\n/g, '\n').trim();
const DROPDOWNS = ['status', 'priority', 'fit', 'country'] as const;
const DEFAULT_TAB = 'Positions';
const TEMPLATE_ROWS = 500;

/** A tab holds positions when it has these columns. */
const isPositionsTab = (cols: Cols) => cols.id != null && cols.status != null && (cols.institution != null || cols.position != null);

function readHeader(values: CellData[] | undefined): Cols {
  const cols: Cols = {};
  (values ?? []).forEach((c, i) => {
    const k = matchHeader(c.formattedValue ?? '');
    if (k && cols[k] == null) cols[k] = i;
  });
  return cols;
}

/**
 * Reads and writes the PhD tracker sheet: every tab that has ID, Application Status and
 * Institution (or Position) columns. Other tabs, such as a Dashboard, are never touched.
 * Rows are found by ID right before each write, like the job tracker.
 */
export class PhdSheetsStore implements PhdStore {
  readonly kind = 'sheets' as const;
  private tabs = new Map<string, TabMeta>();
  private options: PhdOptions | null = null;

  constructor(private spreadsheetId: string) {}

  private api<T>(path: string, init?: { method?: string; body?: unknown }) {
    return sheetsApi<T>(path, init, 'phd');
  }

  private tab(title: string): TabMeta {
    const t = this.tabs.get(title) ?? [...this.tabs.values()][0];
    if (!t) throw new Error('The sheet has not loaded yet.');
    return t;
  }

  async load(): Promise<PhdData> {
    const meta = await this.api<{ sheets: { properties: { title: string } }[] }>(
      `${this.spreadsheetId}?fields=${encodeURIComponent('sheets.properties.title')}`,
    );
    const titles = meta.sheets.map((s) => s.properties.title).filter((t) => !/dashboard/i.test(t));
    if (!titles.length) throw new Error('The PhD sheet has no tabs with positions.');
    const ranges = titles.map((t) => 'ranges=' + encodeURIComponent(`${quoteTab(t)}!A1:Z`)).join('&');
    const fields =
      'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),' +
      'data(rowData(values(formattedValue,hyperlink,effectiveValue,userEnteredValue/formulaValue))))';
    const res = await this.api<{
      sheets: {
        properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } };
        data?: { rowData?: { values?: CellData[] }[] }[];
      }[];
    }>(`${this.spreadsheetId}?includeGridData=true&${ranges}&fields=${encodeURIComponent(fields)}`);

    this.tabs.clear();
    const rows: Phd[] = [];
    for (const sheet of res.sheets) {
      const data = sheet.data?.[0]?.rowData ?? [];
      const cols = readHeader(data[0]?.values);
      if (!isPositionsTab(cols)) continue;
      const title = sheet.properties.title;
      this.tabs.set(title, {
        title,
        sheetId: sheet.properties.sheetId,
        rowCount: sheet.properties.gridProperties.rowCount,
        colCount: sheet.properties.gridProperties.columnCount,
        cols,
      });
      const seen = new Set<string>();
      data.slice(1).forEach((r, i) => {
        const cell = (k: PhdColumn) => (cols[k] == null ? undefined : r.values?.[cols[k]!]);
        const text = (k: PhdColumn) => clean(cell(k)?.formattedValue ?? '');
        const id = text('id');
        if (!id || seen.has(id)) return; // rows without an ID (or repeats) can't be edited safely
        seen.add(id);
        rows.push({
          key: phdKey(title, id),
          tab: title,
          id,
          priority: text('priority'),
          fit: text('fit'),
          status: text('status'),
          appliedOn: dateOf(cell('appliedOn')),
          country: text('country'),
          institution: text('institution'),
          ranking: text('ranking'),
          rankingLink: linkOf(cell('ranking'), false),
          category: text('category'),
          position: text('position'),
          link: linkOf(cell('position')),
          deadline: dateOf(cell('deadline')),
          daysLeft: text('daysLeft'),
          supervisor: text('supervisor'),
          row: i + 2,
        });
      });
    }
    if (!this.tabs.size) {
      throw new Error('No tab in this sheet has ID, Application Status and Institution columns.');
    }
    this.options ??= await this.readOptions();
    const opts = this.options;
    const countries = new Set([...opts.country, ...rows.map((r) => r.country).filter(Boolean)]);
    return { rows, options: { ...opts, country: [...countries] }, tabs: [...this.tabs.keys()] };
  }

  /** The dropdown lists on the first data row of the first tab. */
  private async readOptions(): Promise<PhdOptions> {
    const meta = [...this.tabs.values()][0];
    const fallback = defaultOptions();
    try {
      const r = await this.api<{ sheets: { data?: { rowData?: { values?: { dataValidation?: Validation }[] }[] }[] }[] }>(
        `${this.spreadsheetId}?includeGridData=true&ranges=${encodeURIComponent(`${quoteTab(meta.title)}!A2:Z2`)}` +
          `&fields=${encodeURIComponent('sheets.data.rowData.values.dataValidation')}`,
      );
      const cells = r.sheets[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
      const out: PhdOptions = { ...fallback, strict: {} };
      for (const k of DROPDOWNS) {
        const col = meta.cols[k];
        const v = col == null ? undefined : cells[col]?.dataValidation;
        if (v?.condition?.type !== 'ONE_OF_LIST') continue;
        const list = (v.condition.values ?? []).map((x) => (x.userEnteredValue ?? '').trim()).filter(Boolean);
        if (list.length) out[k] = list;
        out.strict[k] = !!v.strict;
      }
      return out;
    } catch {
      return fallback;
    }
  }

  async create(draft: PhdDraft): Promise<string> {
    const meta = this.tab(draft.tab);
    const rows = await this.readValues(meta, 'FORMULA');
    const c = meta.cols;
    const ids = rows.slice(1).map((r) => cellText(r?.[c.id!]).trim()).filter(Boolean);
    let id = clean(draft.id);
    if (!id || ids.includes(id)) id = nextPhdId(ids);

    const has = (r: Row | undefined, k: PhdColumn) => c[k] != null && cellText(r?.[c[k]!]).trim() !== '';
    let last = 0;
    rows.forEach((r, i) => {
      if (i > 0 && (has(r, 'id') || has(r, 'institution') || has(r, 'position'))) last = i;
    });
    const idx = last + 1;

    const reqs: Request[] = [];
    if (idx >= meta.rowCount) {
      reqs.push({ appendDimension: { sheetId: meta.sheetId, dimension: 'ROWS', length: idx - meta.rowCount + 1 } });
      meta.rowCount = idx + 1;
    }
    // Copy dropdowns, date formats and the Days Left formula from a row that has them.
    const dl = c.daysLeft;
    const isFormula = (r: Row | undefined, col: number) => String(r?.[col] ?? '').startsWith('=');
    const template = dl == null ? 1 : rows.findIndex((r, i) => i > 0 && i !== idx && isFormula(r, dl));
    if (template > 0 && template !== idx) {
      reqs.push(copyReq(meta, template, idx, 0, meta.colCount, 'PASTE_FORMAT'));
      if (dl != null && !isFormula(rows[idx], dl)) reqs.push(copyReq(meta, template, idx, dl, dl + 1, 'PASTE_FORMULA'));
    }
    const full: PhdDraft = { ...draft, id };
    reqs.push(...this.countryRule(meta, full.country));
    for (const k of columnsOf(full)) {
      if (c[k] == null) continue;
      const v = valueFor(k, full);
      if (v) reqs.push(cellReq(meta, idx, c[k]!, v));
    }
    await this.batch(reqs);
    return id;
  }

  async update(original: Phd, draft: PhdDraft, force = false): Promise<void> {
    const meta = this.tab(original.tab);
    const before = phdDraftOf(original);
    const changed = PHD_FIELDS.filter((k) => clean(draft[k]) !== clean(before[k]));
    if (!changed.length) return;
    const rows = await this.readValues(meta, 'UNFORMATTED_VALUE');
    const idx = findRow(rows, meta, original);
    if (idx < 0) throw new Error('This position is no longer in the sheet. It may have been deleted or its ID changed.');
    if (!force) {
      const conflicts = changed.filter((k) => {
        if (k === 'link' || k === 'rankingLink') return false;
        return clean(sheetValue(rows[idx], meta, k)) !== clean(original[k]);
      });
      if (conflicts.length) throw new PhdConflictError(conflicts);
    }
    // A link lives in the same cell as its text, so either change rewrites that cell.
    const cols = new Set<PhdColumn>();
    for (const k of changed) cols.add(k === 'link' ? 'position' : k === 'rankingLink' ? 'ranking' : k);
    const reqs: Request[] = [];
    if (cols.has('country')) reqs.push(...this.countryRule(meta, clean(draft.country)));
    for (const k of cols) {
      if (meta.cols[k] == null) continue;
      reqs.push(cellReq(meta, idx, meta.cols[k]!, valueFor(k, draft)));
    }
    await this.batch(reqs);
  }

  async remove(p: Phd): Promise<void> {
    const meta = this.tab(p.tab);
    const rows = await this.readValues(meta, 'UNFORMATTED_VALUE');
    const idx = findRow(rows, meta, p);
    if (idx < 0) throw new Error('This row is already gone from the sheet.');
    await this.batch([
      { deleteDimension: { range: { sheetId: meta.sheetId, dimension: 'ROWS', startIndex: idx, endIndex: idx + 1 } } },
    ]);
  }

  /** A strict Country dropdown rejects new countries, so add the new one to its list first. */
  private countryRule(meta: TabMeta, country: string): Request[] {
    const o = this.options;
    const col = meta.cols.country;
    if (!country || col == null || !o?.strict.country || o.country.includes(country)) return [];
    o.country = [...o.country, country];
    return [
      {
        setDataValidation: {
          range: { sheetId: meta.sheetId, startRowIndex: 1, endRowIndex: meta.rowCount, startColumnIndex: col, endColumnIndex: col + 1 },
          rule: {
            condition: { type: 'ONE_OF_LIST', values: o.country.map((userEnteredValue) => ({ userEnteredValue })) },
            showCustomUi: true,
            strict: true,
          },
        },
      },
    ];
  }

  private async readValues(meta: TabMeta, render: 'UNFORMATTED_VALUE' | 'FORMULA'): Promise<Row[]> {
    const range = encodeURIComponent(`${quoteTab(meta.title)}!A1:Z`);
    const r = await this.api<{ values?: Row[] }>(
      `${this.spreadsheetId}/values/${range}?valueRenderOption=${render}&dateTimeRenderOption=SERIAL_NUMBER`,
    );
    return r.values ?? [];
  }

  private batch(requests: Request[]) {
    if (!requests.length) return Promise.resolve();
    return this.api(`${this.spreadsheetId}:batchUpdate`, { method: 'POST', body: { requests } });
  }
}

/** Sheet columns a draft fills in. */
function columnsOf(d: PhdDraft): PhdColumn[] {
  return PHD_COLUMN_ORDER.filter((k) => k !== 'daysLeft' && clean(String(d[k as PhdField] ?? '')) !== '');
}

function findRow(rows: Row[], meta: TabMeta, p: Phd): number {
  const c = meta.cols.id;
  if (c == null) return -1;
  const hits: number[] = [];
  for (let i = 1; i < rows.length; i++) if (cellText(rows[i]?.[c]).trim() === p.id) hits.push(i);
  if (!hits.length) return -1;
  return hits.includes(p.row - 1) ? p.row - 1 : hits[0];
}

function sheetValue(row: Row | undefined, meta: TabMeta, k: PhdField): string {
  const col = meta.cols[k as PhdColumn];
  if (col == null) return '';
  const v = row?.[col];
  if (k === 'appliedOn' || k === 'deadline') return typeof v === 'number' ? serialToISO(v) : parseLooseDate(cellText(v));
  return cellText(v);
}

function valueFor(k: PhdColumn, d: PhdDraft): CellValue {
  const v = clean(String(d[k as PhdField] ?? ''));
  if (k === 'position' || k === 'ranking') {
    const link = clean(k === 'position' ? d.link : d.rankingLink);
    if (link && v) return { formulaValue: `=HYPERLINK("${esc(link)}","${esc(v)}")` };
  }
  if (!v) return null;
  if (k === 'appliedOn' || k === 'deadline') return { numberValue: isoToSerial(v) };
  return { stringValue: v };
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

function copyReq(meta: TabMeta, from: number, to: number, c0: number, c1: number, pasteType: 'PASTE_FORMAT' | 'PASTE_FORMULA'): Request {
  const r = (row: number) => ({ sheetId: meta.sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: c0, endColumnIndex: c1 });
  return { copyPaste: { source: r(from), destination: r(to), pasteType, pasteOrientation: 'NORMAL' } };
}

// ---------- a new PhD tab, for sheets that don't have one ----------

const letter = (i: number) => String.fromCharCode(65 + i);

/** The sheet's Days Left formula, written for row 2. */
export function daysLeftFormula(): string {
  const id = `${letter(PHD_COLUMN_ORDER.indexOf('id'))}2`;
  const k = `${letter(PHD_COLUMN_ORDER.indexOf('deadline'))}2`;
  const n = `INT(${k}-TODAY())`;
  return (
    `=IF(${id}="","",IF(${k}="","Rolling / verify",IFERROR(IF(${n}<0,"Expired · "&ABS(${n})&" days ago",` +
    `IF(${n}=0,"Due today · Critical",${n}&" days left · "&IF(${n}<=3,"Critical",IF(${n}<=14,"Urgent","Open")))),"Verify deadline")))`
  );
}

/** Adds a "Positions" tab when the sheet has no tab with positions yet. Existing tabs are left alone. */
export async function ensurePhdTab(spreadsheetId: string): Promise<{ added: boolean }> {
  const api = <T,>(path: string, init?: { method?: string; body?: unknown }) => sheetsApi<T>(path, init, 'phd');
  const meta = await api<{ sheets: { properties: { title: string } }[] }>(
    `${spreadsheetId}?fields=${encodeURIComponent('sheets.properties.title')}`,
  );
  const titles = meta.sheets.map((s) => s.properties.title);
  const ranges = titles.map((t) => 'ranges=' + encodeURIComponent(`${quoteTab(t)}!A1:Z1`)).join('&');
  const heads = await api<{ sheets: { data?: { rowData?: { values?: CellData[] }[] }[] }[] }>(
    `${spreadsheetId}?includeGridData=true&${ranges}&fields=${encodeURIComponent('sheets.data.rowData.values.formattedValue')}`,
  );
  if (heads.sheets.some((s) => isPositionsTab(readHeader(s.data?.[0]?.rowData?.[0]?.values)))) return { added: false };

  const title = titles.includes(DEFAULT_TAB) ? `PhD ${DEFAULT_TAB}` : DEFAULT_TAB;
  const r = await api<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>(`${spreadsheetId}:batchUpdate`, {
    method: 'POST',
    body: {
      requests: [
        {
          addSheet: {
            properties: {
              title,
              gridProperties: { rowCount: TEMPLATE_ROWS, columnCount: PHD_COLUMN_ORDER.length, frozenRowCount: 1, frozenColumnCount: 1 },
            },
          },
        },
      ],
    },
  });
  const sheetId = r.replies[0].addSheet.properties.sheetId;
  await api(`${spreadsheetId}:batchUpdate`, { method: 'POST', body: { requests: phdTemplateRequests(sheetId) } });
  return { added: true };
}

export function phdTemplateRequests(sheetId: number): Request[] {
  const idx = (k: PhdColumn) => PHD_COLUMN_ORDER.indexOf(k);
  const range = (c0: number, c1: number, r0 = 1, r1 = TEMPLATE_ROWS) => ({
    sheetId,
    startRowIndex: r0,
    endRowIndex: r1,
    startColumnIndex: c0,
    endColumnIndex: c1,
  });
  const dropdown = (k: PhdColumn, values: string[]) => ({
    setDataValidation: {
      range: range(idx(k), idx(k) + 1),
      rule: { condition: { type: 'ONE_OF_LIST', values: values.map((userEnteredValue) => ({ userEnteredValue })) }, showCustomUi: true, strict: true },
    },
  });
  const width = (k: PhdColumn, px: number) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension: 'COLUMNS', startIndex: idx(k), endIndex: idx(k) + 1 },
      properties: { pixelSize: px },
      fields: 'pixelSize',
    },
  });
  const dl = idx('daysLeft');
  return [
    {
      updateCells: {
        range: range(0, PHD_COLUMN_ORDER.length, 0, 1),
        rows: [
          {
            values: PHD_COLUMN_ORDER.map((k) => ({
              userEnteredValue: { stringValue: PHD_HEADERS[k].title },
              userEnteredFormat: { textFormat: { bold: true } },
            })),
          },
        ],
        fields: 'userEnteredValue,userEnteredFormat.textFormat.bold',
      },
    },
    { updateCells: { range: range(dl, dl + 1, 1, 2), rows: [{ values: [{ userEnteredValue: { formulaValue: daysLeftFormula() } }] }], fields: 'userEnteredValue' } },
    { copyPaste: { source: range(dl, dl + 1, 1, 2), destination: range(dl, dl + 1, 2, TEMPLATE_ROWS), pasteType: 'PASTE_FORMULA' } },
    ...(['appliedOn', 'deadline'] as const).map((k) => ({
      repeatCell: {
        range: range(idx(k), idx(k) + 1),
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    })),
    dropdown('status', PHD_STATUSES),
    dropdown('priority', PRIORITIES),
    dropdown('fit', FITS),
    width('id', 150),
    width('institution', 260),
    width('position', 320),
    width('category', 200),
    width('daysLeft', 170),
    width('supervisor', 240),
  ];
}

// ---------- sample data ----------

const DEMO_KEY = 'jl.demo.phd';
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));

/** Made-up PhD positions kept in this browser only. Every institution, person and link is invented. */
export class PhdDemoStore implements PhdStore {
  readonly kind = 'demo' as const;

  static reset() {
    localStorage.removeItem(DEMO_KEY);
  }

  private read(): Phd[] {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) return JSON.parse(raw) as Phd[];
    } catch {
      /* fall through */
    }
    const rows = seedPhd();
    this.write(rows);
    return rows;
  }

  private write(rows: Phd[]) {
    localStorage.setItem(DEMO_KEY, JSON.stringify(rows));
  }

  async load(): Promise<PhdData> {
    await wait(250);
    const today = todayISO();
    const rows = this.read().map((r) => ({ ...r, daysLeft: daysLeftText(r.deadline, today) }));
    return { rows, options: defaultOptions(rows), tabs: ['Europe'] };
  }

  async create(draft: PhdDraft): Promise<string> {
    await wait();
    const rows = this.read();
    let id = clean(draft.id);
    if (!id || rows.some((r) => r.id === id)) id = nextPhdId(rows.map((r) => r.id));
    rows.push({ ...fromDraft(draft), id, key: phdKey(draft.tab || 'Europe', id), tab: draft.tab || 'Europe', row: 0 });
    this.write(rows);
    return id;
  }

  async update(original: Phd, draft: PhdDraft): Promise<void> {
    await wait();
    const rows = this.read();
    const i = rows.findIndex((r) => r.key === original.key);
    if (i < 0) throw new Error('This position is no longer here.');
    const id = clean(draft.id) || original.id;
    rows[i] = { ...rows[i], ...fromDraft(draft), id, key: phdKey(original.tab, id), tab: original.tab };
    this.write(rows);
  }

  async remove(p: Phd): Promise<void> {
    await wait();
    this.write(this.read().filter((r) => r.key !== p.key));
  }
}

function fromDraft(d: PhdDraft): Omit<Phd, 'key' | 'row' | 'tab'> {
  const out = { daysLeft: '' } as Omit<Phd, 'key' | 'row' | 'tab'>;
  for (const k of PHD_FIELDS) out[k] = clean(d[k]);
  return out;
}

function seedPhd(): Phd[] {
  const t = todayISO();
  const inDays = (n: number) => shift(t, n);
  const rows: [string, string, string, string, string, string, string, string, string, string, number | null, string][] = [
    // id, priority, fit, status, applied (days ago or ''), country, institution, ranking, category, position, deadline (days from today), supervisor
    ['NL-NORTH-RAI', 'High', 'Very Strong', 'Need to Apply', '', 'Netherlands', 'Northbridge University', 'QS #142', 'Responsible AI', 'PhD position in Trustworthy Machine Learning', 6, 'Prof. A. Verhoeven\nai-phd@northbridge.example'],
    ['SE-LUND-MM', 'High', 'Exceptional', 'Preparing', '', 'Sweden', 'Lindholm Institute of Technology', 'QS #98', 'Multimodal Learning', 'Doctoral student in Multimodal Representation Learning', 11, 'Dr. K. Sandberg\nk.sandberg@lindholm.example'],
    ['DE-RHEIN-KG', 'High', 'Strong', 'Need to Apply', '', 'Germany', 'Rheinfeld University — Data Science Lab', 'QS #210', 'Knowledge Graphs', 'PhD — Reasoning over Knowledge Graphs with LLMs', 24, 'Prof. M. Albrecht\nEmail not listed'],
    ['FI-AALTO-ROB', 'Medium', 'Strong', 'Need to Apply', '', 'Finland', 'Harju University', 'QS #160', 'Robot Learning', 'Doctoral Researcher in Robot Learning', null, 'Robotics group\nrobotics@harju.example'],
    ['IE-DUB-HEALTH', 'High', 'Very Strong', 'Applied', '-9', 'Ireland', 'Liffey College Dublin', 'QS #120', 'Medical AI', 'PhD in Machine Learning for Clinical Imaging', -2, 'Dr. S. Keane\ns.keane@liffey.example'],
    ['NO-FJORD-EDGE', 'Medium', 'Moderate', 'Under Review', '-23', 'Norway', 'Fjordvik University', 'QS #305', 'Edge AI', 'PhD Fellow in Efficient Edge AI', -15, 'Prof. L. Haugen\nEmail not listed'],
    ['DE-ISAR-OR', 'High', 'Strong', 'Interview', '-40', 'Germany', 'Isartal Technical University', 'QS #37', 'Operations Research / AI', 'Doctoral Researcher in Optimisation and AI', -30, 'Prof. J. Brandt\nj.brandt@isartal.example'],
    ['NL-DELTA-MAS', 'Medium', 'Strong', 'Need to Apply', '', 'Netherlands', 'Delta University of Technology', 'QS #60', 'Multi-Agent Systems', 'PhD Multi-Agent Coordination for Smart Buildings', 19, 'Dr. E. de Wit\nEmail not listed'],
    ['SE-UPP-NLP', 'Low', 'Moderate', 'Not Pursuing', '', 'Sweden', 'Östra University', 'QS #105', 'NLP', 'PhD student in Low-Resource Language Models', 40, 'Prof. H. Lind\nnlp@ostra.example'],
    ['DE-NECKAR-SEC', 'Medium', 'Strong', 'Rejected', '-62', 'Germany', 'Neckar Institute for Secure Software', 'Not ranked — research institute', 'AI Security', 'Research Associate — Secure ML Systems with Doctoral Opportunity', -50, 'Hiring team\nEmail not listed'],
    ['FI-OULU-WEAR', 'Low', 'Weak', 'Need to Apply', '', 'Finland', 'Pohjola University', 'QS #330', 'Wearable ML', 'PhD — Machine Learning for Wearable Sensors', -4, 'Dr. T. Niemi\nEmail not listed'],
    ['NL-ERAS-ISAI', 'High', 'Exceptional', 'Need to Apply', '', 'Netherlands', 'Maasstad School of Management', 'QS #180', 'Information Systems / AI', 'PhD in Information Systems and Artificial Intelligence', 2, 'Prof. R. Jansen\nphd@maasstad.example'],
  ];
  return rows.map(([id, priority, fit, status, ago, country, institution, ranking, category, position, deadline, supervisor], i) => ({
    key: phdKey('Europe', id),
    tab: 'Europe',
    id,
    priority,
    fit,
    status,
    appliedOn: ago ? shift(t, +ago) : '',
    country,
    institution,
    ranking,
    rankingLink: '',
    category,
    position,
    link: `https://jobs.example.com/phd/${id.toLowerCase()}`,
    deadline: deadline == null ? '' : inDays(deadline),
    daysLeft: '',
    supervisor,
    row: i + 2,
  }));
}

function shift(iso: string, days: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}
