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
  /** Usually the sheet's formula works it out. ISO date or '' */
  followUpDue: string;
  /** Usually the sheet's formula works it out. */
  nextAction: string;
  /** True when Follow-up due holds a typed value instead of the formula. */
  followUpManual: boolean;
  /** True when Next action holds typed text instead of the formula. */
  nextActionManual: boolean;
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
  'followUpDue',
  'nextAction',
  'link',
  'contact',
  'emailUsed',
  'duties',
  'notes',
] as const;

export type EditableField = (typeof EDITABLE_FIELDS)[number];
/**
 * What the edit form saves: every column, plus the star and the Drive folder link behind the Job ID.
 * followUpDue and nextAction are '' when the sheet's formula should decide them.
 */
export type JobDraft = Pick<Job, EditableField | 'favourite' | 'driveLink'>;
export type FieldKey = EditableField | 'favourite';
/** Columns the sheet normally fills with a formula. */
export const FORMULA_FIELDS = ['followUpDue', 'nextAction'] as const;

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
  markApplied(job: Job, appliedOn: string, emailUsed?: string): Promise<string>;
}

/** Someone changed the same fields in the sheet after the app loaded them. */
export class ConflictError extends Error {
  constructor(public fields: EditableField[]) {
    super('This application was changed in the sheet after you opened it.');
    this.name = 'ConflictError';
  }
}

export function draftOf(job: Job): JobDraft {
  const d = { favourite: job.favourite, driveLink: job.driveLink } as JobDraft;
  for (const k of EDITABLE_FIELDS) d[k] = job[k];
  if (!job.followUpManual) d.followUpDue = '';
  if (!job.nextActionManual) d.nextAction = '';
  return d;
}
