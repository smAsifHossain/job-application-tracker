import { useMemo } from 'react';
import { formatShort, idDatePart, toISO } from '../lib/dates';
import { computeDerived } from '../lib/derive';
import '../landing.css';
import type { Profile } from '../lib/api';
import { actionClass, Dot, toneOf } from './ui';

const PRIVACY = './privacy.html';
const SOURCE = 'https://github.com/smAsifHossain/job-application-tracker';

interface SampleRow {
  id: string;
  employer: string;
  role: string;
  status: string;
  appliedOn: string;
  followUpDue: string;
  nextAction: string;
}

/** Made-up applications for the preview, dated relative to today so the follow-up states stay true. */
function useSampleRows(): SampleRow[] {
  return useMemo(() => {
    const daysAgo = (n: number) => toISO(new Date(Date.now() - n * 86_400_000));
    const raw: [string, string, string, number][] = [
      ['Halden Robotics', 'Controls Engineer', 'Applied', 13],
      ['Marlow Health', 'Data Analyst', 'Interviewing', 21],
      ['Pinecrest University', 'Postdoc, Materials', 'Applied', 2],
      ['Ostra Energy', 'Research Scientist', 'Follow-up sent', 16],
      ['Bellweather Labs', 'ML Engineer', 'Rejected', 30],
    ];
    const seen = new Map<string, number>();
    return raw.map(([employer, role, status, ago]) => {
      const appliedOn = daysAgo(ago);
      const day = idDatePart(appliedOn);
      const n = (seen.get(day) ?? 0) + 1;
      seen.set(day, n);
      return { id: `${day}-${n}`, employer, role, status, appliedOn, ...computeDerived(status, appliedOn, role) };
    });
  }, []);
}

function PrimaryCta({ account, onSignUp, onOpen, label = 'Create a free account' }: {
  account: Profile | null;
  onSignUp: () => void;
  onOpen: () => void;
  label?: string;
}) {
  return (
    <button type="button" className="lp-cta" onClick={account ? onOpen : onSignUp}>
      {account ? 'Open my tracker' : label}
    </button>
  );
}

