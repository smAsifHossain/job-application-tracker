/**
 * Accounts: each person signs in with Google, and their tracker is a spreadsheet in their own Drive.
 * Which sheet belongs to them is remembered in a private settings file (Drive "appDataFolder"),
 * so signing in on a new device opens the same tracker.
 */
import { GOOGLE, type SheetRef } from './config';
import { currentToken, googleFetch, loadScript } from './google';
import { APPLIED_STATUSES, HEADERS, LISTS, TODO_STATUSES } from './schema';
import type { FieldKey, ListKind } from './types';

const SETTINGS_FILE = 'job-ledger.json';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const TEMPLATE_ROWS = 500;
export const NEW_SHEET_TITLE = 'Job Ledger – Job applications';

// ---------- settings file in the user's Drive ----------

async function findSettingsFile(): Promise<string | null> {
  const q = encodeURIComponent(`name='${SETTINGS_FILE}'`);
  const r = await googleFetch<{ files: { id: string }[] }>(
    `${DRIVE}?spaces=appDataFolder&q=${q}&fields=files(id)&pageSize=1`,
  );
  return r.files[0]?.id ?? null;
}

export async function loadUserSheet(): Promise<SheetRef | null> {
  const id = await findSettingsFile();
  if (!id) return null;
  const text = await googleFetch<string>(`${DRIVE}/${id}?alt=media`, { raw: true });
  try {
    const sheet = (JSON.parse(text) as { sheet?: SheetRef }).sheet;
    return sheet?.id ? sheet : null;
  } catch {
    return null;
  }
}

export async function saveUserSheet(sheet: SheetRef): Promise<void> {
  const content = JSON.stringify({ version: 1, sheet });
  const id = await findSettingsFile();
  if (id) {
    await googleFetch(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, {
      method: 'PATCH',
      body: content,
      headers: { 'Content-Type': 'application/json' },
    });
    return;
  }
  const boundary = 'jobledger' + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name: SETTINGS_FILE, parents: ['appDataFolder'] }) +
    `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  await googleFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    body,
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
}

// ---------- sheet template ----------

/** Column order for new tabs. Columns are matched by header, so existing sheets can differ. */
const COLUMNS: Record<ListKind, FieldKey[]> = {
  applied: ['id', 'employer', 'role', 'status', 'appliedOn', 'followUpDue', 'nextAction', 'link', 'contact', 'emailUsed', 'duties', 'notes'],
  industry: ['employer', 'role', 'status', 'appliedOn', 'followUpDue', 'nextAction', 'link', 'contact', 'emailUsed', 'duties', 'notes', 'id'],
  academia: ['employer', 'role', 'status', 'appliedOn', 'followUpDue', 'nextAction', 'link', 'contact', 'emailUsed', 'duties', 'notes', 'id'],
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
    width('employer', 200),
    width('role', 240),
    width('status', 150),
    width('duties', 340),
    width('notes', 340),
  ];
}

const newTab = (title: string) => ({
  properties: { title, gridProperties: { rowCount: TEMPLATE_ROWS, columnCount: 12, frozenRowCount: 1 } },
});

/** Creates a fresh tracker spreadsheet in the user's Drive. */
export async function createTrackerSheet(): Promise<SheetRef> {
  const created = await googleFetch<{ spreadsheetId: string; sheets: { properties: { sheetId: number; title: string } }[] }>(
    SHEETS,
    {
      method: 'POST',
      body: { properties: { title: NEW_SHEET_TITLE }, sheets: LISTS.map((l) => newTab(l.tab)) },
    },
  );
  const requests = LISTS.flatMap((l) => {
    const s = created.sheets.find((x) => x.properties.title === l.tab)!;
    return templateRequests(l.kind, s.properties.sheetId);
  });
  await googleFetch(`${SHEETS}/${created.spreadsheetId}:batchUpdate`, { method: 'POST', body: { requests } });
  return { id: created.spreadsheetId, title: NEW_SHEET_TITLE };
}

/** Adds any of the three tabs a chosen sheet is missing. Existing tabs are left untouched. */
export async function ensureTrackerTabs(spreadsheetId: string): Promise<{ title: string; added: string[] }> {
  const meta = await googleFetch<{ properties: { title: string }; sheets: { properties: { title: string } }[] }>(
    `${SHEETS}/${spreadsheetId}?fields=${encodeURIComponent('properties.title,sheets.properties.title')}`,
  );
  const have = new Set(meta.sheets.map((s) => s.properties.title));
  const missing = LISTS.filter((l) => !have.has(l.tab));
  if (missing.length) {
    const r = await googleFetch<{ replies: { addSheet: { properties: { sheetId: number; title: string } } }[] }>(
      `${SHEETS}/${spreadsheetId}:batchUpdate`,
      { method: 'POST', body: { requests: missing.map((l) => ({ addSheet: newTab(l.tab) })) } },
    );
    const requests = missing.flatMap((l, i) => templateRequests(l.kind, r.replies[i].addSheet.properties.sheetId));
    await googleFetch(`${SHEETS}/${spreadsheetId}:batchUpdate`, { method: 'POST', body: { requests } });
  }
  return { title: meta.properties.title, added: missing.map((l) => l.tab) };
}

// ---------- Google Picker: choose an existing sheet ----------

declare global {
  interface Window {
    gapi?: { load(name: string, opts: { callback: () => void; onerror?: () => void }): void };
  }
}

/** Opens Google's file picker. Picking a sheet gives this app access to that one file only. */
export async function pickSpreadsheet(): Promise<SheetRef | null> {
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise<void>((resolve, reject) =>
    window.gapi!.load('picker', { callback: resolve, onerror: () => reject(new Error('Could not load the Google file picker.')) }),
  );
  const picker = window.google!.picker;
  return new Promise((resolve) => {
    const view = new picker.DocsView(picker.ViewId.SPREADSHEETS).setMode(picker.DocsViewMode.LIST).setIncludeFolders(false);
    new picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(currentToken())
      .setDeveloperKey(GOOGLE.apiKey)
      .setAppId(GOOGLE.appId)
      .setTitle('Choose your job tracker sheet')
      .setCallback((data: Record<string, any>) => {
        const action = data[picker.Response.ACTION];
        if (action === picker.Action.PICKED) {
          const doc = data[picker.Response.DOCUMENTS][0];
          resolve({ id: doc[picker.Document.ID], title: doc[picker.Document.NAME] });
        } else if (action === picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build()
      .setVisible(true);
  });
}

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
