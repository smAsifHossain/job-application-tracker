import { toISO } from './dates';
import { computeDerived, jobKey, nextAppliedId, nextListId } from './derive';
import { listDef } from './schema';
import { ConflictError, draftOf, type DataStore, type Job, type JobDraft, type ListKind } from './types';

const KEY = 'jl.demo';
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));

/**
 * Sample data kept in this browser only. All companies, people and links are made up.
 * Lets anyone try the app (and lets us test it) without a Google account.
 */
export class DemoStore implements DataStore {
  readonly kind = 'demo' as const;

  private read(): Job[] {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw) as Job[];
    } catch {
      /* fall through */
    }
    const seeded = seed();
    this.write(seeded);
    return seeded;
  }

  private write(jobs: Job[]) {
    localStorage.setItem(KEY, JSON.stringify(jobs));
  }

  static reset() {
    localStorage.removeItem(KEY);
  }

  async load(): Promise<Job[]> {
    await wait(300);
    return this.read().map(withDerived);
  }

  async create(list: ListKind, draft: JobDraft): Promise<string> {
    await wait();
    const jobs = this.read();
    const id = makeId(jobs, list, draft);
    jobs.push(withDerived({ ...blank(list), ...fromDraft(draft), id, key: jobKey(list, id) }));
    this.write(jobs);
    return id;
  }

  async update(original: Job, draft: JobDraft, force = false): Promise<void> {
    await wait();
    const jobs = this.read();
    const i = jobs.findIndex((j) => j.key === original.key);
    if (i < 0) throw new Error('This row is no longer there. Refresh and try again.');
    if (!force && jobs[i].notes !== original.notes && draft.notes !== original.notes) throw new ConflictError(['notes']);
    if (draft.id !== original.id && jobs.some((j) => j.list === original.list && j.id === draft.id)) {
      throw new Error(`Job ID ${draft.id} is already used by another row.`);
    }
    jobs[i] = withDerived({ ...jobs[i], ...fromDraft(draft), key: jobKey(original.list, draft.id) });
    this.write(jobs);
  }

  async remove(job: Job): Promise<void> {
    await wait();
    this.write(this.read().filter((j) => j.key !== job.key));
  }

  async setFavourite(job: Job, on: boolean): Promise<void> {
    await wait(150);
    this.write(this.read().map((j) => (j.key === job.key ? { ...j, favourite: on } : j)));
  }

  async markApplied(job: Job, appliedOn: string, emailUsed?: string): Promise<string> {
    await wait();
    const jobs = this.read();
    const email = emailUsed === undefined ? job.emailUsed : emailUsed.trim();
    const draft: JobDraft = { ...draftOf(job), id: '', status: 'Applied', appliedOn, emailUsed: email, followUpDue: '', nextAction: '' };
    const id = makeId(jobs, 'applied', draft);
    jobs.push(withDerived({ ...blank('applied'), ...fromDraft(draft), id, key: jobKey('applied', id) }));
    const i = jobs.findIndex((j) => j.key === job.key);
    if (i >= 0) jobs[i] = withDerived({ ...jobs[i], status: 'Applied', appliedOn, emailUsed: email });
    this.write(jobs);
    return id;
  }
}

function makeId(jobs: Job[], list: ListKind, draft: JobDraft): string {
  const ids = jobs.filter((j) => j.list === list).map((j) => j.id);
  const want = draft.id.trim();
  if (want && !ids.includes(want)) return want;
  const def = listDef(list);
  return def.idPrefix ? nextListId(ids, def.idPrefix) : nextAppliedId(ids, draft.appliedOn);
}

/** A draft's '' follow-up date or next action means "let the formula decide". */
function fromDraft(d: JobDraft): Partial<Job> {
  return { ...d, followUpManual: !!d.followUpDue.trim(), nextActionManual: !!d.nextAction.trim() };
}

function withDerived(j: Job): Job {
  const d = computeDerived(j.status, j.appliedOn, j.role);
  return {
    ...j,
    favourite: !!j.favourite,
    followUpManual: !!j.followUpManual,
    nextActionManual: !!j.nextActionManual,
    followUpDue: j.followUpManual ? j.followUpDue : d.followUpDue,
    nextAction: j.nextActionManual ? j.nextAction : d.nextAction,
  };
}

function blank(list: ListKind): Job {
  return {
    key: '',
    list,
    id: '',
    employer: '',
    role: '',
    favourite: false,
    followUpManual: false,
    nextActionManual: false,
    status: listDef(list).defaultStatus,
    appliedOn: '',
    followUpDue: '',
    nextAction: '',
    link: '',
    contact: '',
    emailUsed: '',
    duties: '',
    notes: '',
    driveLink: '',
    row: 0,
  };
}

// ---------- sample data (fictional) ----------

type Seed = [employer: string, role: string, status: string, daysAgo: number | null, duties: string, notes: string];

