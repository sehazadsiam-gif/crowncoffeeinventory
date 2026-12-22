/**
 * Crown Coffee Staffs — nightly backup to Google Drive (Google Apps Script)
 *
 * Every night around 12:00 AM (Dhaka) this saves into your Google Drive:
 *   Crown Coffee Staffs – Nightly Backups / 2026-12-24_0003 /
 *       data_2026-12-24_0003.zip   ← every database table as JSON (staff, payroll, attendance, roster, …)
 *       code_2026-12-24_0003.zip   ← the website's full source code from GitHub
 *       summary.txt                ← row count per table
 * Backups older than KEEP_DAYS are moved to the Drive trash.
 *
 * It runs on Google's servers, so it keeps working when the website, the server or your computer is off.
 * Setup: see backup/README.md. The Supabase key is kept in Script Properties, never in this code.
 */

const SUPABASE_URL = 'https://supabase.ccadmin.online'
const GITHUB_REPO = 'sehazadsiam-gif/crowncoffeeinventory'
const GITHUB_BRANCH = 'main'
const FOLDER_NAME = 'Crown Coffee Staffs – Nightly Backups'
const KEEP_DAYS = 30
const SKIP_TABLES = ['sessions'] // login tokens: useless after a restore and risky to keep
const LARGE_FILE_BYTES = 10 * 1024 * 1024 // bigger code files are stored once in "_large-files"
const TZ = 'Asia/Dhaka'

/** Run this ONCE from the editor: installs the nightly 12 AM schedule and makes the first backup. */
function setup() {
  getKey_() // fails early with a clear message if the key is missing
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'runBackup')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('runBackup').timeBased().everyDays(1).atHour(0).nearMinute(0).inTimezone(TZ).create()
  runBackup()
}

function runBackup() {
  const started = new Date()
  const stamp = Utilities.formatDate(started, TZ, 'yyyy-MM-dd_HHmm')
  const root = getOrCreateFolder_(DriveApp.getRootFolder(), FOLDER_NAME)
  const day = root.createFolder(stamp)
  const lines = ['Crown Coffee Staffs backup ' + stamp + ' (Dhaka time)', '']

  // 1. Database
  const data = backupDatabase_()
  day.createFile(Utilities.zip(data.blobs, 'data_' + stamp + '.zip'))
  lines.push('DATABASE: ' + data.tables + ' tables, ' + data.rows + ' rows')
  lines.push.apply(lines, data.counts)
  if (data.errors.length) lines.push('', 'TABLES THAT FAILED:', data.errors.join('\n'))

  // 2. Code (a failure here must not lose the database backup above)
  try {
    const code = backupCode_(root)
    day.createFile(Utilities.zip(code.blobs, 'code_' + stamp + '.zip'))
    lines.push('', 'CODE: commit ' + code.commit + ', ' + code.files + ' files')
    if (code.large.length) lines.push('Large files kept once in "_large-files": ' + code.large.join(', '))
  } catch (e) {
    // GitHub sometimes rate-limits Google's shared servers: fall back to the ready-made zip (under 50 MB)
    try {
      const zip = UrlFetchApp.fetch('https://codeload.github.com/' + GITHUB_REPO + '/zip/refs/heads/' + GITHUB_BRANCH).getBlob()
      day.createFile(zip.setName('code_' + stamp + '.zip'))
      lines.push('', 'CODE: full zip from GitHub (' + Math.round(zip.getBytes().length / 1048576) + ' MB)')
    } catch (e2) {
      lines.push('', 'CODE BACKUP FAILED: ' + e.message + ' / ' + e2.message)
    }
  }

  lines.push('', 'Took ' + Math.round((new Date() - started) / 1000) + ' s')
  day.createFile('summary.txt', lines.join('\n'), MimeType.PLAIN_TEXT)
  deleteOldBackups_(root)

  // Apps Script emails you automatically when a scheduled run throws.
  if (data.errors.length) throw new Error('Backup saved, but some tables failed: ' + data.errors.join(', '))
}

