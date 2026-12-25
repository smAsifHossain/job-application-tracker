# Job Ledger

A job application tracker that uses your own Google Sheet as its database. Sign up with email and a password.

**Live app:** https://smasifhossain.github.io/job-application-tracker/

- Add, edit and delete applications from any device: laptop, tablet or phone.
- **Two-way sync.** Changes made in the app are written to the sheet straight away. Changes made in the sheet show up in the app within about 30 seconds, or when you press Refresh.
- Three lists, one per sheet tab:
  - **Applied** (`Applications` tab)
  - **To apply · Industry** (`Explore` tab)
  - **To apply · Academia** (`Explore-academia` tab)
- **"Mark as applied"** copies a job from a To apply list into Applied, with today's date and a new Job ID.
- **Follow-up due** and **Next action** stay as formulas in the sheet. The app reads them and never overwrites them.

## Accounts

Anyone can sign up with an email address and a password.

1. Click **Sign up free**, enter your name, email and a password (8+ characters).
2. Connect your sheet:
   - Open a sheet: a new blank one (<https://sheets.new>) or the one you already keep.
   - Click **Share** and add Job Ledger's robot address as an **Editor**:
     `job-ledger-robot@job-ledger-518803.iam.gserviceaccount.com`
   - Paste the sheet's link into Job Ledger and click **Connect**. It adds any missing `Applications`, `Explore` and `Explore-academia` tabs. The first time, it also adds a **Job ID** column to the two Explore tabs (`EX-001`, `AC-001`, …).
3. Log in on any device and the same tracker opens.

## Privacy

- Your applications stay in your Google Sheet. Job Ledger keeps no copy.
- The server stores your name, email, hashed password, and which sheet is yours.
- The robot account can open only sheets that people share with it, and each account can open only the one sheet it connected. A sheet can belong to only one account.
- This repository contains only code. Nobody's job data or keys are in it.
- Full policy: [privacy.html](https://smasifhossain.github.io/job-application-tracker/privacy.html).

## How it's built

```
Browser (GitHub Pages)  →  Supabase Auth (email + password)
                        →  Supabase Edge Function "sheets"  →  Google Sheets API, as the robot account
```

- **Supabase** (free plan) runs the accounts and one small server function, [supabase/functions/sheets/index.ts](supabase/functions/sheets/index.ts). It keeps one table, `trackers` (user → sheet), created automatically on first use.
- **Google Cloud** project **Job Ledger** has the Sheets API turned on and a service account, `job-ledger-robot`. Its JSON key is stored only as a Supabase secret.

## Setup (for maintainers)

1. **Supabase project.** Create one at <https://supabase.com> (free). Under **Authentication → Sign In / Providers → Email**, keep Email on and turn **Confirm email** off. Under **Authentication → URL Configuration**, set the Site URL to `https://smasifhossain.github.io/job-application-tracker/` and add it to the Redirect URLs.
2. **Robot key.** In Google Cloud → IAM & Admin → Service accounts → `job-ledger-robot` → Keys → Add key → JSON. In Supabase → Edge Functions → Secrets, add `GOOGLE_SERVICE_ACCOUNT` and paste the whole JSON file as the value. Then delete the downloaded file.
3. **Deploy the function:**
   ```powershell
   npx supabase login
   npx supabase functions deploy sheets --project-ref <your-project-ref>
   ```
4. **Point the site at Supabase.** The project URL and the public anon key go in [src/lib/config.ts](src/lib/config.ts), or in the repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Both are public by design.

Supabase's built-in email sender only delivers to the project's own team, a few emails an hour. That's why email confirmation is off and "Forgot password?" only works for the team, until you add your own SMTP server under **Authentication → Emails → SMTP Settings**. Free plan projects pause after a week with no visits; open the dashboard to wake one.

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
