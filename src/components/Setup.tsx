import { useState, type FormEvent, type ReactNode } from 'react';
import { sheetUrl } from '../lib/account';
import { logIn, sendPasswordReset, setNewPassword, signUp, type Profile } from '../lib/api';
import { extractSpreadsheetId, SUPABASE, type SheetRef } from '../lib/config';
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

export type AuthMode = 'signup' | 'login' | 'forgot' | 'recovery';

/** Sign up, log in, forgotten password, and setting a new one from the reset email. */
export function AuthScreen({ initial, onHome, onRecovered }: {
  initial: AuthMode;
  onHome: () => void;
  onRecovered: () => void;
}) {
  const [mode, setMode] = useState<AuthMode>(initial);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const go = (m: AuthMode) => {
    setMode(m);
    setError(null);
    setNotice(null);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode !== 'forgot' && password.length < 8) {
      setError('Use a password of at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signup') {
        const ready = await signUp(name, email.trim(), password);
        if (!ready) setNotice(`Almost done. We sent a link to ${email.trim()}: open it to confirm your email, then log in.`);
      } else if (mode === 'login') {
        await logIn(email.trim(), password);
      } else if (mode === 'forgot') {
        await sendPasswordReset(email.trim());
        setNotice(`If ${email.trim()} has an account, a link to reset the password is on its way. Check your spam folder too.`);
      } else {
        await setNewPassword(password);
        onRecovered();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const titles: Record<AuthMode, string> = {
    signup: 'Create your free account.',
    login: 'Welcome back.',
    forgot: 'Reset your password.',
    recovery: 'Choose a new password.',
  };
  const action: Record<AuthMode, [string, string]> = {
    signup: ['Create account', 'Creating your account…'],
    login: ['Log in', 'Logging in…'],
    forgot: ['Send reset link', 'Sending…'],
    recovery: ['Save new password', 'Saving…'],
  };

  return (
    <Card onHome={mode === 'recovery' ? undefined : onHome}>
      <h1 className="setup-title">{titles[mode]}</h1>
      {mode === 'signup' && <p className="muted">Keep every application and follow-up in your own Google Sheet.</p>}
      {mode === 'forgot' && <p className="muted">Enter your account’s email and we’ll send you a link to choose a new password.</p>}

      {(mode === 'signup' || mode === 'login') && (
        <div className="auth-switch" role="tablist" aria-label="Account">
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'is-active' : ''} onClick={() => go('signup')}>
            Sign up
          </button>
          <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'is-active' : ''} onClick={() => go('login')}>
            Log in
          </button>
        </div>
      )}

      <form className="auth-form" onSubmit={submit} noValidate>
        {mode === 'signup' && (
          <label className="field">
            <span className="field-label">Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
        )}
        {mode !== 'recovery' && (
          <label className="field">
            <span className="field-label">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
              required
              autoFocus={mode !== 'signup'}
            />
          </label>
        )}
        {mode !== 'forgot' && (
          <label className="field">
            <span className="field-label field-label-row">
              {mode === 'recovery' ? 'New password' : 'Password'}
              {mode === 'login' && (
                <button type="button" className="link-btn" onClick={() => go('forgot')}>
                  Forgot password?
                </button>
              )}
            </span>
            <span className="password">
              <input
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={8}
                required
              />
              <button type="button" className="password-toggle" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
                {show ? 'Hide' : 'Show'}
              </button>
            </span>
            {mode !== 'login' && <span className="field-hint">At least 8 characters.</span>}
          </label>
        )}
        {error && <p className="field-error">{error}</p>}
        {notice && <p className="auth-notice">{notice}</p>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy || (mode === 'signup' && !name.trim())}>
          {busy ? action[mode][1] : action[mode][0]}
        </button>
      </form>

      {mode === 'forgot' && (
        <div className="setup-alt">
          <button type="button" className="link-btn" onClick={() => go('login')}>
            Back to log in
          </button>
        </div>
      )}
      {mode === 'signup' && (
        <p className="auth-fine muted">
          By creating an account you agree to how Job Ledger handles your data, described in the <a href={PRIVACY}>privacy policy</a>.
        </p>
      )}
    </Card>
  );
}

function CopyRobot() {
  const [copied, setCopied] = useState(false);
  return (
    <span className="robot">
      <code className="robot-email">{SUPABASE.robot}</code>
      <button
        type="button"
        className="btn btn-small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(SUPABASE.robot);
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
export function ConnectSheet({ profile, onConnect, onCancel, onLogOut, onHome, error, busy }: {
  profile: Profile | null;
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
      <h1 className="setup-title">{profile ? `Hi ${profile.name.split(' ')[0]}, connect your sheet.` : 'Connect your sheet.'}</h1>
      <p className="muted">Your applications live in a Google Sheet that you own. This takes about a minute, once.</p>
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
              . A blank sheet is fine: Job Ledger adds the Applications, Explore and Explore-academia tabs for you.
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
        {profile && <span className="muted">Logged in as {profile.email}.</span>}
        {onCancel ? (
          <button type="button" className="link-btn" onClick={onCancel}>
            Keep my current sheet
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

export function AccountDialog({ demo, profile, sheet, onClose, onLogOut, onChangeSheet, onDemo, onSignUp, onLogIn, onResetDemo }: {
  demo: boolean;
  profile: Profile | null;
  sheet: SheetRef | null;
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
                <div className="who-email muted">{profile.email}</div>
              </div>
            </div>
          )}
          {sheet && (
            <div className="sheet-ref">
              <span className="field-label">Your tracker sheet</span>
              <a href={sheetUrl(sheet.id)} target="_blank" rel="noreferrer" className="sheet-link">
                {sheet.title}
                <ExternalIcon />
              </a>
            </div>
          )}
          <div className="settings-row">
            <button type="button" className="link-btn" onClick={onChangeSheet}>
              Connect a different sheet
            </button>
            <button type="button" className="link-btn" onClick={onDemo}>
              Look at sample data
            </button>
          </div>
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
