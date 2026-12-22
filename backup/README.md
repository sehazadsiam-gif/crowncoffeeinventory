# Nightly backup to Google Drive

Every night around **12:00 AM Dhaka time**, a Google Apps Script in the owner's Google account saves a folder to Google Drive:

```
Crown Coffee Staffs – Nightly Backups/
  2026-12-24_0003/
    data_2026-12-24_0003.zip   every database table as JSON (staff, payroll, attendance, roster, …)
    code_2026-12-24_0003.zip   the website's full source code from GitHub
    summary.txt                rows per table, and anything that failed
  _large-files/                big code files (the 41 MB threeui package), stored once per version
```

- The script runs on Google's servers, so it keeps working when ccadmin.online, the VPS or the owner's computer is off.
- Folders older than 30 days go to the Drive trash (`KEEP_DAYS` in the script).
- If a nightly run fails, Google emails the account owner.
- The `sessions` table (login tokens) is skipped on purpose.

## One-time setup (about 3 minutes)

1. Open https://script.google.com while signed in to the Google account that should hold the backups, then click **New project**.
2. Delete the sample code and paste in everything from `backup/google-drive-backup.gs`. Rename the project to "Crown Coffee Staffs backup" and press **Save**.
3. Click ⚙️ **Project Settings**, go to **Script Properties**, and click **Add script property**:
   - Property: `SUPABASE_SERVICE_KEY`
   - Value: the value of `SUPABASE_SERVICE_ROLE_KEY` from the site's `.env.local` (or from the Coolify environment variables)
4. Go back to **Editor** (`< >`), pick **setup** in the function menu at the top, and click **Run**. Google asks for permission to use Drive and to connect to outside services. Allow it.
   - If Google says the app isn't verified, click **Advanced** and then **Go to Crown Coffee Staffs backup**. It's your own script.
5. After about a minute, the first backup folder appears in Google Drive. The nightly schedule now shows under ⏰ **Triggers**.

The service key gives full database access. Keep it only in Script Properties, never in the code, because the GitHub repo is public.

## Restoring after a crash

1. Download the newest `data_….zip` from Drive and unzip it.
2. Recreate the database tables if they're gone. The schema SQL files are in `sql/`.
3. Run:
   ```bash
   SUPABASE_URL=https://supabase.ccadmin.online SUPABASE_SERVICE_ROLE_KEY=... node backup/restore-from-backup.mjs ./data_2026-12-24_0003
   ```
4. For the code, unzip `code_….zip` (or clone the GitHub repo), put the threeui package from `_large-files` back at the repo root as `designcodeio-threeui-1.2.0.tgz`, and deploy as usual.
