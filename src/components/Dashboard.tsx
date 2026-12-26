import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatLong } from '../lib/dates';
import {
  activeYears,
  appliedStatusCounts,
  headline,
  level,
  monthGrid,
  perDay,
  perMonth,
  pipeline,
  streaks,
  todoStatusCounts,
  weekGrid,
  yearRange,
  type StatusCount,
} from '../lib/stats';
import type { Job, ListKind } from '../lib/types';
import type { Filters } from '../lib/view';
import { StarIcon } from './icons';
import { Dot, toneOf } from './ui';
import '../dashboard.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');
const monthName = (ym: string, long = false) => `${(long ? MONTHS_LONG : MONTHS)[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const shiftMonth = (ym: string, by: number) => {
  const t = +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1) + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

// ---------- tooltip ----------

interface Tip {
  x: number;
  y: number;
  value: string;
  label: string;
}

export function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  /** Props that show `value` (strong) and `label` over the element on hover and on keyboard focus. */
  const bind = (value: string, label: string) => {
    const show = (el: Element) => {
      const r = el.getBoundingClientRect();
      setTip({ x: r.left + r.width / 2, y: r.top, value, label });
    };
    return {
      onPointerEnter: (e: React.PointerEvent) => show(e.currentTarget),
      onPointerLeave: () => setTip(null),
      onFocus: (e: React.FocusEvent) => show(e.currentTarget),
      onBlur: () => setTip(null),
    };
  };
  const node = tip && (
    <div className="dash-tip" role="status" style={{ left: tip.x, top: tip.y }}>
      <strong>{tip.value}</strong>
      <span>{tip.label}</span>
    </div>
  );
  return { bind, node };
}

export type Bind = ReturnType<typeof useTip>['bind'];

// ---------- pieces ----------

export function Card({
  title,
  sub,
  actions,
  children,
  className,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className ? `dash-card ${className}` : 'dash-card'}>
      <header className="dash-card-head">
        <div>
          <h2 className="dash-card-title">{title}</h2>
          {sub && <p className="dash-card-sub">{sub}</p>}
        </div>
        {actions && <div className="dash-card-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function Tile({
  label,
  value,
  note,
  tone,
  onClick,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  tone?: 'due' | 'reply' | 'bad' | 'ok';
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span className="tile-label">{label}</span>
      <span className={tone ? `tile-value tile-${tone}` : 'tile-value'}>{value}</span>
      {note && <span className="tile-note">{note}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="tile tile-btn" onClick={onClick} title={`Show these in the list`}>
      {inner}
    </button>
  ) : (
    <div className="tile">{inner}</div>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'seg-btn is-active' : 'seg-btn'}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- activity: year grid ----------

function YearGrid({
  days,
  from,
  to,
  max,
  bind,
}: {
  days: Map<string, number>;
  from: string;
  to: string;
  max: number;
  bind: Bind;
}) {
  const weeks = useMemo(() => weekGrid(from, to), [from, to]);
  // A month label sits over the first week that contains that month's 1st (or the range start).
  const labels = weeks.map((w, i) => {
    const first = w.find((d) => d && (d.endsWith('-01') || (i === 0 && d === from)));
    return first ? MONTHS[+first.slice(5, 7) - 1] : '';
  });
  // The range's first label is dropped when the next month starts too close to fit both.
  const next = labels.findIndex((m, i) => i > 0 && m);
  if (labels[0] && next > 0 && next < 3) labels[0] = '';
  // On narrow screens the grid scrolls; start at the newest weeks.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [from, to]);
  return (
    <div className="year-scroll" ref={scroller}>
      <div className="year" style={{ gridTemplateColumns: `28px repeat(${weeks.length}, minmax(var(--cell), 1fr))`, maxWidth: 28 + weeks.length * 21 }}>
        <span />
        {labels.map((m, i) => (
          <span key={i} className="year-month">
            {m}
          </span>
        ))}
        {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
          <YearRow key={wd} wd={wd} weeks={weeks} days={days} max={max} bind={bind} />
        ))}
      </div>
    </div>
  );
}

function YearRow({
  wd,
  weeks,
  days,
  max,
  bind,
}: {
  wd: number;
  weeks: (string | null)[][];
  days: Map<string, number>;
  max: number;
  bind: Bind;
}) {
  return (
    <>
      <span className="year-wd">{wd % 2 === 1 ? WEEKDAYS[wd] : ''}</span>
      {weeks.map((w, i) => {
        const d = w[wd];
        if (!d) return <span key={i} className="cell cell-pad" />;
        const c = days.get(d) ?? 0;
        const text = c ? plural(c, 'application') : 'No applications';
        return (
          <span
            key={i}
            className={`cell lv-${level(c, max)}`}
            aria-label={`${text} on ${formatLong(d)}`}
            {...bind(text, formatLong(d))}
          />
        );
      })}
    </>
  );
}

function Legend() {
  return (
    <span className="heat-legend" aria-hidden>
      Less
      {[0, 1, 2, 3, 4].map((l) => (
        <span key={l} className={`cell lv-${l}`} />
      ))}
      More
    </span>
  );
}

// ---------- activity: month calendar ----------

function MonthCalendar({
  month,
  days,
  max,
  today,
  bind,
}: {
  month: string;
  days: Map<string, number>;
  max: number;
  today: string;
  bind: Bind;
}) {
  const rows = useMemo(() => monthGrid(month), [month]);
  return (
    <table className="cal">
      <caption className="sr-only">Applications per day in {monthName(month, true)}</caption>
      <thead>
        <tr>
          {WEEKDAYS.map((w) => (
            <th key={w} scope="col">
              {w}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((d, j) => {
              if (!d) return <td key={j} className="cal-pad" />;
              const c = days.get(d) ?? 0;
              const text = c ? plural(c, 'application') : 'No applications';
              return (
                <td key={j} className={d === today ? 'cal-day is-today' : 'cal-day'}>
                  <div
                    className={`cal-cell lv-${level(c, max)}`}
                    {...bind(text, formatLong(d))}
                    aria-label={`${formatLong(d)}: ${text}`}
                  >
                    <span className="cal-date">{+d.slice(8)}</span>
                    {c > 0 && <span className="cal-count">{c}</span>}
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Activity({ applied, today, bind }: { applied: Pick<Job, 'appliedOn'>[]; today: string; bind: Bind }) {
  const days = useMemo(() => perDay(applied), [applied]);
  const years = useMemo(() => activeYears(days, today), [days, today]);
  const [mode, setMode] = useState<'year' | 'month'>('year');
  const [year, setYear] = useState<number | 'last'>('last');
  const [month, setMonth] = useState(today.slice(0, 7));

  const [from, to] = mode === 'year' ? yearRange(year, today) : [`${month}-01`, `${shiftMonth(month, 1)}-01`];
  let inRange = 0;
  let activeInRange = 0;
  for (const [d, c] of days) {
    if (d >= from && (mode === 'year' ? d <= to : d < to)) {
      inRange += c;
      activeInRange++;
    }
  }
  // Shade against the busiest day in the visible range, so a quiet year still shows its pattern.
  let max = 0;
  for (const [d, c] of days) if (d >= from && (mode === 'year' ? d <= to : d < to)) max = Math.max(max, c);
  const s = streaks(days, today);
  const period = mode === 'month' ? monthName(month, true) : year === 'last' ? 'the last 12 months' : String(year);

  return (
    <Card
      title="Application activity"
      sub={
        <>
          {plural(inRange, 'application')} on {plural(activeInRange, 'day')} in {period}
        </>
      }
      actions={
        <>
          <Segmented
            label="View"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'year', label: 'Year' },
              { value: 'month', label: 'Month' },
            ]}
          />
          {mode === 'year' ? (
            <select
              className="dash-select"
              value={String(year)}
              onChange={(e) => setYear(e.target.value === 'last' ? 'last' : +e.target.value)}
              aria-label="Year"
            >
              <option value="last">Last 12 months</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          ) : (
            <span className="month-nav">
              <button
                type="button"
                className="btn btn-small btn-ghost"
                onClick={() => setMonth(shiftMonth(month, -1))}
                aria-label="Previous month"
              >
                ‹
              </button>
              <span className="month-nav-label">{monthName(month)}</span>
              <button
                type="button"
                className="btn btn-small btn-ghost"
                onClick={() => setMonth(shiftMonth(month, 1))}
                disabled={month >= today.slice(0, 7)}
                aria-label="Next month"
              >
                ›
              </button>
            </span>
          )}
        </>
      }
    >
      {mode === 'year' ? (
        <YearGrid days={days} from={from} to={to} max={max} bind={bind} />
      ) : (
        <MonthCalendar month={month} days={days} max={max} today={today} bind={bind} />
      )}
      <footer className="activity-foot">
        <dl className="streaks">
          <div>
            <dt>Current streak</dt>
            <dd>{plural(s.current, 'day')}</dd>
          </div>
          <div>
            <dt>Longest streak</dt>
            <dd>{plural(s.longest, 'day')}</dd>
          </div>
          <div>
            <dt>Active days, all time</dt>
            <dd>{fmt(s.activeDays)}</dd>
          </div>
          {s.busiest && s.busiest.count > 1 && (
            <div>
              <dt>Busiest day</dt>
              <dd>
                {plural(s.busiest.count, 'application')} · {formatLong(s.busiest.day)}
              </dd>
            </div>
          )}
        </dl>
        <Legend />
      </footer>
    </Card>
  );
}

// ---------- applications per month ----------

export function PerMonth({ applied, today, bind }: { applied: Pick<Job, 'appliedOn'>[]; today: string; bind: Bind }) {
  const data = useMemo(() => perMonth(perDay(applied), today, 12), [applied, today]);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...data.map((d) => d.count));
  const peak = data.reduce((a, b) => (b.count > a.count ? b : a), data[0]);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const total = data.reduce((a, b) => a + b.count, 0);
  return (
    <Card
      title="Applications per month"
      sub={`${plural(total, 'application')} in the last 12 months`}
      actions={
        <button type="button" className="link-btn" onClick={() => setTable((t) => !t)}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      }
    >
      {table ? (
        <table className="dash-table">
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="num">
                Applications
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.month}>
                <td>{monthName(d.month, true)}</td>
                <td className="num mono">{d.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div
          className="cols"
          role="img"
          aria-label={`Applications per month. Busiest: ${monthName(peak.month, true)}, ${peak.count}.`}
        >
          <div className="cols-plot">
            {ticks.map((t) => (
              <span key={t} className="cols-grid" style={{ bottom: `${(t / top) * 100}%` }}>
                <span className="cols-tick mono">{t}</span>
              </span>
            ))}
            {data.map((d) => {
              const showLabel = d.count > 0 && (d === peak || d.month === today.slice(0, 7));
              return (
                <div
                  key={d.month}
                  className="col-slot"
                  tabIndex={0}
                  {...bind(plural(d.count, 'application'), monthName(d.month, true))}
                >
                  <div className="col" style={{ height: `${(d.count / top) * 100}%` }}>
                    {showLabel && <span className="col-value">{d.count}</span>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="cols-axis">
            {data.map((d) => (
              <span key={d.month} className={d.month.endsWith('-01') ? 'cols-label has-year' : 'cols-label'}>
                {MONTHS[+d.month.slice(5, 7) - 1]}
                {d.month.endsWith('-01') && <span className="cols-year">{d.month.slice(0, 4)}</span>}
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Clean axis ticks from 0 up to at least `max`: steps of 1, 2, 5, 10, 20, 50… */
function niceTicks(max: number): number[] {
  const steps = [1, 2, 5];
  let step = 1;
  for (let mag = 1; ; mag *= 10) {
    const s = steps.map((x) => x * mag).find((x) => max / x <= 4);
    if (s) {
      step = s;
      break;
    }
  }
  const out = [];
  for (let t = 0; t < max + step; t += step) out.push(t);
  return out.length > 1 ? out : [0, 1];
}

// ---------- bars with a name, a bar and a number ----------

export function MeterList({
  rows,
  total,
  onPick,
  bind,
  unit = 'application',
}: {
  rows: { key: string; label: ReactNode; text: string; count: number }[];
  total: number;
  onPick?: (key: string) => void;
  bind: Bind;
  unit?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="meters">
      {rows.map((r) => {
        const body = (
          <>
            <span className="meter-name">{r.label}</span>
            <span className="meter-track">
              <span
                className="meter-bar"
                style={{
                  width: r.count ? `max(4px, ${(r.count / max) * 100}%)` : 0,
                }}
              />
            </span>
            <span className="meter-value mono">{fmt(r.count)}</span>
            <span className="meter-share mono">{pct(r.count, total)}</span>
          </>
        );
        const tip = bind(plural(r.count, unit), `${r.text} · ${pct(r.count, total)} of ${fmt(total)}`);
        return (
          <li key={r.key}>
            {onPick && r.count > 0 ? (
              <button type="button" className="meter meter-btn" onClick={() => onPick(r.key)} {...tip}>
                {body}
              </button>
            ) : (
              <div className={r.count ? 'meter' : 'meter is-zero'} {...tip}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export const statusRows = (counts: StatusCount[]) =>
  counts.map((c) => ({
    key: c.status,
    text: c.status,
    count: c.count,
    label: (
      <>
        <Dot tone={toneOf(c.status)} />
        {c.status}
      </>
    ),
  }));

// ---------- the dashboard ----------

export function Dashboard({
  jobs,
  today,
  onShow,
}: {
  jobs: Job[];
  today: string;
  /** Open a list with a filter applied. */
  onShow: (list: ListKind, filter: Partial<Filters>) => void;
}) {
  const applied = useMemo(() => jobs.filter((j) => j.list === 'applied'), [jobs]);
  const todo = useMemo(() => jobs.filter((j) => j.list !== 'applied'), [jobs]);
  const h = useMemo(() => headline(applied, todo, today), [applied, todo, today]);
  const stages = useMemo(() => pipeline(applied), [applied]);
  const { bind, node } = useTip();

  const delta = h.thisMonth - h.lastMonth;
  const favourites = applied.filter((j) => j.favourite).length;
  const show = (filter: Partial<Filters>) => () => onShow('applied', { query: '', status: null, nextAction: null, ...filter });

  return (
    <div className="dash">
      <section className="dash-hero" aria-label="Totals">
        <div className="hero">
          <span className="hero-value">{fmt(h.total)}</span>
          <span className="hero-label">
            applications to {plural(h.employers, 'employer')}
            {h.noDate > 0 && <span className="muted"> · {fmt(h.noDate)} without a date</span>}
          </span>
          {favourites > 0 && (
            <button type="button" className="hero-fav" onClick={show({ favourite: true })}>
              <StarIcon filled width={14} height={14} />
              {plural(favourites, 'favourite')}
            </button>
          )}
        </div>
        <div className="tiles">
          <Tile
            label="This month"
            value={fmt(h.thisMonth)}
            note={
              h.lastMonth || h.thisMonth ? (
                <span className={delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : undefined}>
                  {delta > 0 ? '▲ ' : delta < 0 ? '▼ ' : ''}
                  {delta === 0 ? 'same as' : `${fmt(Math.abs(delta))} ${delta > 0 ? 'more' : 'fewer'} than`} last month
                </span>
              ) : (
                'none last month'
              )
            }
          />
          <Tile label="Followed up" value={fmt(h.followedUp)} note="follow-up sent" />
          <Tile
            label="Follow-ups due"
            value={fmt(h.followUpsDue)}
            tone={h.followUpsDue ? 'due' : undefined}
            note="ready to send"
            onClick={h.followUpsDue ? show({ nextAction: 'Follow up now' }) : undefined}
          />
          <Tile
            label="Awaiting reply"
            value={fmt(h.awaitingReply)}
            onClick={h.awaitingReply ? show({ nextAction: 'Await response' }) : undefined}
          />
          <Tile label="Response rate" value={pct(h.heardBack, h.total)} note={`${fmt(h.heardBack)} heard back`} />
          <Tile
            label="Interviewing"
            value={fmt(h.interviewing)}
            tone={h.interviewing ? 'reply' : undefined}
            onClick={h.interviewing ? show({ status: 'Interviewing' }) : undefined}
          />
          <Tile
            label="Replies to answer"
            value={fmt(h.repliesToAnswer)}
            tone={h.repliesToAnswer ? 'reply' : undefined}
            onClick={h.repliesToAnswer ? show({ nextAction: 'Reply to follow-up' }) : undefined}
          />
          <Tile label="Offers" value={fmt(h.offers)} tone={h.offers ? 'ok' : undefined} />
          <Tile label="Rejected" value={fmt(h.rejected)} onClick={h.rejected ? show({ status: 'Rejected' }) : undefined} />
          <Tile label="To apply" value={fmt(h.toApply)} note="saved, not sent yet" />
        </div>
      </section>

      <Activity applied={applied} today={today} bind={bind} />

      <div className="dash-two">
        <PerMonth applied={applied} today={today} bind={bind} />
        <Card title="How far applications got" sub="The furthest step each one reached, from its current status">
          <MeterList
            bind={bind}
            total={h.total}
            rows={stages.map((s) => ({
              key: s.label,
              text: s.label,
              count: s.count,
              label: s.label,
            }))}
          />
        </Card>
      </div>

      <div className="dash-two">
        <Card title="Every status" sub="Applications tab · click one to see them">
          <MeterList
            bind={bind}
            total={h.total}
            rows={statusRows(appliedStatusCounts(applied)).filter((r) => r.count > 0 || !r.key.startsWith('Follow-up email'))}
            onPick={(status) => onShow('applied', { query: '', status, nextAction: null })}
          />
        </Card>
        <Card title="To apply" sub="Industry and academia lists together">
          <MeterList bind={bind} total={todo.length} rows={statusRows(todoStatusCounts(todo))} />
          <ul className="todo-split">
            {(['industry', 'academia'] as const).map((l) => {
              const n = todo.filter((j) => j.list === l && (j.status === 'To apply' || j.status === 'In progress')).length;
              return (
                <li key={l}>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => onShow(l, { query: '', status: null, nextAction: null })}
                  >
                    {l === 'industry' ? 'Industry' : 'Academia'}: {plural(n, 'job')} to apply
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      {node}
    </div>
  );
}
