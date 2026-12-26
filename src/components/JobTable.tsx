import { useEffect, useState, type KeyboardEvent } from 'react';
import { formatShort } from '../lib/dates';
import { listDef } from '../lib/schema';
import type { Job, ListKind } from '../lib/types';
import type { Sort, SortKey } from '../lib/view';
import { ExternalIcon, SortIcon, StarIcon } from './icons';
import { DueDate, Dot, FavButton, actionClass, hostOf, toneOf } from './ui';

interface Props {
  list: ListKind;
  jobs: Job[];
  sort: Sort;
  onSort: (key: SortKey) => void;
  selectedKey: string | null;
  onOpen: (job: Job) => void;
  onQuickStatus: (job: Job, status: string) => void;
  onFavourite: (job: Job) => void;
  pendingKeys: Set<string>;
}

export function useIsNarrow(query = '(max-width: 760px)') {
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

export function StatusSelect({ job, onChange, disabled, className = 'status-select' }: {
  job: Job;
  onChange: (s: string) => void;
  disabled: boolean;
  className?: string;
}) {
  const options = listDef(job.list).statuses;
  const all = options.includes(job.status) || !job.status ? options : [job.status, ...options];
  return (
    <label className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <Dot tone={toneOf(job.status)} />
      <select
        value={job.status}
        disabled={disabled}
        aria-label={`Status for ${job.role || job.employer}`}
        onChange={(e) => onChange(e.target.value)}
      >
        {!job.status && <option value="">No status</option>}
        {all.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}

export function JobTable(props: Props) {
  const narrow = useIsNarrow();
  return narrow ? <JobList {...props} /> : <JobGrid {...props} />;
}

function rowKeys(e: KeyboardEvent<HTMLElement>, job: Job, onOpen: (j: Job) => void) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onOpen(job);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = (e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null;
    next?.focus();
  }
}

function JobGrid({ list, jobs, sort, onSort, selectedKey, onOpen, onQuickStatus, onFavourite, pendingKeys }: Props) {
  const applied = list === 'applied';
  const cols: { key: SortKey | null; label: string; cls: string }[] = applied
    ? [
        { key: 'id', label: 'Job ID', cls: 'c-id' },
        { key: 'employer', label: 'Employer', cls: 'c-emp' },
        { key: 'role', label: 'Role', cls: 'c-role' },
        { key: 'status', label: 'Status', cls: 'c-status' },
        { key: 'appliedOn', label: 'Applied', cls: 'c-date' },
        { key: 'followUpDue', label: 'Follow-up', cls: 'c-due' },
        { key: 'nextAction', label: 'Next action', cls: 'c-next' },
      ]
    : [
        { key: 'employer', label: 'Employer', cls: 'c-emp' },
        { key: 'role', label: 'Role', cls: 'c-role' },
        { key: 'status', label: 'Status', cls: 'c-status' },
        { key: null, label: 'Where to apply', cls: 'c-contact' },
        { key: null, label: 'Posting', cls: 'c-link' },
      ];

  return (
    <table className={`grid grid-${applied ? 'applied' : 'todo'}`}>
      <thead>
        <tr>
          <th className="c-fav" aria-label="Favourite">
            <span className="th-plain" title="Favourite">
              <StarIcon width={13} height={13} />
            </span>
          </th>
          {cols.map((c) => {
            const active = c.key && sort.key === c.key;
            return (
              <th key={c.label} className={c.cls} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                {c.key ? (
                  <button type="button" className="th-btn" onClick={() => onSort(c.key!)}>
                    {c.label}
                    <SortIcon dir={active ? sort.dir : null} />
                  </button>
                ) : (
                  <span className="th-plain">{c.label}</span>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {jobs.map((j) => {
          const dim = j.list !== 'applied' && (j.status === 'Skip' || j.status === 'Applied');
          return (
            <tr
              key={j.key}
              tabIndex={0}
              className={[j.key === selectedKey && 'is-selected', dim && 'is-dim', pendingKeys.has(j.key) && 'is-pending']
                .filter(Boolean)
                .join(' ')}
              onClick={() => onOpen(j)}
              onKeyDown={(e) => rowKeys(e, j, onOpen)}
            >
              <td className="c-fav">
                <FavButton on={j.favourite} label={j.role || j.employer} onToggle={() => onFavourite(j)} />
              </td>
              {applied && <td className="c-id mono">{j.id}</td>}
              <td className="c-emp">
                <span className="cell-clip" title={j.employer}>
                  {j.employer || <span className="faint">No employer</span>}
                </span>
              </td>
              <td className="c-role">
                <span className="cell-clip" title={j.role}>
                  {j.role || <span className="faint">No role</span>}
                </span>
              </td>
              <td className="c-status">
                <StatusSelect job={j} disabled={pendingKeys.has(j.key)} onChange={(s) => onQuickStatus(j, s)} />
              </td>
              {applied ? (
                <>
                  <td className="c-date mono">{j.appliedOn ? formatShort(j.appliedOn) : <span className="faint">—</span>}</td>
                  <td className="c-due mono">
                    <DueDate iso={j.followUpDue} nextAction={j.nextAction} />
                  </td>
                  <td className="c-next">
                    <span className={actionClass(j.nextAction)}>{j.nextAction}</span>
                  </td>
                </>
              ) : (
                <>
                  <td className="c-contact">
                    <span className="cell-clip muted" title={j.contact}>
                      {j.contact}
                    </span>
                  </td>
                  <td className="c-link">
                    {j.link && (
                      <a href={j.link} target="_blank" rel="noreferrer" className="link-quiet" onClick={(e) => e.stopPropagation()} title={j.link}>
                        <span className="cell-clip">{hostOf(j.link)}</span>
                        <ExternalIcon width={12} height={12} />
                      </a>
                    )}
                  </td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function JobList({ jobs, selectedKey, onOpen, onQuickStatus, onFavourite, pendingKeys }: Props) {
  return (
    <ul className="cards">
      {jobs.map((j) => {
        const dim = j.list !== 'applied' && (j.status === 'Skip' || j.status === 'Applied');
        return (
          <li
            key={j.key}
            tabIndex={0}
            className={['card', j.key === selectedKey && 'is-selected', dim && 'is-dim'].filter(Boolean).join(' ')}
            onClick={() => onOpen(j)}
            onKeyDown={(e) => rowKeys(e, j, onOpen)}
          >
            <div className="card-top">
              <span className="card-emp">
                <FavButton on={j.favourite} label={j.role || j.employer} onToggle={() => onFavourite(j)} />
                {j.employer || 'No employer'}
              </span>
              <StatusSelect job={j} disabled={pendingKeys.has(j.key)} onChange={(s) => onQuickStatus(j, s)} />
            </div>
            <div className="card-role">{j.role || 'No role'}</div>
            <div className="card-meta mono">
              {j.list === 'applied' ? (
                <>
                  <span>{j.id}</span>
                  {j.appliedOn && <span>Applied {formatShort(j.appliedOn)}</span>}
                  {j.followUpDue && (
                    <span>
                      Follow-up <DueDate iso={j.followUpDue} nextAction={j.nextAction} />
                    </span>
                  )}
                  {!j.followUpDue && j.nextAction && <span className={actionClass(j.nextAction)}>{j.nextAction}</span>}
                </>
              ) : (
                <>
                  <span>{j.id}</span>
                  {j.link && <span>{hostOf(j.link)}</span>}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
