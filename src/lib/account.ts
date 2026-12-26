/**
 * Your tracker sheet: connecting it to your account, and giving it the tabs Job Ledger needs.
 * The server function remembers which sheet is yours, so every device opens the same one.
 */
import { callServer, sheetsApi, type TrackerKind } from './api';
import type { SheetRef } from './config';
import { APPLIED_STATUSES, HEADERS, LISTS, TODO_STATUSES } from './schema';
import type { FieldKey, ListKind } from './types';

const TEMPLATE_ROWS = 500;

// ---------- which sheet is yours ----------

export async function loadUserSheet(tracker: TrackerKind = 'jobs'): Promise<SheetRef | null> {
  return (await callServer<{ sheet: SheetRef | null }>({ action: 'get', tracker })).sheet;
}

/** Links a sheet to your account. It must already be shared with the robot as an Editor. */
export async function connectSheet(sheetId: string, tracker: TrackerKind = 'jobs'): Promise<SheetRef> {
  return (await callServer<{ sheet: SheetRef }>({ action: 'connect', sheetId, tracker })).sheet;
}

// ---------- sheet template ----------

/** Column order for new tabs. Columns are matched by header, so existing sheets can differ. */
const COLUMNS: Record<ListKind, FieldKey[]> = {
  applied: ['id', 'employer', 'role', 'favourite', 'status', 'appliedOn', 'followUpDue', 'nextAction', 'link', 'contact', 'emailUsed', 'duties', 'notes'],
  industry: ['employer', 'role', 'favourite', 'status', 'appliedOn', 'followUpDue', 'nextAction', 'link', 'contact', 'emailUsed', 'duties', 'notes', 'id'],
  academia: ['employer', 'role', 'favourite', 'status', 'appliedOn', 'followUpDue', 'nextAction', 'link', 'contact', 'emailUsed', 'duties', 'notes', 'id'],
};

const letter = (i: number) => String.fromCharCode(65 + i);

/** The same formulas the original tracker uses, written for row 2. */
export function templateFormulas(list: ListKind): { due: string; next: string } {
  const c = (k: FieldKey) => `$${letter(COLUMNS[list].indexOf(k))}2`;
  const [role, status, applied, due] = [c('role'), c('status'), c('appliedOn'), c('followUpDue')];
  return {
    due: `=IF(AND(${role}<>"",${status}="Applied",COUNT(${applied})=1),WORKDAY(${applied},7),"")`,
    next:
      `=IF(${role}="","",IF(${status}="Follow-up reply received","Reply to follow-up",` +
      `IF(REGEXMATCH(${status},"^(Accepted|Declined|Rejected|Withdrawn|Closed)$"),"Closed",` +
      `IF(COUNT(${due})=1,IF(${due}<=TODAY(),"Follow up now","Follow-up scheduled"),` +
      `IF(${status}="Follow-up sent","Await response",IF(AND(${status}="Applied",COUNT(${applied})=0),"Add applied date",""))))))`,
  };
}

type Request = Record<string, unknown>;

/** Headers, formulas, date formats, status dropdown and column widths for one tab. */
export function templateRequests(list: ListKind, sheetId: number): Request[] {
  const cols = COLUMNS[list];
  const idx = (k: FieldKey) => cols.indexOf(k);
  const range = (c0: number, c1: number, r0 = 1, r1 = TEMPLATE_ROWS) => ({
    sheetId,
    startRowIndex: r0,
    endRowIndex: r1,
    startColumnIndex: c0,
    endColumnIndex: c1,
  });
  const f = templateFormulas(list);
  const dueCol = idx('followUpDue');
  const nextCol = idx('nextAction');
  const statuses = list === 'applied' ? APPLIED_STATUSES : TODO_STATUSES;
  const width = (k: FieldKey, px: number) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension: 'COLUMNS', startIndex: idx(k), endIndex: idx(k) + 1 },
      properties: { pixelSize: px },
      fields: 'pixelSize',
    },
  });

  return [
    {
      updateCells: {
        range: range(0, cols.length, 0, 1),
        rows: [
          {
            values: cols.map((k) => ({
              userEnteredValue: { stringValue: HEADERS[k] },
              userEnteredFormat: { textFormat: { bold: true } },
            })),
          },
        ],
        fields: 'userEnteredValue,userEnteredFormat.textFormat.bold',
      },
    },
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: 'gridProperties.frozenRowCount',
      },
    },
    {
      updateCells: {
        range: range(Math.min(dueCol, nextCol), Math.max(dueCol, nextCol) + 1, 1, 2),
        rows: [
          {
            values: (dueCol < nextCol ? [f.due, f.next] : [f.next, f.due]).map((formulaValue) => ({
              userEnteredValue: { formulaValue },
            })),
          },
        ],
        fields: 'userEnteredValue',
      },
    },
    {
      copyPaste: {
        source: range(Math.min(dueCol, nextCol), Math.max(dueCol, nextCol) + 1, 1, 2),
        destination: range(Math.min(dueCol, nextCol), Math.max(dueCol, nextCol) + 1, 2, TEMPLATE_ROWS),
        pasteType: 'PASTE_FORMULA',
      },
    },
    ...(['appliedOn', 'followUpDue'] as const).map((k) => ({
      repeatCell: {
        range: range(idx(k), idx(k) + 1),
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'M/d/yyyy' } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    })),
    {
      setDataValidation: {
        range: range(idx('status'), idx('status') + 1),
        rule: {
          condition: { type: 'ONE_OF_LIST', values: statuses.map((userEnteredValue) => ({ userEnteredValue })) },
          showCustomUi: true,
          strict: list !== 'applied',
        },
      },
    },
    {
      setDataValidation: {
        range: range(idx('favourite'), idx('favourite') + 1),
        rule: { condition: { type: 'BOOLEAN' }, strict: true },
      },
    },
    width('favourite', 80),
    width('employer', 200),
    width('role', 240),
    width('status', 150),
    width('duties', 340),
    width('notes', 340),
  ];
}

const newTab = (title: string) => ({
  properties: { title, gridProperties: { rowCount: TEMPLATE_ROWS, columnCount: 13, frozenRowCount: 1 } },
});

/** Adds any of the three tabs the sheet is missing. Existing tabs are left untouched. */
export async function ensureTrackerTabs(spreadsheetId: string): Promise<{ title: string; added: string[] }> {
  const meta = await sheetsApi<{ properties: { title: string }; sheets: { properties: { title: string } }[] }>(
    `${spreadsheetId}?fields=${encodeURIComponent('properties.title,sheets.properties.title')}`,
  );
  const have = new Set(meta.sheets.map((s) => s.properties.title));
  const missing = LISTS.filter((l) => !have.has(l.tab));
  if (missing.length) {
    const r = await sheetsApi<{ replies: { addSheet: { properties: { sheetId: number; title: string } } }[] }>(
      `${spreadsheetId}:batchUpdate`,
      { method: 'POST', body: { requests: missing.map((l) => ({ addSheet: newTab(l.tab) })) } },
    );
    const requests = missing.flatMap((l, i) => templateRequests(l.kind, r.replies[i].addSheet.properties.sheetId));
    await sheetsApi(`${spreadsheetId}:batchUpdate`, { method: 'POST', body: { requests } });
  }
  return { title: meta.properties.title, added: missing.map((l) => l.tab) };
}

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
