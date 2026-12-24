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
  const migDir = path.join(BACKEND, 'prisma/migrations/20261224_add_interview_form_jsonb');
  const sqlFile = direction === 'down' ? path.join(migDir, 'down.sql') : path.join(migDir, 'migration.sql');
  await c.query(fs.readFileSync(sqlFile, 'utf8'));
  const col = await c.query("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='interviews' AND column_name='interview_form'");
  console.log(`Migration ${direction.toUpperCase()} complete. interview_form column:`, col.rows);
  await c.end();
}

main().catch(e => { console.error(e); process.exit(1); });
