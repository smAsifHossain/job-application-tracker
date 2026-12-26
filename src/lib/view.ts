import type { Job, ListKind } from './types';

export type SortKey = 'row' | 'id' | 'employer' | 'role' | 'status' | 'appliedOn' | 'followUpDue' | 'nextAction';
export interface Sort {
  key: SortKey;
  dir: 'asc' | 'desc';
}
export interface Filters {
  query: string;
  status: string | null;
  nextAction: string | null;
  /** Only starred ones. */
  favourite: boolean;
}

export const emptyFilters: Filters = { query: '', status: null, nextAction: null, favourite: false };

export const defaultSort = (list: ListKind): Sort =>
  list === 'applied' ? { key: 'id', dir: 'desc' } : { key: 'row', dir: 'asc' };

function idSortValue(j: Job): string {
  const n = j.id.match(/-(\d+)$/)?.[1] ?? '0';
  return (j.appliedOn || '0000-00-00') + n.padStart(6, '0') + j.id;
}

export function filterJobs(jobs: Job[], f: Filters): Job[] {
  const q = f.query.trim().toLowerCase();
  const words = q ? q.split(/\s+/) : [];
  return jobs.filter((j) => {
    if (f.status && j.status !== f.status) return false;
    if (f.nextAction && j.nextAction !== f.nextAction) return false;
    if (f.favourite && !j.favourite) return false;
    if (words.length) {
      const hay = `${j.id} ${j.employer} ${j.role} ${j.status} ${j.contact} ${j.notes} ${j.duties}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }
    return true;
  });
}

export function sortJobs(jobs: Job[], s: Sort): Job[] {
  const dir = s.dir === 'asc' ? 1 : -1;
  const val = (j: Job): string | number => {
    switch (s.key) {
      case 'row':
        return j.row;
      case 'id':
        return idSortValue(j);
      default:
        return j[s.key];
    }
  };
  return [...jobs].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    // Blanks always go last, whatever the direction.
    if (va === '' && vb !== '') return 1;
    if (vb === '' && va !== '') return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    const c = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
    return c !== 0 ? c * dir : a.row - b.row;
  });
}

export function countBy<T extends string>(jobs: Job[], pick: (j: Job) => T): Map<T, number> {
  const m = new Map<T, number>();
  for (const j of jobs) m.set(pick(j), (m.get(pick(j)) ?? 0) + 1);
  return m;
}
