import type { FieldKey, ListKind } from './types';

export interface ListDef {
  kind: ListKind;
  label: string;
  short: string;
  /** Tab name in the Google Sheet. */
  tab: string;
  /** Prefix for generated Job IDs on "To apply" tabs. */
  idPrefix?: string;
  statuses: string[];
  defaultStatus: string;
}

/** Statuses the sheet's formulas understand, plus the ones already in use. */
export const APPLIED_STATUSES = [
  'Applied',
  'Follow-up sent',
  'Follow-up reply received',
  'Follow-up email not found',
  'Interviewing',
  'Offer',
  'Accepted',
  'Declined',
  'Rejected',
  'Withdrawn',
  'Closed',
];

/** Must match the dropdown (data validation) on the Explore tabs. */
export const TODO_STATUSES = ['To apply', 'In progress', 'Applied', 'Skip'];

export const LISTS: ListDef[] = [
  {
    kind: 'applied',
    label: 'Applied',
    short: 'Applied',
    tab: 'Applications',
    statuses: APPLIED_STATUSES,
    defaultStatus: 'Applied',
  },
  {
    kind: 'industry',
    label: 'To apply · Industry',
    short: 'Industry',
    tab: 'Explore',
    idPrefix: 'EX',
    statuses: TODO_STATUSES,
    defaultStatus: 'To apply',
  },
  {
    kind: 'academia',
    label: 'To apply · Academia',
    short: 'Academia',
    tab: 'Explore-academia',
    idPrefix: 'AC',
    statuses: TODO_STATUSES,
    defaultStatus: 'To apply',
  },
];

export const listDef = (kind: ListKind): ListDef => LISTS.find((l) => l.kind === kind)!;

/** Column headers in the sheet. Columns are found by header, so their order doesn't matter. */
export const HEADERS: Record<FieldKey, string> = {
  id: 'Job ID',
  employer: 'Employer',
  role: 'Role',
  favourite: 'Favourite',
  status: 'Status',
  appliedOn: 'Applied on',
  followUpDue: 'Follow-up due',
  nextAction: 'Next action',
  link: 'Original job link',
  contact: 'Contact info',
  emailUsed: 'Email used',
  duties: 'Duties and requirements',
  notes: 'Notes',
};

/** Filled in by the sheet's own formulas, unless someone types a value over them. */
export const COMPUTED_FIELDS: FieldKey[] = ['followUpDue', 'nextAction'];

export const CLOSED_STATUSES = /^(Accepted|Declined|Rejected|Withdrawn|Closed)$/;
