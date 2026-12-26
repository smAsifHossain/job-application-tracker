import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { daysBetween, formatLong, todayISO } from '../lib/dates';
import { computeDerived, emailLooksMisplaced, nextAppliedId, nextListId } from '../lib/derive';
import { listDef } from '../lib/schema';
import { draftOf, type Job, type JobDraft, type ListKind } from '../lib/types';
import { ArrowLeftIcon, CloseIcon, ExternalIcon, FolderIcon, PencilIcon } from './icons';
import { Linkified, actionClass, hostOf, FavButton } from './ui';
import { StatusSelect } from './JobTable';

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
  onStatus: (status: string) => void;
  statusBusy: boolean;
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

export function PanelHeader({ kicker, onClose, onBack, onEdit, busy }: {
  kicker: ReactNode;
  onClose: () => void;
  onBack?: () => void;
  onEdit?: () => void;
  busy?: boolean;
}) {
  return (
    <div className={onEdit ? 'panel-head has-edit' : 'panel-head'}>
      {onBack ? (
        <button type="button" className="btn btn-icon btn-ghost" onClick={onBack} aria-label="Back">
          <ArrowLeftIcon />
        </button>
      ) : (
        <span />
      )}
      <span className="panel-kicker mono">{kicker}</span>
      {onEdit && (
        <button type="button" className="btn btn-small" onClick={onEdit} disabled={busy} title="Edit (E)">
          <PencilIcon width={13} height={13} />
          Edit
        </button>
      )}
      <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close (Esc)">
        <CloseIcon />
      </button>
    </div>
  );
}

// ---------- read view ----------

