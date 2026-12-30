# Job Ledger

A job application tracker that uses your own Google Sheet as its database. Sign up with a username and a password.

**Live app:** https://smasifhossain.github.io/job-application-tracker/

- Add, edit and delete applications from any device: laptop, tablet or phone.
- **Two-way sync.** Changes made in the app are written to the sheet straight away. Changes made in the sheet show up in the app within about 30 seconds, or when you press Refresh.
- Three lists, one per sheet tab:
  - **Applied** (`Applications` tab)
  - **To apply · Industry** (`Explore` tab)
  - **To apply · Academia** (`Explore-academia` tab)
- **"Mark as applied"** copies a job from a To apply list into Applied, with today’s date, a new Job ID and the email you applied with (it asks). Changing a To apply job’s status to Applied asks the same.
- **Every field is editable**, including the star, the Drive folder link behind the Job ID, and Follow-up due and Next action. Those two come from the sheet’s formulas; type over one and it stays as typed, or choose "Use the formula" to put the formula back.
- **A separate PhD tracker.** Switch between Jobs and PhD at the top. PhD positions live in their own sheet (any tab with ID, Institution, Position, Application Status and Deadline columns; other tabs such as a dashboard are left alone), with their own list, filters by country, priority and deadline, details panel and dashboard.
- **A team feed for your agents.** The Agents tab gives each AI agent its own key and a block of instructions. Before a job, outreach or academic task an agent checks a one-line flag and reads the feed only when someone else wrote since it last read. After the task it posts one short line, which is added to its own last message if nobody wrote in between. Your messages are marked as orders. Messages are kept in the app's database, not in your sheets.
- **Favourites.** Star an application in the app and the Favourite checkbox is ticked in the sheet, and the other way round. Filter any list to show only favourites. Sheets without the column get it the first time you star something.
- **Follow-up due** and **Next action** stay as formulas in the sheet. The app reads them and never overwrites them.
- **Dashboard** with every count (applied, followed up, follow-ups due, awaiting reply, response rate, interviewing, offers, rejected, to apply), applications per month, how far applications got, and a GitHub-style activity grid of the days you applied, by year or by month. Click a number to see those applications.

## Accounts

Anyone can sign up with a username and a password. No email needed.

1. Click **Sign up free** and pick a username and a password (8+ characters). Your name is optional.
2. Connect your sheet:
   - Open a sheet: a new blank one (<https://sheets.new>) or the one you already keep.
   - Click **Share** and add Job Ledger's robot address as an **Editor**:
     `job-ledger-robot@job-ledger-518803.iam.gserviceaccount.com`
   - Paste the sheet's link into Job Ledger and click **Connect**. It adds any missing `Applications`, `Explore` and `Explore-academia` tabs. The first time, it also adds a **Job ID** column to the two Explore tabs (`EX-001`, `AC-001`, …).
3. Log in on any device and the same tracker opens.

## Privacy

- Your applications stay in your Google Sheet. Job Ledger keeps no copy.
- The server stores your username, your name, a salted hash of your password (PBKDF2-SHA256), and which sheet is yours.
- After 10 wrong passwords in a row, the account locks for 15 minutes.
- There's no email, so a forgotten password can't be reset by email. You can change your password from the account menu while logged in.
- The robot account can open only sheets that people share with it, and each account can open only the one sheet it connected. A sheet can belong to only one account.
- This repository contains only code. Nobody's job data or keys are in it.
- Full policy: [privacy.html](https://smasifhossain.github.io/job-application-tracker/privacy.html).

## How it's built

```
Browser (GitHub Pages)  →  Supabase Edge Function "sheets"  →  Google Sheets API, as the robot account
                              (accounts + sessions in Postgres)
```

- **Supabase** (free plan) runs one small server function, [supabase/functions/sheets/index.ts](supabase/functions/sheets/index.ts), and its Postgres database. The function creates its tables (`job_ledger.users`, `sessions`, `trackers`) on first use, in a schema the public database API doesn't expose.
- **Google Cloud** project **Job Ledger** has the Sheets API turned on and a service account, `job-ledger-robot`. Its JSON key is stored only as a Supabase secret.

## Setup (for maintainers)

1. **Supabase project.** Create one at <https://supabase.com> (free). No Auth settings are needed: Job Ledger doesn't use Supabase Auth.
2. **Robot key.** In Google Cloud → IAM & Admin → Service accounts → `job-ledger-robot` → Keys → Add key → JSON. In Supabase → Edge Functions → Secrets, add `GOOGLE_SERVICE_ACCOUNT` and paste the whole JSON file as the value. Then delete the downloaded file.
3. **Deploy the function:**
   ```powershell
   npx supabase login
   npx supabase functions deploy sheets --no-verify-jwt --project-ref <your-project-ref>
   ```
4. **Point the site at Supabase.** Put the project URL (`https://<ref>.supabase.co`) in [src/lib/config.ts](src/lib/config.ts), or in the repository variable `SUPABASE_URL`. It isn't a secret.

Free plan projects pause after a week with no visits; open the Supabase dashboard to wake one.

## How the sync works

- **Columns are found by header name**, so you can reorder columns in the sheet. Keep the header names as they are.
- **Rows are found by Job ID** right before every write, so sorting or inserting rows in the sheet is safe.
- **Only the cells you changed are written.** If someone changed the same field in the sheet after you opened it, the app asks before overwriting it.
- **New rows go after the last row with data.** They reuse the sheet's own Follow-up due and Next action formulas, so a Dashboard tab built on them keeps working.
- **You stay logged in.** Sessions renew themselves.

## Local development

```powershell
npm install
npm run dev      # http://localhost:5173
npm test         # sync logic against a fake Google Sheet
npm run build
```

With **Try it with sample data**, the app runs on made-up data kept in your browser, with no Google account needed.

**Built with:** React, TypeScript and Vite. Supabase for accounts and the server function, Google Sheets API v4 for data. Deployed by GitHub Actions to GitHub Pages.
