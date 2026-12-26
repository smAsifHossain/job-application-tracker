import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { daysBetween, formatLong, todayISO } from '../lib/dates';
import { computeDerived, emailLooksMisplaced, nextAppliedId, nextListId } from '../lib/derive';
import { listDef } from '../lib/schema';
import { draftOf, type Job, type JobDraft, type ListKind } from '../lib/types';
import { ArrowLeftIcon, CloseIcon, ExternalIcon, FolderIcon } from './icons';
import { Linkified, StatusLabel, actionClass, hostOf, FavButton } from './ui';

export type PanelState =
  | { mode: 'view'; key: string }
  | { mode: 'edit'; key: string }
  | { mode: 'new'; list: ListKind };

interface Props {
  state: PanelState;
  job: Job | null;
  jobs: Job[];
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: (draft: JobDraft) => Promise<boolean>;
  onDelete: () => void;
  onMarkApplied: () => void;
  onFavourite: () => void;
  onOpenKey: (key: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function JobPanel(props: Props) {
  const { state, job } = props;
  const list = state.mode === 'new' ? state.list : job?.list ?? 'applied';
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, [state.mode, job?.key]);

  if (state.mode !== 'new' && !job) {
    return (
      <aside className="panel" ref={panelRef} tabIndex={-1}>
        <PanelHeader onClose={props.onClose} kicker="" />
        <div className="panel-body">
          <p className="muted">This row is no longer in the sheet.</p>
        </div>
      </aside>
    );
  }

  return (
    <aside className="panel" ref={panelRef} tabIndex={-1} aria-label="Application details">
      {state.mode === 'view' && job ? (
        <View {...props} job={job} />
      ) : (
        <Form key={state.mode === 'new' ? `new-${list}` : job!.key} {...props} list={list} />
      )}
    </aside>
  );
}

function PanelHeader({ kicker, onClose, onBack }: { kicker: ReactNode; onClose: () => void; onBack?: () => void }) {
  return (
    <div className="panel-head">
      {onBack ? (
        <button type="button" className="btn btn-icon btn-ghost" onClick={onBack} aria-label="Back">
          <ArrowLeftIcon />
        </button>
      ) : (
        <span />
      )}
      <span className="panel-kicker mono">{kicker}</span>
      <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close (Esc)">
        <CloseIcon />
      </button>
    </div>
  );
}

// ---------- read view ----------

function View({ job, jobs, busy, onClose, onEdit, onDelete, onMarkApplied, onFavourite, onOpenKey }: Props & { job: Job }) {
  const def = listDef(job.list);
  const todo = job.list !== 'applied';
  const twin = todo
    ? jobs.find(
        (j) =>
          j.list === 'applied' &&
          j.employer.toLowerCase() === job.employer.toLowerCase() &&
          j.role.toLowerCase() === job.role.toLowerCase(),
      )
    : undefined;
  const late = job.followUpDue ? daysBetween(job.followUpDue, todayISO()) : 0;

  return (
    <>
      <PanelHeader kicker={`${def.label} · ${job.id}`} onClose={onClose} />
      <div className="panel-body">
        <h2 className="panel-title">{job.employer || <span className="faint">No employer</span>}</h2>
        <p className="panel-role">{job.role || <span className="faint">No role</span>}</p>

        <div className="panel-links">
          <StatusLabel status={job.status} />
          <FavButton on={job.favourite} label={job.role || job.employer} onToggle={onFavourite} withText />
          {job.link && (
            <a className="btn btn-small" href={job.link} target="_blank" rel="noreferrer" title={job.link}>
              Open posting <ExternalIcon width={12} height={12} />
            </a>
          )}
          {job.driveLink && (
            <a className="btn btn-small" href={job.driveLink} target="_blank" rel="noreferrer">
              <FolderIcon width={13} height={13} /> Drive folder
            </a>
          )}
        </div>

        {twin && (
          <p className="note">
            Already in Applied as{' '}
            <button type="button" className="link-btn mono" onClick={() => onOpenKey(twin.key)}>
              {twin.id}
            </button>
            .
          </p>
        )}

        <dl className="facts">
          {(job.appliedOn || !todo) && (
            <Fact label="Applied">{job.appliedOn ? formatLong(job.appliedOn) : <span className="faint">Not set</span>}</Fact>
          )}
          {job.followUpDue && (
            <Fact label="Follow-up due">
              {formatLong(job.followUpDue)}
              {job.nextAction === 'Follow up now' && late > 0 && <span className="late"> · {late} days late</span>}
            </Fact>
          )}
          {job.nextAction && (
            <Fact label="Next action">
              <span className={actionClass(job.nextAction)}>{job.nextAction}</span>
            </Fact>
          )}
          {job.contact && (
            <Fact label="Contact">
              <Linkified text={job.contact} />
            </Fact>
          )}
          {job.emailUsed && (
            <Fact label="Email used">
              {emailLooksMisplaced(job.emailUsed) ? (
                <span className="warn-text">Looks like job duties were pasted here. Edit to move them.</span>
              ) : (
                job.emailUsed
              )}
            </Fact>
          )}
          {job.link && (
            <Fact label="Posting">
              <a href={job.link} target="_blank" rel="noreferrer" className="break">
                {hostOf(job.link)}
              </a>
            </Fact>
          )}
        </dl>

        {job.duties && (
          <section className="prose-block">
            <h3>Duties and requirements</h3>
            <p className="prose">
              <Linkified text={job.duties} />
            </p>
          </section>
        )}
        {job.emailUsed && emailLooksMisplaced(job.emailUsed) && (
          <section className="prose-block">
            <h3>In the “Email used” column</h3>
            <p className="prose">{job.emailUsed}</p>
          </section>
        )}
        <section className="prose-block">
          <h3>Notes</h3>
          {job.notes ? (
            <p className="prose">
              <Linkified text={job.notes} />
            </p>
          ) : (
            <p className="faint">No notes yet.</p>
          )}
        </section>
      </div>
      <div className="panel-foot">
        <button type="button" className="btn btn-primary" onClick={onEdit} disabled={busy}>
          Edit
        </button>
        {todo && job.status !== 'Applied' && (
          <button type="button" className="btn" onClick={onMarkApplied} disabled={busy}>
            Mark as applied
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn btn-danger-quiet" onClick={onDelete} disabled={busy}>
          Delete
        </button>
      </div>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// ---------- add / edit form ----------

function Form({ state, job, jobs, list, busy, onClose, onCancelEdit, onSave, onDirtyChange }: Props & { list: ListKind }) {
  const def = listDef(list);
  const isNew = state.mode === 'new';
  const initial: JobDraft = useMemo(
    () =>
      job && !isNew
        ? draftOf(job)
        : {
            id: '',
            employer: '',
            role: '',
            status: def.defaultStatus,
            appliedOn: list === 'applied' ? todayISO() : '',
            link: '',
            contact: '',
            emailUsed: '',
            duties: '',
            notes: '',
          },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [d, setD] = useState<JobDraft>(initial);
  const [idTouched, setIdTouched] = useState(!isNew);
  const [showErrors, setShowErrors] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);

  const sameList = jobs.filter((j) => j.list === list && j.key !== job?.key);
  const autoId = def.idPrefix
    ? nextListId(sameList.map((j) => j.id), def.idPrefix)
    : nextAppliedId(sameList.map((j) => j.id), d.appliedOn);
  const draft: JobDraft = { ...d, id: idTouched ? d.id : isNew ? autoId : d.id };

  const dirty = (Object.keys(initial) as (keyof JobDraft)[]).some((k) => (k === 'id' && !idTouched ? false : d[k] !== initial[k]));
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => firstRef.current?.focus({ preventScroll: true }), []);

  const set = <K extends keyof JobDraft>(k: K, v: JobDraft[K]) => setD((p) => ({ ...p, [k]: v }));
  const preview = computeDerived(draft.status, draft.appliedOn, draft.role);
  const emails = useMemo(
    () => [...new Set(jobs.map((j) => j.emailUsed).filter((e) => e.includes('@') && e.length < 80))],
    [jobs],
  );
  const statusOptions = def.statuses.includes(draft.status) || !draft.status ? def.statuses : [draft.status, ...def.statuses];
  const idClash = !!draft.id && sameList.some((j) => j.id === draft.id);
  const missingRole = !draft.role.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (missingRole || idClash) {
      setShowErrors(true);
      return;
    }
    await onSave(draft);
  }

  const cancel = isNew ? onClose : onCancelEdit;

  return (
    <form className="panel-form" onSubmit={submit} noValidate>
      <PanelHeader kicker={isNew ? `New · ${def.label}` : `Editing · ${job!.id}`} onClose={onClose} onBack={isNew ? undefined : onCancelEdit} />
      <div className="panel-body">
        <div className="field-row">
          <Field label="Employer">
            <input ref={firstRef} value={d.employer} onChange={(e) => set('employer', e.target.value)} autoComplete="off" />
          </Field>
        </div>
        <Field label="Role" error={showErrors && missingRole ? 'Add a role. The sheet’s formulas need it.' : undefined}>
          <input value={d.role} onChange={(e) => set('role', e.target.value)} autoComplete="off" />
        </Field>
        <div className="field-row two">
          <Field label="Status">
            <select value={draft.status} onChange={(e) => set('status', e.target.value)}>
              {statusOptions.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Applied on">
            <input type="date" value={d.appliedOn} onChange={(e) => set('appliedOn', e.target.value)} />
          </Field>
        </div>
        {list === 'applied' && (
          <p className="hint">
            {preview.followUpDue ? (
              <>
                Follow-up due <strong>{formatLong(preview.followUpDue)}</strong> (7 business days after applying; the sheet works this out).
              </>
            ) : (
              <>No follow-up date: the sheet sets one only when the status is Applied and there’s an applied date.</>
            )}
          </p>
        )}
        <Field
          label="Job ID"
          error={showErrors && idClash ? 'Another row already uses this Job ID.' : undefined}
          hint={isNew && !idTouched ? 'Made from the applied date. You can change it.' : undefined}
        >
          <input
            className="mono"
            value={draft.id}
            onChange={(e) => {
              setIdTouched(true);
              set('id', e.target.value);
            }}
            autoComplete="off"
          />
        </Field>
        <Field label="Posting link">
          <input type="url" inputMode="url" placeholder="https://" value={d.link} onChange={(e) => set('link', e.target.value)} />
        </Field>
        <div className="field-row two">
          <Field label="Contact info">
            <input value={d.contact} onChange={(e) => set('contact', e.target.value)} />
          </Field>
          <Field label="Email used">
            <input list="emails-used" value={d.emailUsed} onChange={(e) => set('emailUsed', e.target.value)} />
            <datalist id="emails-used">
              {emails.map((e) => (
                <option key={e} value={e} />
              ))}
            </datalist>
          </Field>
        </div>
        {emailLooksMisplaced(d.emailUsed) && (
          <p className="hint warn-text">
            “Email used” holds job-duty text.{' '}
            <button
              type="button"
              className="link-btn"
              onClick={() => setD((p) => ({ ...p, duties: p.duties ? `${p.duties}\n${p.emailUsed}` : p.emailUsed, emailUsed: '' }))}
            >
              Move it to Duties
            </button>
          </p>
        )}
        <Field label="Duties and requirements">
          <textarea rows={5} value={d.duties} onChange={(e) => set('duties', e.target.value)} />
        </Field>
        <Field label="Notes">
          <textarea rows={7} value={d.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </div>
      <div className="panel-foot">
        <button type="submit" className="btn btn-primary" disabled={busy || (!dirty && !isNew)}>
          {busy ? 'Saving…' : isNew ? 'Add to sheet' : 'Save changes'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={cancel} disabled={busy}>
          Cancel
        </button>
        <span className="grow" />
        {dirty && <span className="faint small">Unsaved changes</span>}
      </div>
    </form>
  );
}

function Field({ label, children, error, hint }: { label: string; children: ReactNode; error?: string; hint?: string }) {
  return (
    <label className={error ? 'field has-error' : 'field'}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}
