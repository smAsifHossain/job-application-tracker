import { useState, type FormEvent, type ReactNode } from 'react';
import { sheetUrl } from '../lib/account';
import { changePassword, logIn, signUp, type Profile } from '../lib/api';
import { extractSpreadsheetId, SERVER, type SheetRef } from '../lib/config';
import { Dialog } from './Chrome';
import { ArrowLeftIcon, ExternalIcon } from './icons';
import { Avatar } from './ui';

const PRIVACY = './privacy.html';

function Card({ children, onHome, wide }: { children: ReactNode; onHome?: () => void; wide?: boolean }) {
  return (
    <main className="setup">
      <div className={wide ? 'setup-card setup-card-wide' : 'setup-card'}>
        {onHome && (
          <button type="button" className="back-link" onClick={onHome}>
            <ArrowLeftIcon />
            Back to home
          </button>
        )}
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span className="brand-name">Job Ledger</span>
        </div>
        {children}
      </div>
    </main>
  );
}

export type AuthMode = 'signup' | 'login';

const USERNAME_HINT = 'Letters, numbers, dots, dashes and underscores. 3 to 30 characters.';

function PasswordInput({ value, onChange, autoComplete, label = 'Password' }: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  label?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="password">
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        aria-label={label}
        minLength={8}
        required
      />
      <button type="button" className="password-toggle" onClick={() => setShow((x) => !x)} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? 'Hide' : 'Show'}
      </button>
    </span>
  );
}

/** Sign up or log in with a username and a password. */
export function AuthScreen({ initial, onHome }: { initial: AuthMode; onHome: () => void }) {
  const [mode, setMode] = useState<AuthMode>(initial);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = (m: AuthMode) => {
    setMode(m);
    setError(null);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!username.trim()) {
      setError('Enter your username.');
      return;
    }
    if (password.length < 8) {
      setError(mode === 'signup' ? 'Use a password of at least 8 characters.' : 'Wrong username or password.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signup') await signUp(name, username, password);
      else await logIn(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <Card onHome={onHome}>
      <h1 className="setup-title">{mode === 'signup' ? 'Create your free account.' : 'Welcome back.'}</h1>
      {mode === 'signup' && <p className="muted">Keep every application and follow-up in your own Google Sheet.</p>}

      <div className="auth-switch" role="tablist" aria-label="Account">
        <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'is-active' : ''} onClick={() => go('signup')}>
          Sign up
        </button>
        <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'is-active' : ''} onClick={() => go('login')}>
          Log in
        </button>
      </div>

      <form className="auth-form" onSubmit={submit} noValidate>
        {mode === 'signup' && (
          <label className="field">
            <span className="field-label">Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
          </label>
        )}
        <label className="field">
          <span className="field-label">Username</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={30}
            required
            autoFocus={mode === 'login'}
          />
          {mode === 'signup' && <span className="field-hint">{USERNAME_HINT}</span>}
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          {mode === 'signup' && <span className="field-hint">At least 8 characters.</span>}
        </label>
        {error && <p className="field-error">{error}</p>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>
          {busy ? (mode === 'signup' ? 'Creating your account…' : 'Logging in…') : mode === 'signup' ? 'Create account' : 'Log in'}
        </button>
      </form>

      <p className="auth-fine muted">
        {mode === 'signup' ? (
          <>
            There’s no email to reset a forgotten password, so keep it somewhere safe, like your browser’s password manager. By
            creating an account you agree to how Job Ledger handles your data, described in the <a href={PRIVACY}>privacy policy</a>.
          </>
        ) : (
          <>Forgot your password? Job Ledger has no email reset yet. Open an issue on GitHub and the account can be recovered.</>
        )}
      </p>
    </Card>
  );
}