function View({ job, jobs, busy, onClose, onEdit, onDelete, onMarkApplied, onFavourite, onStatus, statusBusy, onOpenKey }: Props & { job: Job }) {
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
      <PanelHeader kicker={`${def.label} · ${job.id}`} onClose={onClose} onEdit={onEdit} busy={busy} />
      <div className="panel-body">
        <h2 className="panel-title">{job.employer || <span className="faint">No employer</span>}</h2>
        <p className="panel-role">{job.role || <span className="faint">No role</span>}</p>

        <div className="panel-links">
          <StatusSelect job={job} disabled={busy || statusBusy} onChange={onStatus} className="status-select status-select-btn" />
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
          <Fact label="Applied">{job.appliedOn ? formatLong(job.appliedOn) : <Unset />}</Fact>
          <Fact label="Follow-up due">
            {job.followUpDue ? formatLong(job.followUpDue) : <Unset />}
            {job.nextAction === 'Follow up now' && late > 0 && <span className="late"> · {late} days late</span>}
            {job.followUpManual && <span className="typed-tag">set by hand</span>}
          </Fact>
          <Fact label="Next action">
            {job.nextAction ? <span className={actionClass(job.nextAction)}>{job.nextAction}</span> : <Unset />}
            {job.nextActionManual && <span className="typed-tag">set by hand</span>}
          </Fact>
          <Fact label="Contact">{job.contact ? <Linkified text={job.contact} /> : <Unset />}</Fact>
          <Fact label="Email used">
            {!job.emailUsed ? (
              <Unset />
            ) : emailLooksMisplaced(job.emailUsed) ? (
              <span className="warn-text">Looks like job duties were pasted here. Edit to move them.</span>
            ) : (
              job.emailUsed
            )}
          </Fact>
          <Fact label="Posting">
            {job.link ? (
              <a href={job.link} target="_blank" rel="noreferrer" className="break">
                {hostOf(job.link)}
              </a>
            ) : (
              <Unset />
            )}
          </Fact>
          <Fact label="Drive folder">
            {job.driveLink ? (
              <a href={job.driveLink} target="_blank" rel="noreferrer" className="break">
                {hostOf(job.driveLink)}
              </a>
            ) : (
              <Unset />
            )}
          </Fact>
        </dl>

        <section className="prose-block">
          <h3>Duties and requirements</h3>
          {job.duties ? (
            <p className="prose">
              <Linkified text={job.duties} />
            </p>
          ) : (
            <p className="faint">None yet.</p>
          )}
        </section>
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

const Unset = () => <span className="faint">Not set</span>;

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
            followUpDue: '',
            nextAction: '',
            favourite: false,
            driveLink: '',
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
  // A To apply job switching to Applied: ask which email it went from, right under the status.
  const becameApplied = list !== 'applied' && draft.status === 'Applied' && initial.status !== 'Applied';
  const [typedDue, setTypedDue] = useState(!!initial.followUpDue);
  const [typedNext, setTypedNext] = useState(!!initial.nextAction);
  const emails = useMemo(() => {
    const n = new Map<string, number>();
    for (const j of jobs) {
      const e = j.emailUsed.trim();
      if (e.includes('@') && e.length < 80) n.set(e, (n.get(e) ?? 0) + 1);
    }
    return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)!);
  }, [jobs]);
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
        <div className="field-fav">
          <FavButton on={d.favourite} label={d.role || d.employer || 'this job'} onToggle={() => set('favourite', !d.favourite)} withText />
        </div>
        <div className="field-row two">
          <Field label="Status">
            <select
              value={draft.status}
              onChange={(e) => {
                const status = e.target.value;
                setD((p) => {
                  const next = { ...p, status };
                  // A To apply job just applied for: today's date and the usual email, unless already filled in.
                  if (list !== 'applied' && status === 'Applied' && initial.status !== 'Applied') {
                    if (!p.appliedOn) next.appliedOn = todayISO();
                    if (!p.emailUsed.trim()) next.emailUsed = emails[0] ?? '';
                  }
                  return next;
                });
              }}
            >
              {statusOptions.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Applied on">
            <input type="date" value={d.appliedOn} onChange={(e) => set('appliedOn', e.target.value)} />
          </Field>
        </div>
        {becameApplied && (
          <Field label="Which email did you apply with?" hint="Saved in the Email used column.">
            <input className="field-emph" list="emails-used" value={d.emailUsed} onChange={(e) => set('emailUsed', e.target.value)} />
          </Field>
        )}
        <div className="field-row two">
          <Field label="Follow-up due">
            {typedDue ? (
              <input type="date" value={d.followUpDue} onChange={(e) => set('followUpDue', e.target.value)} />
            ) : (
              <input disabled value={preview.followUpDue ? formatLong(preview.followUpDue) : 'None'} />
            )}
            <AutoToggle
              typed={typedDue}
              onChange={(on) => {
                setTypedDue(on);
                set('followUpDue', on ? d.followUpDue || preview.followUpDue || todayISO() : '');
              }}
            />
          </Field>
          <Field label="Next action">
            {typedNext ? (
              <input list="next-actions" value={d.nextAction} onChange={(e) => set('nextAction', e.target.value)} />
            ) : (
              <input disabled value={preview.nextAction || 'None'} />
            )}
            <AutoToggle
              typed={typedNext}
              onChange={(on) => {
                setTypedNext(on);
                set('nextAction', on ? d.nextAction || preview.nextAction : '');
              }}
            />
            <datalist id="next-actions">
              {NEXT_ACTIONS.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </Field>
        </div>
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
        <Field label="Drive folder link" hint="The Job ID in the sheet links here.">
          <input type="url" inputMode="url" placeholder="https://drive.google.com/…" value={d.driveLink} onChange={(e) => set('driveLink', e.target.value)} />
        </Field>
        <div className="field-row two">
          <Field label="Contact info">
            <input value={d.contact} onChange={(e) => set('contact', e.target.value)} />
          </Field>
          <Field label="Email used">
            <input list="emails-used" value={d.emailUsed} onChange={(e) => set('emailUsed', e.target.value)} disabled={becameApplied} />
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

const NEXT_ACTIONS = ['Follow up now', 'Follow-up scheduled', 'Await response', 'Reply to follow-up', 'Prepare for interview', 'Closed'];

/** Switches a formula column between "the sheet works it out" and a value typed by hand. */
function AutoToggle({ typed, onChange }: { typed: boolean; onChange: (typed: boolean) => void }) {
  return (
    <span className="auto-toggle">
      {typed ? 'Typed by hand. ' : 'Worked out by the sheet. '}
      <button
        type="button"
        className="link-btn"
        onClick={(e) => {
          e.preventDefault();
          onChange(!typed);
        }}
      >
        {typed ? 'Use the formula' : 'Set it yourself'}
      </button>
    </span>
  );
}

export function Field({ label, children, error, hint }: { label: string; children: ReactNode; error?: string; hint?: string }) {
  return (
    <label className={error ? 'field has-error' : 'field'}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}
