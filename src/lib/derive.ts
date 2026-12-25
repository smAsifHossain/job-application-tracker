import { addWorkdays, idDatePart, todayISO } from './dates';
import { CLOSED_STATUSES } from './schema';
import type { Job, ListKind } from './types';

/**
 * The same rules as the sheet's "Follow-up due" and "Next action" formulas.
 * The sheet stays the source of truth; this is used for previews and demo mode.
 */
export function computeDerived(status: string, appliedOn: string, role: string) {
  const followUpDue = role && status === 'Applied' && appliedOn ? addWorkdays(appliedOn, 7) : '';
  let nextAction = '';
  if (!role) nextAction = '';
  else if (status === 'Follow-up reply received') nextAction = 'Reply to follow-up';
  else if (CLOSED_STATUSES.test(status)) nextAction = 'Closed';
  else if (followUpDue) nextAction = followUpDue <= todayISO() ? 'Follow up now' : 'Follow-up scheduled';
  else if (status === 'Follow-up sent') nextAction = 'Await response';
  else if (status === 'Applied' && !appliedOn) nextAction = 'Add applied date';
  return { followUpDue, nextAction };
}

/** Applications IDs look like 12-08-2026-3: applied date plus a running number. */
export function nextAppliedId(existingIds: Iterable<string>, appliedOn: string): string {
  const prefix = idDatePart(appliedOn || todayISO());
  let max = 0;
  for (const id of existingIds) {
    if (!id.startsWith(prefix + '-')) continue;
    const n = Number(id.slice(prefix.length + 1));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${prefix}-${max + 1}`;
}

/** "To apply" IDs look like EX-001 / AC-001. */
export function nextListId(existingIds: Iterable<string>, prefix: string): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const id of existingIds) {
    const m = id.match(re);
    if (m && +m[1] > max) max = +m[1];
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

export const jobKey = (list: ListKind, id: string) => `${list}:${id}`;

export function isOverdue(job: Job): boolean {
  return job.nextAction === 'Follow up now' || job.nextAction === 'Reply to follow-up';
}

/** In 3 rows the "Email used" column holds job-duty text instead of an address. */
export function emailLooksMisplaced(value: string): boolean {
  return value.length > 40 && !value.includes('@');
}
