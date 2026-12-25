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

## Accounts

Anyone can sign up with a Google account. Signing in the first time is the registration.

1. Click **Sign up or sign in with Google** and allow the permissions.
2. Choose how to start:
   - **Create a new tracker sheet.** The app makes a spreadsheet in your Drive with the three tabs, the headers, the status dropdowns and the follow-up formulas.
   - **Use a sheet I already have.** Pick it in Google's file picker. The app reads the `Applications`, `Explore` and `Explore-academia` tabs and adds any that are missing. The first time, it also adds a **Job ID** column to the two Explore tabs (`EX-001`, `AC-001`, …), so every row can be matched reliably.
3. That's it. Sign in on another device and the same tracker opens: the app remembers your sheet in a small hidden settings file in your own Drive.

## Privacy

- There's no server and no database. The page talks to Google directly from your browser.
- The app asks only for Google's non-sensitive permissions: your name, email and picture; the Drive files you use with this app (the sheet it created or the one you picked, nothing else); and its own hidden settings file.
- This repository contains only code. Nobody's job data is in it.
- Full policy: [privacy.html](https://smasifhossain.github.io/job-application-tracker/privacy.html).

## Google Cloud setup (for maintainers)

Already done for the live app, in the Google Cloud project **Job Ledger**:

- **APIs:** Google Sheets API, Google Drive API, Google Picker API.
- **Google Auth Platform:** External audience. Scopes: `openid`, `userinfo.email`, `userinfo.profile`, `drive.file`, `drive.appdata`. All are non-sensitive, so no Google review is needed.
- **OAuth client** (Web application) with JavaScript origins `https://smasifhossain.github.io` and `http://localhost:5173`.
- **API key** for the file picker, limited to the Picker API and to `https://smasifhossain.github.io/*` and `http://localhost:5173/*`.

The Client ID, API key and project number are public by design (every visitor's browser gets them), so they're in [src/lib/config.ts](src/lib/config.ts). If you fork this, create your own and set `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_APP_ID` (the project number), as repository variables or in `.env.local`.

While the app's publishing status is **Testing**, only the test users listed under **Audience** can sign in. Publish it to **In production** to let anyone register.

## How the sync works

- **Columns are found by header name**, so you can reorder columns in the sheet. Keep the header names as they are.
- **Rows are found by Job ID** right before every write, so sorting or inserting rows in the sheet is safe.
- **Only the cells you changed are written.** If someone changed the same field in the sheet after you opened it, the app asks before overwriting it.
- **New rows go after the last row with data.** They reuse the sheet's own Follow-up due and Next action formulas, so a Dashboard tab built on them keeps working.
- **Sign-in lasts about an hour.** After that, the app shows a "Sign in again" button. It's one click.

## Local development

```powershell
npm install
npm run dev      # http://localhost:5173
npm test         # sync logic against a fake Google Sheet
npm run build
```

With **Try it with sample data**, the app runs on made-up data kept in your browser, with no Google account needed.

**Built with:** React, TypeScript and Vite. Google Identity Services for sign-in, Google Sheets API v4 for data, Google Drive API and Picker for choosing and remembering your sheet. Deployed by GitHub Actions to GitHub Pages.
