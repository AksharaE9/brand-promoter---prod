'use strict';
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const br = createRequire(path.join(BACKEND, 'package.json'));
br('dotenv').config({ path: path.join(BACKEND, '.env') });
const { Client } = br('pg');

const direction = process.argv.includes('--down') ? 'down' : 'up';

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const migDir = path.join(BACKEND, 'prisma/migrations/20261223_add_interview_import_batches');
  const sqlFile = direction === 'down' ? path.join(migDir, 'down.sql') : path.join(migDir, 'migration.sql');
  const sql = fs.readFileSync(sqlFile, 'utf8');
  await c.query(sql);
  console.log(`Migration ${direction.toUpperCase()} executed cleanly.`);
  const tables = await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN ('import_batches','import_rows') ORDER BY tablename");
  console.log('Tables:', tables.rows);
  const col = await c.query("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='interviews' AND column_name='import_key'");
  console.log('interviews.import_key:', col.rows);
  const idx = await c.query("SELECT indexname, indexdef FROM pg_indexes WHERE tablename='interviews' AND indexname='idx_interviews_import_key_unique'");
  console.log('Partial unique index:', idx.rows);
  await c.end();
}

main().catch(e => { console.error(e); process.exit(1); });
