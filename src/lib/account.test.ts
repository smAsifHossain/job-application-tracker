import { describe, expect, it } from 'vitest';
import { templateFormulas, templateRequests } from './account';
import { HEADERS } from './schema';

describe('new tracker sheet template', () => {
  it('uses the same follow-up formula as the original Applications tab', () => {
    // Favourite sits after Role, so Status is E and Applied on is F.
    expect(templateFormulas('applied').due).toBe('=IF(AND($C2<>"",$E2="Applied",COUNT($F2)=1),WORKDAY($F2,7),"")');
  });

  it('points the To apply formulas at their own columns', () => {
    const f = templateFormulas('industry');
    expect(f.due).toBe('=IF(AND($B2<>"",$D2="Applied",COUNT($E2)=1),WORKDAY($E2,7),"")');
    expect(f.next).toContain('COUNT($F2)=1');
  });

  it('writes every header the app reads, with Job ID first on Applications', () => {
    const reqs = templateRequests('applied', 7) as any[];
    const headers = reqs[0].updateCells.rows[0].values.map((v: any) => v.userEnteredValue.stringValue);
    expect(headers[0]).toBe('Job ID');
    expect(new Set(headers)).toEqual(new Set(Object.values(HEADERS)));
    expect(reqs.every((r) => JSON.stringify(r).includes('"sheetId":7'))).toBe(true);
  });

  it('makes the Favourite column checkboxes', () => {
    const rules = (templateRequests('applied', 1) as any[]).filter((r) => r.setDataValidation).map((r) => r.setDataValidation);
    const fav = rules.find((r) => r.rule.condition.type === 'BOOLEAN');
    expect(fav.range.startColumnIndex).toBe(3);
  });

  it('only makes the status dropdown strict on To apply tabs', () => {
    const strict = (kind: 'applied' | 'academia') =>
      (templateRequests(kind, 1) as any[]).find((r) => r.setDataValidation).setDataValidation.rule.strict;
    expect(strict('applied')).toBe(false);
    expect(strict('academia')).toBe(true);
  });
});