const APPLIED: Seed[] = [
  ['Northwind Analytics', 'Data Analyst', 'Applied', 16, 'Build weekly KPI dashboards in Power BI, write SQL against the warehouse and present findings to operations leads. 1–3 years of SQL; Python a plus. Hybrid, Denver, CO.', 'Referral from a former classmate. Cover letter tailored to the logistics dashboards.'],
  ['Harbor & Pine Health', 'Clinical Data Coordinator', 'Follow-up sent', 21, 'Abstract and QA clinical data for registries, keep REDCap projects tidy and work with research nurses. Bachelor’s in a health or data field.', 'Sent a short follow-up to the recruiter asking about the timeline.\nRecruiter: careers@harborpine.example'],
  ['Kestrel Robotics', 'Automation Engineer', 'Applied', 12, 'Program and troubleshoot PLC-driven cells, write test scripts and support commissioning at customer sites. 25% travel.', 'Strong match on PLC coursework. Ask about visa sponsorship in the first call.'],
  ['Meridian Labs', 'Machine Learning Engineer', 'Interviewing', 25, 'Ship retrieval and ranking models to production, own evaluation pipelines and on-call for model services. PyTorch, Kubernetes.', 'Phone screen done. Take-home due Friday. Interviewer: Priya (staff engineer).'],
  ['Quarry Lane Systems', 'Software Engineer I', 'Rejected', 30, 'Full-stack work on an internal scheduling product. TypeScript, React, Postgres.', 'Generic rejection email after two weeks.'],
  ['Cobalt Logistics', 'Business Analyst', 'Applied', 3, 'Gather requirements from warehouse teams, map processes and write user stories for the routing system.', ''],
  ['Fernway Software', 'Solutions Engineer', 'Applied', 9, 'Run technical demos, scope integrations and support pilots with mid-size customers. Some travel.', 'Posting mentions sponsorship is possible for the right candidate.'],
  ['Lumen Civic Data', 'Research Data Analyst', 'Follow-up reply received', 19, 'Clean and link public datasets, build reproducible R/Python pipelines and write short briefs.', 'Hiring manager replied: wants two times for a call next week.'],
  ['Tidewater Technical College', 'Adjunct Instructor, Computer Science', 'Applied', 6, 'Teach intro programming and databases in the spring term. Master’s with 18 graduate hours in CS required.', 'Classes are evenings; start date mid-January.'],
  ['Brightwater Insurance', 'Associate Product Manager', 'Withdrawn', 28, 'Own a small part of the claims app: research, specs and working with engineering.', 'Withdrew after learning the role is on-site five days a week.'],
  ['Northwind Analytics', 'Analytics Engineer', 'Applied', 1, 'Model data in dbt, own data quality tests and help analysts with SQL performance.', ''],
  ['Pinecrest Medical Group', 'Healthcare Data Analyst', 'Applied', 0, 'Report on clinic throughput and quality measures; Epic Clarity experience preferred.', 'Applied through the company site.'],
];

const INDUSTRY: Seed[] = [
  ['Granite Peak Energy', 'Controls Engineer', 'To apply', null, 'Design and maintain control systems for solar and battery sites. SCADA, PLCs, some field work.', 'Found on a niche energy board. Few applicants so far.'],
  ['Sable Street Bank', 'Junior Data Engineer', 'In progress', null, 'Build batch pipelines on Spark, write data quality checks and support analysts.', 'Resume tailored; cover letter half done.'],
  ['Atlas Freight Co.', 'Operations Analyst', 'To apply', null, 'Analyse lane costs and on-time performance; Excel and SQL heavy.', ''],
  ['Wren & Co. Consulting', 'Technology Consultant', 'Skip', null, 'Client-facing ERP implementations, 80% travel.', 'Too much travel.'],
  ['Orchid Health Systems', 'Implementation Specialist', 'To apply', null, 'Configure clinic software for new customers, train staff and run go-lives.', 'Entry level, remote within the US.'],
  ['Bluefin Payments', 'QA Automation Engineer', 'Applied', 4, 'Write Playwright tests and keep the CI suite healthy.', 'Applied already; also in the Applied list.'],
];

const ACADEMIA: Seed[] = [
  ['Larkspur State University', 'Lecturer, Information Systems [Teaching]', 'To apply', null, 'Teach four courses a term in databases and systems analysis. Master’s required; PhD preferred.', 'Review starts Jan 10. Needs teaching statement and three references.'],
  ['Ridgeview Community College', 'Adjunct Faculty, Data Analytics [Teaching]', 'To apply', null, 'Evening and online sections of intro analytics. Master’s with 18 graduate hours in a related field.', 'Small college, quick hiring.'],
  ['Harrow Institute of Technology', 'Research Computing Facilitator [Research]', 'In progress', null, 'Help researchers use HPC and cloud, run workshops and write documentation.', 'Drafting cover letter.'],
  ['Westbrook University', 'Data Manager, School of Public Health [Research]', 'To apply', null, 'Manage study databases, write cleaning scripts and support grant reporting.', 'H-1B cap-exempt employer.'],
];

const FAVOURITES = new Set(['Meridian Labs', 'Kestrel Robotics']);

function seed(): Job[] {
  const today = new Date();
  const dateAgo = (n: number | null) => {
    if (n == null) return '';
    const d = new Date(today);
    d.setDate(d.getDate() - n);
    return toISO(d);
  };
  const jobs: Job[] = [];
  const build = (list: ListKind, rows: Seed[]) => {
    rows.forEach(([employer, role, status, ago, duties, notes], i) => {
      const appliedOn = dateAgo(ago);
      const ids = jobs.filter((j) => j.list === list).map((j) => j.id);
      const def = listDef(list);
      const id = def.idPrefix ? nextListId(ids, def.idPrefix) : nextAppliedId(ids, appliedOn);
      const slug = employer.toLowerCase().replace(/[^a-z]+/g, '-');
      jobs.push(
        withDerived({
          ...blank(list),
          key: jobKey(list, id),
          id,
          employer,
          role,
          favourite: FAVOURITES.has(employer),
          status,
          appliedOn,
          duties,
          notes,
          link: `https://jobs.example.com/${slug}/${1000 + i}`,
          emailUsed: list === 'applied' ? (i % 2 ? 'you@example.com' : 'you.work@example.com') : '',
          contact: i % 3 === 0 ? `Apply through ${slug.split('-')[0]}.example.com` : '',
          row: i + 2,
        }),
      );
    });
  };
  build('applied', APPLIED);
  build('industry', INDUSTRY);
  build('academia', ACADEMIA);
  return jobs;
}
