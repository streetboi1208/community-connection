'use strict';
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');

async function migrate() {
  await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  // Team Hub tables live in their own file.
  await pool.query(fs.readFileSync(path.join(__dirname, 'hub-schema.sql'), 'utf8'));
  // Keep the allowed-roles list current on databases created before a role was added.
  await pool.query(`ALTER TABLE employees DROP CONSTRAINT IF EXISTS roles_valid`);
  await pool.query(`ALTER TABLE employees ADD CONSTRAINT roles_valid CHECK (roles <@ ARRAY['admin','mkt','comp','ccm','mkta','it']::text[])`);
  // Profile check-in: manager name, last confirmation, and employee change requests reviewed by an admin.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS manager_name text`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS info_confirmed_at timestamptz`);
  await pool.query(`CREATE TABLE IF NOT EXISTS profile_requests (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    branch_id int REFERENCES branches(id),
    department_id int REFERENCES departments(id),
    title text,
    manager_name text,
    note text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    decided_by int REFERENCES employees(id),
    decided_at timestamptz,
    decision_note text,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS profile_requests_one_pending ON profile_requests(employee_id) WHERE status='pending'`);
  // CRA service questions, board seats, and shift waitlists.
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS cra_lmi boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS cra_finance boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS cra_lmi boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS cra_finance boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE signups ADD COLUMN IF NOT EXISTS from_waitlist boolean NOT NULL DEFAULT false`);
  await pool.query(`CREATE TABLE IF NOT EXISTS waitlist (
    id serial PRIMARY KEY,
    shift_id int NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id),
    shirt_size text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (shift_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS board_seats (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    org_name text NOT NULL,
    title text NOT NULL,
    is_current boolean NOT NULL DEFAULT true,
    start_date date NOT NULL,
    end_date date,
    description text NOT NULL DEFAULT '',
    cra_lmi boolean NOT NULL DEFAULT false,
    cra_finance boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    decided_by int REFERENCES employees(id),
    decided_at timestamptz,
    decision_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  // Report builder: Culture Committee flag, friends-and-family (guest) records, and saved reports.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS culture_committee boolean NOT NULL DEFAULT false`);
  await pool.query(`CREATE TABLE IF NOT EXISTS guest_hours (
    id serial PRIMARY KEY,
    host_ids int[] NOT NULL DEFAULT '{}',
    guest_code text NOT NULL,
    date date NOT NULL,
    minutes int NOT NULL DEFAULT 0 CHECK (minutes >= 0 AND minutes <= 24*60),
    otype text NOT NULL CHECK (otype IN ('community','bank','other')),
    org_name text,
    details text,
    import_key text UNIQUE)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS guest_hours_date_idx ON guest_hours(date)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS saved_reports (
    id serial PRIMARY KEY,
    name text NOT NULL,
    params jsonb NOT NULL,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  // Guests at sign-up: named family or friends an employee brings. Each takes a spot on the shift.
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS max_guests int NOT NULL DEFAULT 4`);
  await pool.query(`ALTER TABLE signups ADD COLUMN IF NOT EXISTS guests jsonb NOT NULL DEFAULT '[]'`);
  await pool.query(`ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS guests jsonb NOT NULL DEFAULT '[]'`);
  // Game library: one row per finished game, so people see their best score this week.
  await pool.query(`CREATE TABLE IF NOT EXISTS game_plays (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    game text NOT NULL,
    week text NOT NULL,
    score int NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 1000),
    played_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS game_plays_week_idx ON game_plays(week, game)`);
  // Real-data import tools (Eddie, Dec 8 2026): work email for matching, old IDs (Galaxy placeholders),
  // import batches (so a history or photo import can be undone), event photo albums and profile photos.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS work_email text`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS employees_work_email ON employees(lower(work_email)) WHERE work_email IS NOT NULL`);
  await pool.query(`CREATE TABLE IF NOT EXISTS emp_aliases (
    alias text PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS import_batches (
    id serial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('roster','history','photos','profile_photos','sample_clear')),
    file_name text,
    summary jsonb NOT NULL DEFAULT '{}',
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    undone_at timestamptz,
    undone_by int REFERENCES employees(id))`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS import_key text`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS hours_import_key ON hours(import_key) WHERE import_key IS NOT NULL`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS import_batch int REFERENCES import_batches(id)`);
  await pool.query(`ALTER TABLE guest_hours ADD COLUMN IF NOT EXISTS import_batch int REFERENCES import_batches(id)`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS import_batch int REFERENCES import_batches(id)`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS sample boolean NOT NULL DEFAULT false`);
  // The six events db/seed.js creates are sample data.
  await pool.query(`UPDATE opportunities SET sample=true WHERE NOT sample AND created_by IS NULL AND import_batch IS NULL AND title = ANY($1::text[])`,
    [['Mobile Food Pantry', 'Holiday Meal Delivery', 'Homebuying class for first-time buyers', 'Produce sort', 'Reading buddies', 'Christmas Parade Float Build']]);
  await pool.query(`CREATE TABLE IF NOT EXISTS photo_albums (
    id serial PRIMARY KEY,
    title text NOT NULL,
    event_date date,
    market_id int REFERENCES markets(id),
    opp_id int REFERENCES opportunities(id) ON DELETE SET NULL,
    source text,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    releases_confirmed_by int REFERENCES employees(id),
    releases_confirmed_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS photo_albums_source ON photo_albums(lower(source)) WHERE source IS NOT NULL`);
  await pool.query(`CREATE TABLE IF NOT EXISTS photos (
    id serial PRIMARY KEY,
    album_id int NOT NULL REFERENCES photo_albums(id) ON DELETE CASCADE,
    sha text NOT NULL,
    file_name text,
    taken_on date,
    width int, height int,
    full_jpg bytea NOT NULL,
    thumb_jpg bytea NOT NULL,
    bytes int NOT NULL,
    sort int NOT NULL DEFAULT 0,
    import_batch int REFERENCES import_batches(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (album_id, sha))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS profile_photos (
    employee_id int PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    sha text NOT NULL,
    jpg bytea NOT NULL,
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  // Data protection (Eddie, Dec 12 2026): contact details encrypted at rest with keyed-hash lookups,
  // two-step sign-in for admin roles, and security alerts. See src/pii.js, src/totp.js, src/security.js.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS work_email_hash text`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS phone_hash text`);
  await pool.query(`DROP INDEX IF EXISTS employees_work_email`); // matched on plain text; ciphertext is different every time
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS totp_secret text`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS totp_pending text`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS totp_enabled_at timestamptz`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS totp_last_step bigint`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS totp_recovery text[] NOT NULL DEFAULT '{}'`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS mfa_failed int NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS mfa_ok boolean NOT NULL DEFAULT false`);
  await pool.query(`CREATE TABLE IF NOT EXISTS security_alerts (
    id bigserial PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    kind text NOT NULL,
    message text NOT NULL,
    detail jsonb NOT NULL DEFAULT '{}',
    seen_by int REFERENCES employees(id),
    seen_at timestamptz)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS security_alerts_at_idx ON security_alerts(at DESC)`);
  // Keep only what's needed: expired sessions (with their network address and browser) are removed.
  await pool.query(`DELETE FROM sessions WHERE expires_at < now() - interval '1 day'`);
  await require('../src/pii').protectStoredData(pool);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS employees_work_email_hash ON employees(work_email_hash) WHERE work_email_hash IS NOT NULL`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('featured_game', '"auto"') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('profile_check_months', '12') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO markets (name) VALUES ('Permian Basin'),('Lubbock'),('Dallas') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('impact_rate', '34.99') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('helpdesk_email', '"ticket@cnbtx.com"') ON CONFLICT DO NOTHING`);
}

if (require.main === module) {
  migrate().then(() => { console.log('Database is ready.'); return pool.end(); })
    .catch(e => { console.error(e); process.exit(1); });
}
module.exports = { migrate };
