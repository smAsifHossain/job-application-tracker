# Job Ledger

A job application tracker that uses your own Google Sheet as its database.

**Live app:** https://smasifhossain.github.io/job-application-tracker/

- Add, edit and delete applications from any device: laptop, tablet or phone.
- **Two-way sync.** Changes made in the app are written to the sheet straight away. Changes made in the sheet show up in the app within about 30 seconds, or when you press Refresh.
- Three lists, one per sheet tab:
  - **Applied** (`Applications` tab)
  - **To apply · Industry** (`Explore` tab)
  - **To apply · Academia** (`Explore-academia` tab)
- **"Mark as applied"** copies a job from a To apply list into Applied, with today's date and a new Job ID.
- **Follow-up due** and **Next action** stay as formulas in the sheet. The app reads them and never overwrites them.

## Privacy

- There's no server. The page signs you in with Google and talks to the Google Sheets API directly from your browser.
- Only Google accounts that can already edit the sheet can see or change anything.
- This repository contains only code. Your job data stays in your sheet. The sheet link is saved in your browser, not in the code.

## Connect your Google Sheet

You only do this once. It takes about 10 minutes and is free.

### 1. Create a Google Cloud project and turn on the Sheets API

1. Open <https://console.cloud.google.com/> and sign in with the Google account that owns the sheet.
2. Open the project picker at the top and choose **New project**. Name it `Job Ledger`, then click **Create** and select the new project.
3. Go to **APIs & Services → Library**, search for **Google Sheets API**, and click **Enable**.

### 2. Set up the sign-in screen

1. Go to **APIs & Services → OAuth consent screen**. The newer console calls this **Google Auth Platform**. Click **Get started**.
2. **App name:** `Job Ledger`. **User support email:** your Gmail address. Click **Next**.
3. **Audience:** choose **External**. Click **Next**.
4. **Contact email:** your Gmail address. Agree to the policy, then click **Create**.
5. Open **Audience → Test users → Add users** and add every Gmail address you'll sign in with. Click **Save**.

Leave the app in **Testing** mode. When you sign in, Google will warn that it "hasn't verified this app". That's expected for a personal app: click **Continue**.

### 3. Create the Client ID

1. Go to **Clients**, or **Credentials → Create credentials → OAuth client ID**.
2. **Application type:** Web application. **Name:** `Job Ledger web`.
3. Under **Authorized JavaScript origins**, add both:
   - `https://smasifhossain.github.io`
   - `http://localhost:5173` (for local development)
4. Click **Create** and copy the **Client ID**. It ends in `.apps.googleusercontent.com`. It isn't a secret.

### 4. Give the Client ID to the app

**Recommended:** build the Client ID into the site, so no device ever asks for it.
1. In this repository, go to **Settings → Secrets and variables → Actions → Variables → New repository variable**.
2. Name it `GOOGLE_CLIENT_ID` and paste the Client ID as the value.
3. Go to **Actions → Deploy to GitHub Pages → Run workflow** to rebuild the site.

**Alternatively,** paste the Client ID into the app's setup screen. You'll need to do this once on each device.

### 5. Open the app

1. Paste your Google Sheet link and click **Connect and sign in with Google**.
2. The first time it loads, the app adds a **Job ID** column to the two Explore tabs (`EX-001`, `AC-001`, …), so every row can be matched reliably. Applications rows keep their existing IDs (`MM-DD-YYYY-N`).

## How the sync works

- **Columns are found by header name**, so you can reorder columns in the sheet. Keep the header names as they are.
- **Rows are found by Job ID** right before every write, so sorting or inserting rows in the sheet is safe.
- **Only the cells you changed are written.** If someone changed the same field in the sheet after you opened it, the app asks before overwriting it.
- **New rows go after the last row with data.** They reuse the sheet's own Follow-up due and Next action formulas, so the Dashboard tab keeps working.
- **Sign-in lasts about an hour.** After that, the app shows a "Sign in again" button. It's one click.

## Local development

```powershell
npm install
npm run dev      # http://localhost:5173
npm test         # sync logic against a fake Google Sheet
npm run build
```

To skip pasting the Client ID locally, copy `.env.example` to `.env.local` and fill it in. With **Try it with sample data**, the app runs on made-up data kept in your browser, with no Google account needed.

**Built with:** React, TypeScript and Vite. Google Identity Services for sign-in, Google Sheets API v4 for data. Deployed by GitHub Actions to GitHub Pages.