/** The sheet and the app, showing the same rows. */
function Preview() {
  const rows = useSampleRows();
  const cols = ['A', 'B', 'C', 'D', 'E', 'F'];
  return (
    <div className="lp-visual" aria-label="Preview: the same applications in Google Sheets and in Job Ledger" role="img">
      <div className="lp-sheet" aria-hidden>
        <div className="lp-sheet-bar">
          <span className="lp-sheet-icon" />
          <span>My job search</span>
          <span className="lp-sheet-tab">Applications</span>
        </div>
        <div className="lp-grid">
          <span className="lp-gh lp-corner" />
          {cols.map((c, i) => (
            <span key={c} className={i >= 4 ? 'lp-gh lp-x' : 'lp-gh'}>
              {c}
            </span>
          ))}
          <span className="lp-rn">1</span>
          {['Job ID', 'Employer', 'Role', 'Status', 'Applied on', 'Follow-up due'].map((h, i) => (
            <span key={h} className={i >= 4 ? 'lp-cell lp-head lp-x' : 'lp-cell lp-head'}>
              {h}
            </span>
          ))}
          {rows.map((r, i) => (
            <div key={r.id} className={i === 0 ? 'lp-row is-hot' : 'lp-row'}>
              <span className="lp-rn">{i + 2}</span>
              <span className="lp-cell mono">{r.id}</span>
              <span className="lp-cell">{r.employer}</span>
              <span className="lp-cell">{r.role}</span>
              <span className="lp-cell">{r.status}</span>
              <span className="lp-cell mono lp-x">{formatShort(r.appliedOn)}</span>
              <span className="lp-cell mono lp-x">{r.followUpDue ? formatShort(r.followUpDue) : ''}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="lp-app" aria-hidden>
        <div className="lp-app-top">
          <span className="lp-app-brand">
            <span className="brand-mark" />
            Job Ledger
          </span>
          <span className="lp-app-sync">
            <span className="lp-pulse" />
            Synced just now
          </span>
        </div>
        <div className="lp-app-tabs">
          <span className="is-active">
            Applied <b>{rows.length}</b>
          </span>
          <span>
            Industry <b>4</b>
          </span>
          <span>
            Academia <b>2</b>
          </span>
        </div>
        <ul className="lp-app-list">
          {rows.slice(0, 4).map((r, i) => (
            <li key={r.id} className={i === 0 ? 'is-hot' : undefined}>
              <div className="lp-app-main">
                <span className="lp-app-role">{r.role}</span>
                <span className="lp-app-emp">{r.employer}</span>
              </div>
              <div className="lp-app-side">
                <span className="lp-app-status">
                  <Dot tone={toneOf(r.status)} />
                  {r.status}
                </span>
                {r.nextAction && <span className={actionClass(r.nextAction)}>{r.nextAction}</span>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const FEATURES: { title: string; text: string }[] = [
  {
    title: 'Follow-up dates, worked out for you',
    text: 'Mark an application as Applied with a date and the follow-up day is set seven workdays later. When it comes round, the row turns orange.',
  },
  {
    title: 'Edit in the app or in the sheet',
    text: 'Use whichever is closer. If the same field changed in the sheet while you were editing it, Job Ledger asks before it writes over it.',
  },
  {
    title: 'A list for jobs you haven’t applied to yet',
    text: 'Industry and academic postings each get their own list. When you apply, Mark as applied copies the job into Applied with today’s date and a new Job ID.',
  },
  {
    title: 'Find anything as you type',
    text: 'Search by employer, role, contact or notes, or show only the follow-ups that are due.',
  },
  {
    title: 'Made for a phone, too',
    text: 'On a small screen the table turns into a list, and an application opens full screen. Updating a status after an interview takes two taps.',
  },
  {
    title: 'Your sheet stays an ordinary sheet',
    text: 'Add charts, formulas or a dashboard tab of your own. Columns are matched by their headers, so you can move them around.',
  },
];

export function Landing({ account, onSignUp, onLogIn, onOpen, onDemo }: {
  /** Set when someone is already logged in: the page offers to open their tracker. */
  account: Profile | null;
  onSignUp: () => void;
  onLogIn: () => void;
  onOpen: () => void;
  onDemo: () => void;
}) {
  return (
    <div className="lp">
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-row">
          <a className="brand" href="./" aria-label="Job Ledger home">
            <span className="brand-mark" aria-hidden />
            <span className="brand-name">Job Ledger</span>
          </a>
          <nav className="lp-nav-links" aria-label="Page">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#privacy">Privacy</a>
          </nav>
          <div className="lp-nav-cta">
            <button type="button" className="link-btn lp-demo-link" onClick={onDemo}>
              Demo
            </button>
            {account ? (
              <button type="button" className="btn btn-primary" onClick={onOpen}>
                Open my tracker
              </button>
            ) : (
              <>
                <button type="button" className="link-btn lp-demo-link" onClick={onLogIn}>
                  Log in
                </button>
                <button type="button" className="btn btn-primary" onClick={onSignUp}>
                  Sign up free
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="lp-hero lp-wrap">
          <div className="lp-hero-copy">
            <p className="lp-kicker mono">Free job application tracker</p>
            <h1 className="lp-title">
              Track your job search in <em>a sheet you own.</em>
            </h1>
            <p className="lp-lead">
              Job Ledger keeps your applications in a Google Sheet in your own Drive. Add a job on your phone and it’s in the sheet.
              Change the sheet on your laptop and the app catches up within 30 seconds.
            </p>
            <div className="lp-actions">
              <PrimaryCta account={account} onSignUp={onSignUp} onOpen={onOpen} />
              <button type="button" className="btn lp-btn-quiet" onClick={onDemo}>
                Try it with sample data
              </button>
            </div>
            <p className="lp-fine">
              {account
                ? `Logged in as ${account.username}.`
                : 'Free, with no ads and no card needed. Just pick a username and a password.'}
            </p>
          </div>
          <Preview />
        </section>

        <section className="lp-facts" aria-label="At a glance">
          <div className="lp-wrap lp-facts-row">
            <div>
              <span className="lp-fact-num mono">7</span>
              <span className="lp-fact-unit">workdays</span>
              <p>after you apply, your follow-up date comes up</p>
            </div>
            <div>
              <span className="lp-fact-num mono">30</span>
              <span className="lp-fact-unit">seconds</span>
              <p>for an edit in the sheet to reach the app</p>
            </div>
            <div>
              <span className="lp-fact-num mono">3</span>
              <span className="lp-fact-unit">lists</span>
              <p>Applied, plus to-apply lists for industry and academia</p>
            </div>
            <div>
              <span className="lp-fact-num mono">1</span>
              <span className="lp-fact-unit">sheet</span>
              <p>that you own, holding all of it</p>
            </div>
          </div>
        </section>

        <section id="how" className="lp-section lp-wrap">
          <div className="lp-section-head">
            <p className="lp-kicker mono">How it works</p>
            <h2>Ready in about a minute.</h2>
          </div>
          <ol className="lp-steps">
            <li>
              <span className="lp-step-num mono">01</span>
              <h3>Create an account</h3>
              <p>Pick a username and a password. No email, no card, no trial.</p>
            </li>
            <li>
              <span className="lp-step-num mono">02</span>
              <h3>Connect your sheet</h3>
              <p>
                Start a blank Google Sheet or use the one you already keep, and share it with Job Ledger. It adds the Applications,
                Explore and Explore-academia tabs if they’re missing.
              </p>
            </li>
            <li>
              <span className="lp-step-num mono">03</span>
              <h3>Track from anywhere</h3>
              <p>Log in on your phone or your laptop and the same tracker opens.</p>
            </li>
          </ol>
        </section>

        <section id="features" className="lp-section lp-wrap">
          <div className="lp-section-head">
            <p className="lp-kicker mono">Features</p>
            <h2>What it does for you.</h2>
          </div>
          <dl className="lp-features">
            {FEATURES.map((f) => (
              <div key={f.title}>
                <dt>{f.title}</dt>
                <dd>{f.text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="privacy" className="lp-privacy">
          <div className="lp-wrap lp-privacy-row">
            <div>
              <p className="lp-kicker mono">Privacy</p>
              <h2>Your applications stay in your sheet.</h2>
              <p>
                Job Ledger doesn’t keep a copy of your applications. They live in your Google Sheet, in your Drive. Its server stores
                only your username, your name, your password in hashed form, and which sheet is yours.
              </p>
              <p className="lp-privacy-links">
                <a href={PRIVACY}>Read the privacy policy</a>
                <a href={SOURCE} target="_blank" rel="noreferrer">
                  See the source code
                </a>
              </p>
            </div>
            <div className="lp-perms">
              <p className="lp-perms-title">What Job Ledger can reach:</p>
              <ul>
                <li>the one sheet you share with it, to show and save your applications</li>
                <li>nothing else in your Google Drive or Google account</li>
              </ul>
              <p className="lp-perms-note">Stop sharing the sheet with Job Ledger at any time and it loses access straight away.</p>
            </div>
          </div>
        </section>

        <section className="lp-final lp-wrap">
          <h2>Your next application goes here.</h2>
          <div className="lp-actions lp-actions-center">
            <PrimaryCta account={account} onSignUp={onSignUp} onOpen={onOpen} label="Create your free account" />
            <button type="button" className="link-btn" onClick={onDemo}>
              Or look around with sample data
            </button>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-row">
          <span className="brand">
            <span className="brand-mark" aria-hidden />
            <span className="brand-name">Job Ledger</span>
          </span>
          <nav aria-label="Footer">
            <a href={PRIVACY}>Privacy</a>
            <a href={SOURCE} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
