import type { ReactNode } from 'react';
import { sheetUrl } from '../lib/account';
import type { SheetRef } from '../lib/config';
import type { Profile } from '../lib/google';
import { Dialog } from './Chrome';
import { ExternalIcon } from './icons';
import { Avatar } from './ui';

const PRIVACY = './privacy.html';

function Card({ children }: { children: ReactNode }) {
  return (
    <main className="setup">
      <div className="setup-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span className="brand-name">Job Ledger</span>
        </div>
        {children}
      </div>
    </main>
  );
}

function GoogleButton({ busy, onClick, children }: { busy: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="btn btn-primary btn-wide" onClick={onClick} disabled={busy}>
      {busy ? 'Opening Google…' : children}
    </button>
  );
}

/** First screen. Signing in for the first time is the registration. */
export function Welcome({ onSignIn, onDemo, error, busy }: {
  onSignIn: () => void;
  onDemo: () => void;
  error: string | null;
  busy: boolean;
}) {
  return (
    <Card>
      <h1 className="setup-title">Track every job application in one place.</h1>
      <p className="muted">
        Create a free account with your Google account. Job Ledger sets up a tracker sheet in your own Google Drive, and the app and
        the sheet stay in step: change either one and the other follows.
      </p>
      <ul className="setup-points">
        <li>Your data lives in your Drive. There is no Job Ledger server.</li>
        <li>The app can only open sheets it created or that you choose.</li>
        <li>Works on your phone and your laptop.</li>
      </ul>
      {error && <p className="field-error">{error}</p>}
      <GoogleButton busy={busy} onClick={onSignIn}>
        Sign up or sign in with Google
      </GoogleButton>
      <div className="setup-alt">
        <span className="muted">Just looking?</span>
        <button type="button" className="link-btn" onClick={onDemo}>
          Try it with sample data
        </button>
        <span className="setup-alt-end">
          <a href={PRIVACY}>Privacy</a>
        </span>
      </div>
    </Card>
  );
}

/** Returning user whose Google session ended (tokens last about an hour). */
export function SignIn({ profile, onSignIn, onSwitch, error, busy }: {
  profile: Profile | null;
  onSignIn: () => void;
  onSwitch: () => void;
  error: string | null;
  busy: boolean;
}) {
  return (
    <Card>
      <h1 className="setup-title">{profile ? `Welcome back, ${profile.name.split(' ')[0]}.` : 'Sign in to continue.'}</h1>
      <p className="muted">For your safety, Google sign-ins end after about an hour. Sign in again to open your tracker.</p>
      {profile && (
        <div className="who">
          <Avatar profile={profile} size={36} />
          <div>
            <div className="who-name">{profile.name}</div>
            <div className="who-email muted">{profile.email}</div>
          </div>
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
      <GoogleButton busy={busy} onClick={onSignIn}>
        {profile ? 'Continue with Google' : 'Sign in with Google'}
      </GoogleButton>
      <div className="setup-alt">
        <button type="button" className="link-btn" onClick={onSwitch}>
          Use a different account
        </button>
      </div>
    </Card>
  );
}

/** New account: make a fresh tracker sheet, or point the app at one you already keep. */
export function ChooseSheet({ profile, onCreate, onPick, onSignOut, error, busy }: {
  profile: Profile | null;
  onCreate: () => void;
  onPick: () => void;
  onSignOut: () => void;
  error: string | null;
  busy: 'create' | 'pick' | null;
}) {
  return (
    <Card>
      <h1 className="setup-title">{profile ? `Hi ${profile.name.split(' ')[0]}, let’s set up your tracker.` : 'Set up your tracker.'}</h1>
      <p className="muted">Your applications are kept in a Google Sheet in your Drive. You can open and edit it any time.</p>
      <div className="choices">
        <button type="button" className="choice" onClick={onCreate} disabled={!!busy}>
          <span className="choice-title">{busy === 'create' ? 'Creating your sheet…' : 'Create a new tracker sheet'}</span>
          <span className="choice-text">
            Best if you’re starting out. You get three tabs (Applied, To apply · Industry, To apply · Academia) with follow-up dates
            worked out for you.
          </span>
        </button>
        <button type="button" className="choice" onClick={onPick} disabled={!!busy}>
          <span className="choice-title">{busy === 'pick' ? 'Opening your Drive…' : 'Use a sheet I already have'}</span>
          <span className="choice-text">
            Pick it from your Drive. Job Ledger reads the Applications, Explore and Explore-academia tabs and adds any that are
            missing.
          </span>
        </button>
      </div>
      {error && <p className="field-error">{error}</p>}
      <div className="setup-alt">
        {profile && <span className="muted">Signed in as {profile.email}.</span>}
        <button type="button" className="link-btn" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </Card>
  );
}

export function AccountDialog({ demo, profile, sheet, onClose, onSignOut, onPick, onCreate, onDemo, onUseGoogle, onResetDemo }: {
  demo: boolean;
  profile: Profile | null;
  sheet: SheetRef | null;
  onClose: () => void;
  onSignOut: () => void;
  onPick: () => void;
  onCreate: () => void;
  onDemo: () => void;
  onUseGoogle: () => void;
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
            You’re looking at made-up applications stored only in this browser. Sign in with Google to keep your own tracker.
          </p>
          <button type="button" className="btn btn-primary" onClick={onUseGoogle}>
            Sign up or sign in with Google
          </button>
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
            <button type="button" className="link-btn" onClick={onPick}>
              Use a different sheet
            </button>
            <button type="button" className="link-btn" onClick={onCreate}>
              Create a new sheet
            </button>
          </div>
          <div className="settings-row">
            <button type="button" className="link-btn" onClick={onSignOut}>
              Sign out
            </button>
            <button type="button" className="link-btn" onClick={onDemo}>
              Look at sample data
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
