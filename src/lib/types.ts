export type ListKind = 'applied' | 'industry' | 'academia';

export interface Job {
  /** Unique within the app: `${list}:${id}` */
  key: string;
  list: ListKind;
  id: string;
  employer: string;
  role: string;
  /** The sheet's Favourite checkbox. */
  favourite: boolean;
  status: string;
  /** ISO date (yyyy-mm-dd) or '' */
  appliedOn: string;
  /** Computed by the sheet's formula. ISO date or '' */
  followUpDue: string;
  /** Computed by the sheet's formula. */
  nextAction: string;
  link: string;
  contact: string;
  emailUsed: string;
  duties: string;
  notes: string;
  /** The Job ID cell's hyperlink (usually a Drive folder), if any. */
  driveLink: string;
  /** 1-based row in the sheet when it was loaded (0 in demo mode). */
  row: number;
}

export const EDITABLE_FIELDS = [
  'id',
  'employer',
  'role',
  'status',
  'appliedOn',
  'link',
  'contact',
  'emailUsed',
  'duties',
  'notes',
] as const;

export type EditableField = (typeof EDITABLE_FIELDS)[number];
export type JobDraft = Pick<Job, EditableField>;
export type FieldKey = EditableField | 'followUpDue' | 'nextAction' | 'favourite';

export interface DataStore {
  readonly kind: 'sheets' | 'demo';
  load(): Promise<Job[]>;
  /** Returns the Job ID the new row was saved with. */
  create(list: ListKind, draft: JobDraft): Promise<string>;
  update(original: Job, draft: JobDraft, force?: boolean): Promise<void>;
  remove(job: Job): Promise<void>;
  /** Ticks or clears the Favourite checkbox (adds the column if the sheet has none). */
  setFavourite(job: Job, on: boolean): Promise<void>;
  /** Copies a "To apply" job into Applications and marks it Applied. Returns the new Job ID. */
  markApplied(job: Job, appliedOn: string): Promise<string>;
}

/** Someone changed the same fields in the sheet after the app loaded them. */
export class ConflictError extends Error {
  constructor(public fields: EditableField[]) {
    super('This application was changed in the sheet after you opened it.');
    this.name = 'ConflictError';
  }
}

export function draftOf(job: Job): JobDraft {
  const d = {} as JobDraft;
  for (const k of EDITABLE_FIELDS) d[k] = job[k];
  return d;
}
