import { useState } from 'react';
import { ENV_CLIENT_ID, extractSpreadsheetId, type AppConfig } from '../lib/config';
import { Dialog } from './Chrome';

const GUIDE = 'https://github.com/smAsifHossain/job-application-tracker#connect-your-google-sheet';

function ConnectFields({ config, onChange }: { config: AppConfig; onChange: (c: AppConfig) => void }) {
  const [sheetInput, setSheetInput] = useState(
    config.spreadsheetId ? `https://docs.google.com/spreadsheets/d/${config.spreadsheetId}/edit` : '',
  );
  const sheetOk = !sheetInput || !!extractSpreadsheetId(sheetInput);
  return (
    <>
      <label className={sheetOk ? 'field' : 'field has-error'}>
        <span className="field-label">Google Sheet link</span>
        <input
          value={sheetInput}
          placeholder="https://docs.google.com/spreadsheets/d/…"
          onChange={(e) => {
            setSheetInput(e.target.value);
            onChange({ ...config, spreadsheetId: extractSpreadsheetId(e.target.value) });
          }}
          autoComplete="off"
          spellCheck={false}
        />
        {!sheetOk && <span className="field-error">That doesn’t look like a Google Sheets link.</span>}
      </label>
      {(!ENV_CLIENT_ID || config.clientId !== ENV_CLIENT_ID) && (
        <label className="field">
          <span className="field-label">Google OAuth Client ID</span>
          <input
            className="mono"
            value={config.clientId}
            placeholder="1234567890-abc….apps.googleusercontent.com"
            onChange={(e) => onChange({ ...config, clientId: e.target.value.trim() })}
            autoComplete="off"
            spellCheck={false}
          />
          <span className="field-hint">
            Created once in Google Cloud. <a href={GUIDE} target="_blank" rel="noreferrer">Setup steps</a>
          </span>
        </label>
      )}
    </>
  );
}

export function Setup({ initial, onConnect, onDemo, error, busy }: {
  initial: AppConfig;
  onConnect: (c: AppConfig) => void;
  onDemo: () => void;
  error: string | null;
  busy: boolean;
}) {
  const [config, setConfig] = useState(initial);
  const ready = !!config.spreadsheetId && !!config.clientId;
  return (
    <main className="setup">
      <div className="setup-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span className="brand-name">Job Ledger</span>
        </div>
        <h1 className="setup-title">Your job search, kept in your own Google Sheet.</h1>
        <p className="muted">
          Add, edit and track applications here or in the sheet. Both stay in step. Nothing is stored on a server: this page talks
          to Google directly from your browser.
        </p>
        <form
          className="setup-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) onConnect(config);
          }}
        >
          <ConnectFields config={config} onChange={setConfig} />
          {error && <p className="field-error">{error}</p>}
          <button type="submit" className="btn btn-primary btn-wide" disabled={!ready || busy}>
            {busy ? 'Opening Google…' : 'Connect and sign in with Google'}
          </button>
        </form>
        <div className="setup-alt">
          <span className="muted">Just looking?</span>
          <button type="button" className="link-btn" onClick={onDemo}>
            Try it with sample data
          </button>
        </div>
      </div>
    </main>
  );
}

export function SignIn({ onSignIn, onSettings, error, busy }: {
  onSignIn: () => void;
  onSettings: () => void;
  error: string | null;
  busy: boolean;
}) {
  return (
    <main className="setup">
      <div className="setup-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span className="brand-name">Job Ledger</span>
        </div>
        <h1 className="setup-title">Sign in to open your sheet.</h1>
        <p className="muted">Use the Google account that can edit your job tracker sheet.</p>
        {error && <p className="field-error">{error}</p>}
        <button type="button" className="btn btn-primary btn-wide" onClick={onSignIn} disabled={busy}>
          {busy ? 'Opening Google…' : 'Sign in with Google'}
        </button>
        <div className="setup-alt">
          <button type="button" className="link-btn" onClick={onSettings}>
            Change sheet or settings
          </button>
        </div>
      </div>
    </main>
  );
}

export function SettingsDialog({ config, onSave, onClose, onSignOut, onDemo, onResetDemo }: {
  config: AppConfig;
  onSave: (c: AppConfig) => void;
  onClose: () => void;
  onSignOut: () => void;
  onDemo: () => void;
  onResetDemo: () => void;
}) {
  const [c, setC] = useState(config);
  const demo = config.mode === 'demo';
  return (
    <Dialog
      title="Settings"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!c.spreadsheetId || !c.clientId}
            onClick={() => onSave({ ...c, mode: 'sheets' })}
          >
            {demo ? 'Use my Google Sheet' : 'Save'}
          </button>
        </>
      }
    >
      <div className="settings">
        <ConnectFields config={c} onChange={setC} />
        <div className="settings-row">
          {demo ? (
            <button type="button" className="link-btn" onClick={onResetDemo}>
              Reset sample data
            </button>
          ) : (
            <>
              <button type="button" className="link-btn" onClick={onSignOut}>
                Sign out of Google
              </button>
              <button type="button" className="link-btn" onClick={onDemo}>
                Switch to sample data
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