function backupDatabase_() {
  const key = getKey_()
  const headers = { apikey: key, Authorization: 'Bearer ' + key }
  const specRes = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/', {
    headers: Object.assign({ Accept: 'application/openapi+json' }, headers),
    muteHttpExceptions: true
  })
  if (specRes.getResponseCode() !== 200) {
    throw new Error('Could not reach the database (' + specRes.getResponseCode() + '): ' + specRes.getContentText().slice(0, 200))
  }
  const tables = Object.keys(JSON.parse(specRes.getContentText()).definitions || {})
    .filter((t) => SKIP_TABLES.indexOf(t) === -1)
    .sort()

  const out = { blobs: [], counts: [], errors: [], rows: 0, tables: 0 }
  const page = (table, offset) => ({
    url: SUPABASE_URL + '/rest/v1/' + encodeURIComponent(table) + '?select=*',
    headers: Object.assign({ 'Range-Unit': 'items', Range: offset + '-' + (offset + 999) }, headers),
    muteHttpExceptions: true
  })
  const ok = (res) => res.getResponseCode() === 200 || res.getResponseCode() === 206

  // First 1000 rows of 20 tables at a time, in parallel; then any remaining pages one by one
  for (let i = 0; i < tables.length; i += 20) {
    const batch = tables.slice(i, i + 20)
    UrlFetchApp.fetchAll(batch.map((t) => page(t, 0))).forEach((res, j) => {
      const table = batch[j]
      if (!ok(res)) return out.errors.push(table + ' (' + res.getResponseCode() + ')')
      let rows = JSON.parse(res.getContentText())
      let last = rows.length
      while (last === 1000) {
        const more = UrlFetchApp.fetch(page(table, rows.length).url, page(table, rows.length))
        if (!ok(more)) return out.errors.push(table + ' (' + more.getResponseCode() + ')')
        const next = JSON.parse(more.getContentText())
        rows = rows.concat(next)
        last = next.length
      }
      out.blobs.push(Utilities.newBlob(JSON.stringify(rows), 'application/json', table + '.json'))
      out.counts.push('  ' + table + ': ' + rows.length)
      out.rows += rows.length
      out.tables++
    })
  }
  return out
}

function backupCode_(root) {
  const api = 'https://api.github.com/repos/' + GITHUB_REPO
  const commit = JSON.parse(UrlFetchApp.fetch(api + '/commits/' + GITHUB_BRANCH).getContentText()).sha
  const tree = JSON.parse(UrlFetchApp.fetch(api + '/git/trees/' + commit + '?recursive=1').getContentText()).tree
  const files = tree.filter((f) => f.type === 'blob')
  const small = files.filter((f) => f.size <= LARGE_FILE_BYTES)
  const large = files.filter((f) => f.size > LARGE_FILE_BYTES)
  const raw = (path) => 'https://raw.githubusercontent.com/' + GITHUB_REPO + '/' + commit + '/' + path.split('/').map(encodeURIComponent).join('/')

  const blobs = []
  for (let i = 0; i < small.length; i += 40) {
    const batch = small.slice(i, i + 40)
    const responses = UrlFetchApp.fetchAll(batch.map((f) => ({ url: raw(f.path), muteHttpExceptions: true })))
    responses.forEach((res, j) => {
      if (res.getResponseCode() !== 200) throw new Error('Could not download ' + batch[j].path + ' (' + res.getResponseCode() + ')')
      blobs.push(res.getBlob().setName(batch[j].path))
    })
  }

  // Large files: store each version once (named by its git hash) and list it in the zip.
  const largeFolder = getOrCreateFolder_(root, '_large-files')
  const largeNames = []
  large.forEach((f) => {
    const name = f.sha.slice(0, 12) + '__' + f.path.replace(/\//g, '__')
    if (!largeFolder.getFilesByName(name).hasNext()) {
      largeFolder.createFile(UrlFetchApp.fetch(raw(f.path)).getBlob().setName(name))
    }
    largeNames.push(f.path)
    blobs.push(Utilities.newBlob('Stored in Drive: ' + FOLDER_NAME + '/_large-files/' + name + '\n', 'text/plain', f.path + '.WHERE-IS-IT.txt'))
  })

  return { blobs: blobs, commit: commit.slice(0, 7), files: files.length, large: largeNames }
}

function deleteOldBackups_(root) {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 3600 * 1000)
  const folders = root.getFolders()
  while (folders.hasNext()) {
    const f = folders.next()
    if (/^\d{4}-\d{2}-\d{2}_\d{4}$/.test(f.getName()) && f.getDateCreated() < cutoff) f.setTrashed(true)
  }
}

function getKey_() {
  const key = PropertiesService.getScriptProperties().getProperty('SUPABASE_SERVICE_KEY')
  if (!key) throw new Error('Add the Script Property SUPABASE_SERVICE_KEY first (Project Settings → Script Properties).')
  return key
}

function getOrCreateFolder_(parent, name) {
  const it = parent.getFoldersByName(name)
  return it.hasNext() ? it.next() : parent.createFolder(name)
}