function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  if (!open) {
    return (
      <button type="button" className="link-btn" onClick={() => setOpen(true)}>
        Change password
      </button>
    );
  }
  return (
    <form
      className="auth-form change-password"
      onSubmit={async (e) => {
        e.preventDefault();
        setMsg(null);
        if (next.length < 8) {
          setMsg({ tone: 'error', text: 'Use a new password of at least 8 characters.' });
          return;
        }
        setBusy(true);
        try {
          await changePassword(current, next);
          setCurrent('');
          setNext('');
          setMsg({ tone: 'ok', text: 'Password changed.' });
        } catch (err) {
          setMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="field">
        <span className="field-label">Current password</span>
        <PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" label="Current password" />
      </label>
      <label className="field">
        <span className="field-label">New password</span>
        <PasswordInput value={next} onChange={setNext} autoComplete="new-password" label="New password" />
      </label>
      {msg && <p className={msg.tone === 'ok' ? 'auth-notice' : 'field-error'}>{msg.text}</p>}
      <div className="row-gap">
        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
          {busy ? 'Saving…' : 'Save new password'}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CopyRobot() {
  const [copied, setCopied] = useState(false);
  return (
    <span className="robot">
      <code className="robot-email">{SERVER.robot}</code>
      <button
        type="button"
        className="btn btn-small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(SERVER.robot);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            /* clipboard blocked: the address is selectable */
          }
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

/** Link a Google Sheet to the account: open or make one, share it with the robot, paste the link. */
export function ConnectSheet({ profile, onConnect, onCancel, onLogOut, onHome, error, busy, phd, cancelLabel, extra }: {
  profile: Profile | null;
  /** Connecting the separate PhD tracker sheet. */
  phd?: boolean;
  cancelLabel?: string;
  extra?: ReactNode;
  onConnect: (sheetId: string) => void;
  onCancel?: () => void;
  onLogOut: () => void;
  onHome: () => void;
  error: string | null;
  busy: boolean;
}) {
  const [link, setLink] = useState('');
  const id = extractSpreadsheetId(link);
  const bad = !!link.trim() && !id;
  return (
    <Card onHome={onHome} wide>
      {phd ? (
        <>
          <h1 className="setup-title">Connect your PhD tracker sheet.</h1>
          <p className="muted">
            PhD applications get their own sheet, kept apart from your job applications. Switch between the two with Jobs and PhD at the
            top.
          </p>
        </>
      ) : (
        <>
          <h1 className="setup-title">{profile ? `Hi ${profile.name.split(' ')[0]}, connect your sheet.` : 'Connect your sheet.'}</h1>
          <p className="muted">Your applications live in a Google Sheet that you own. This takes about a minute, once.</p>
        </>
      )}
      <ol className="connect-steps">
        <li>
          <span className="connect-num mono">1</span>
          <div>
            <h3>Open the sheet you want to use</h3>
            <p>
              <a href="https://sheets.new" target="_blank" rel="noreferrer">
                Start a new blank sheet <ExternalIcon />
              </a>{' '}
              or open one from{' '}
              <a href="https://drive.google.com" target="_blank" rel="noreferrer">
                Google Drive <ExternalIcon />
              </a>
              .{' '}
              {phd
                ? 'Use a tab with columns such as ID, Institution, Position, Application Status and Deadline. A blank sheet is fine: Job Ledger adds a Positions tab with those columns. Other tabs, like a dashboard, are left alone.'
                : 'A blank sheet is fine: Job Ledger adds the Applications, Explore and Explore-academia tabs for you.'}
            </p>
          </div>
        </li>
        <li>
          <span className="connect-num mono">2</span>
          <div>
            <h3>Share it with Job Ledger as an Editor</h3>
            <p>In the sheet, click Share and add this address. Set it to Editor and click Send.</p>
            <CopyRobot />
          </div>
        </li>
        <li>
          <span className="connect-num mono">3</span>
          <div>
            <h3>Paste the sheet’s link</h3>
            <form
              className="connect-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (id) onConnect(id);
              }}
            >
              <input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/…"
                aria-label="Google Sheet link"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" className="btn btn-primary" disabled={!id || busy}>
                {busy ? 'Connecting…' : 'Connect'}
              </button>
            </form>
            {bad && <p className="field-error">That doesn’t look like a Google Sheets link.</p>}
            {error && <p className="field-error">{error}</p>}
          </div>
        </li>
      </ol>
      <div className="setup-alt">
        {profile && <span className="muted">Logged in as {profile.username}.</span>}
        {extra}
        {onCancel ? (
          <button type="button" className="link-btn" onClick={onCancel}>
            {cancelLabel ?? 'Keep my current sheet'}
          </button>
        ) : (
          <button type="button" className="link-btn" onClick={onLogOut}>
            Log out
          </button>
        )}
      </div>
    </Card>
  );
}

export function AccountDialog({ demo, profile, sheet, phdSheet, onChangePhdSheet, onClose, onLogOut, onChangeSheet, onDemo, onSignUp, onLogIn, onResetDemo }: {
  demo: boolean;
  profile: Profile | null;
  sheet: SheetRef | null;
  phdSheet?: SheetRef | null;
  onChangePhdSheet?: () => void;
  onClose: () => void;
  onLogOut: () => void;
  onChangeSheet: () => void;
  onDemo: () => void;
  onSignUp: () => void;
  onLogIn: () => void;
  onResetDemo: () => void;
}) {
  return (
    <Dialog
      title={demo ? 'Sample data' : 'Account'}
      onClose={onClose}
      actions={
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      }
    >
      {demo ? (
        <div className="settings">
          <p className="dialog-text">
            You’re looking at made-up applications stored only in this browser. Create a free account to keep your own tracker.
          </p>
          <div className="row-gap">
            <button type="button" className="btn btn-primary" onClick={onSignUp}>
              Sign up free
            </button>
            <button type="button" className="btn" onClick={onLogIn}>
              Log in
            </button>
          </div>
          <div className="settings-row">
            <button type="button" className="link-btn" onClick={onResetDemo}>
              Reset sample data
            </button>
          </div>
        </div>
      ) : (
        <div className="settings">
          {profile && (
            <div className="who">
              <Avatar profile={profile} size={36} />
              <div>
                <div className="who-name">{profile.name}</div>
                <div className="who-email muted">@{profile.username}</div>
              </div>
            </div>
          )}
          {sheet && (
            <div className="sheet-ref">
              <span className="field-label">Job tracker sheet</span>
              <a href={sheetUrl(sheet.id)} target="_blank" rel="noreferrer" className="sheet-link">
                {sheet.title}
                <ExternalIcon />
              </a>
            </div>
          )}
          {phdSheet && (
            <div className="sheet-ref">
              <span className="field-label">PhD tracker sheet</span>
              <a href={sheetUrl(phdSheet.id)} target="_blank" rel="noreferrer" className="sheet-link">
                {phdSheet.title}
                <ExternalIcon />
              </a>
            </div>
          )}
          <div className="settings-row">
            <button type="button" className="link-btn" onClick={onChangeSheet}>
              Connect a different job sheet
            </button>
            {onChangePhdSheet && (
              <button type="button" className="link-btn" onClick={onChangePhdSheet}>
                {phdSheet ? 'Connect a different PhD sheet' : 'Connect a PhD sheet'}
              </button>
            )}
            <button type="button" className="link-btn" onClick={onDemo}>
              Look at sample data
            </button>
          </div>
          <ChangePassword />
          <div className="settings-row">
            <button type="button" className="link-btn" onClick={onLogOut}>
              Log out
            </button>
            <a className="link-btn" href={PRIVACY}>
              Privacy
            </a>
          </div>
        </div>
      )}
    </Dialog>
  );
}
