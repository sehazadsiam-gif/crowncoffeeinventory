#!/usr/bin/env node
/**
 * Put a nightly Google Drive backup back into a Supabase database.
 *
 *   1. Download data_YYYY-MM-DD_HHMM.zip from Drive and unzip it into a folder.
 *   2. Run (the database tables must already exist — same schema as the live site):
 *        SUPABASE_URL=https://supabase.ccadmin.online \
 *        SUPABASE_SERVICE_ROLE_KEY=... \
 *        node backup/restore-from-backup.mjs ./data_2026-12-24_0003            # every table
 *        node backup/restore-from-backup.mjs ./data_2026-12-24_0003 staff payroll_entries   # only these
 *
 * Rows are upserted (matched on primary key): existing rows are overwritten with the backup,
 * rows that are not in the backup are left alone. Tables that fail because they depend on
 * another table are retried after the others, up to 5 rounds.
 */
import fs from 'fs'
import path from 'path'

const [dir, ...only] = process.argv.slice(2)
const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!dir || !url || !key) {
  console.error('Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node backup/restore-from-backup.mjs <unzipped-folder> [table ...]')
  process.exit(1)
}

let pending = fs.readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .filter((t) => only.length === 0 || only.includes(t))

async function restoreTable(table) {
  const rows = JSON.parse(fs.readFileSync(path.join(dir, table + '.json'), 'utf8'))
  for (let i = 0; i < rows.length; i += 500) {
    const res = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify(rows.slice(i, i + 500))
    })
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)
  }
  return rows.length
}

for (let round = 1; round <= 5 && pending.length; round++) {
  const failed = []
  for (const table of pending) {
    try {
      const n = await restoreTable(table)
      console.log(`✓ ${table}: ${n} rows`)
    } catch (e) {
      failed.push(table)
      if (round === 5) console.log(`✗ ${table}: ${e.message}`)
    }
  }
  pending = failed
}
console.log(pending.length ? `\nNot restored: ${pending.join(', ')}` : '\nAll tables restored.')
