import { describe, expect, it } from 'vitest';
import {
  countByField,
  daysLeftText,
  defaultPhdSort,
  emptyPhdFilters,
  filterPhds,
  matchHeader,
  nextPhdId,
  phdHeadline,
  sortPhds,
  upcoming,
  type Phd,
} from './phd';

const TODAY = '2026-12-25';
const p = (id: string, over: Partial<Phd> = {}): Phd => ({
  key: `Europe:${id}`,
  tab: 'Europe',
  id,
  priority: 'High',
  fit: 'Strong',
  status: 'Need to Apply',
  appliedOn: '',
  country: 'Germany',
  institution: 'Uni ' + id,
  ranking: '',
  rankingLink: '',
  category: '',
  position: 'PhD ' + id,
  link: '',
  deadline: '',
  daysLeft: '',
  supervisor: '',
  row: 2,
  ...over,
});

describe('PhD helpers', () => {
  it('recognises the sheet headers', () => {
    expect(matchHeader('Ranking (QS 2027)')).toBe('ranking');
    expect(matchHeader('Days Left / Status')).toBe('daysLeft');
    expect(matchHeader('Application Status')).toBe('status');
    expect(matchHeader('Supervisor / Email')).toBe('supervisor');
    expect(matchHeader('ID')).toBe('id');
    expect(matchHeader('Notes about ID')).toBeNull();
  });

  it('writes Days Left like the sheet formula', () => {
    expect(daysLeftText('', TODAY)).toBe('Rolling / verify');
    expect(daysLeftText('2026-12-25', TODAY)).toBe('Due today · Critical');
    expect(daysLeftText('2026-12-27', TODAY)).toBe('2 days left · Critical');
    expect(daysLeftText('2027-01-04', TODAY)).toBe('10 days left · Urgent');
    expect(daysLeftText('2027-02-01', TODAY)).toBe('38 days left · Open');
    expect(daysLeftText('2026-12-20', TODAY)).toBe('Expired · 5 days ago');
  });

  it('sorts upcoming deadlines first, then rolling, then expired', () => {
    const rows = [p('expired', { deadline: '2026-12-01' }), p('rolling'), p('later', { deadline: '2027-03-01' }), p('soon', { deadline: '2026-12-30' })];
    expect(sortPhds(rows, defaultPhdSort, TODAY).map((r) => r.id)).toEqual(['soon', 'later', 'rolling', 'expired']);
  });

  it('counts the dashboard numbers', () => {
    const rows = [
      p('a', { deadline: '2027-01-02' }),
      p('b', { deadline: '2026-12-01', priority: 'Low' }),
      p('c', { status: 'Preparing' }),
      p('d', { status: 'Applied', appliedOn: '2026-12-19' }),
      p('e', { status: 'Interview', appliedOn: '2026-11-02', country: 'Sweden' }),
      p('f', { status: 'Withdrawn' }),
    ];
    expect(phdHeadline(rows, TODAY)).toMatchObject({
      total: 6,
      needToApply: 2,
      preparing: 1,
      submitted: 2,
      dueSoon: 1,
      overdue: 1,
      rolling: 1,
      highUnapplied: 2,
      interviews: 1,
      dropped: 1,
      appliedThisMonth: 1,
      countries: 2,
    });
    expect(filterPhds(rows, { ...emptyPhdFilters, when: 'overdue' }, TODAY).map((r) => r.id)).toEqual(['b']);
    expect(filterPhds(rows, { ...emptyPhdFilters, query: 'uni e' }, TODAY).map((r) => r.id)).toEqual(['e']);
    expect(upcoming(rows, TODAY).map((r) => r.id)).toEqual(['a']);
    expect(countByField(rows, 'country', ['Germany'])).toEqual([
      { key: 'Germany', count: 5 },
      { key: 'Sweden', count: 1 },
    ]);
  });

  it('makes new IDs', () => {
    expect(nextPhdId(['DE-1', 'PHD-007', 'PHD-002'])).toBe('PHD-008');
    expect(nextPhdId([])).toBe('PHD-001');
  });
});
