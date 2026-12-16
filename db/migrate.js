'use strict';
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');

async function migrate() {
  await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  // Team Hub tables live in their own file.
  await pool.query(fs.readFileSync(path.join(__dirname, 'hub-schema.sql'), 'utf8'));
  // Team Hub surveys.
  await pool.query(fs.readFileSync(path.join(__dirname, 'survey-schema.sql'), 'utf8'));
  // Keep the allowed-roles list current on databases created before a role was added.
  await pool.query(`ALTER TABLE employees DROP CONSTRAINT IF EXISTS roles_valid`);
  await pool.query(`ALTER TABLE employees ADD CONSTRAINT roles_valid CHECK (roles <@ ARRAY['admin','mkt','comp','ccm','mkta','it']::text[])`);
  // Profile check-in: manager name, last confirmation, and employee change requests reviewed by an admin.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS manager_name text`);
  // Headquarters floor (HR's file, Dec 15 2026; shirt-order labels add it too).
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS floor text`);
  // Short-lived photo upload keys (Admin Desk > Event photos): let a script on an admin's own computer send
  // resized event photos without a browser session. Hashed, 4-hour expiry, photo-import calls only (Dec 15 2026).
  await pool.query(`CREATE TABLE IF NOT EXISTS photo_upload_keys (
    key_hash text PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz)`);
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
  // Officer level from HR (EVP, SVP, VP, AVP, Banking officer...); officer stays the yes/no flag.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS officer_title text`);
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
  // Text messages through Twilio (Dec 12 2026): message log (also holds texts waiting out quiet hours),
  // opt-outs by phone (STOP replies), and inbound replies.
  await pool.query(`CREATE TABLE IF NOT EXISTS sms_messages (
    id bigserial PRIMARY KEY,
    employee_id int REFERENCES employees(id) ON DELETE SET NULL,
    to_last4 text,
    body text NOT NULL,
    kind text NOT NULL DEFAULT 'general',
    dedupe_key text,
    status text NOT NULL CHECK (status IN ('queued','sending','logged','sent','delivered','undelivered','failed','skipped')),
    reason text,
    provider text,
    provider_id text,
    error_code text,
    send_after timestamptz,
    urgent boolean NOT NULL DEFAULT false,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS sms_messages_dedupe ON sms_messages(dedupe_key) WHERE dedupe_key IS NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS sms_messages_queued ON sms_messages(send_after) WHERE status='queued'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS sms_messages_pid ON sms_messages(provider, provider_id) WHERE provider_id IS NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS sms_messages_emp ON sms_messages(employee_id, created_at)`);
  // Opt-outs: keyed hash for lookups, number encrypted (never plain text). See src/pii.js.
  // Mass texts (to everyone, a market, or everyone signed up for an opportunity): one row per send, results tallied.
  await pool.query(`CREATE TABLE IF NOT EXISTS sms_broadcasts (
    id serial PRIMARY KEY,
    audience jsonb NOT NULL,
    label text NOT NULL DEFAULT '',
    body text NOT NULL,
    urgent boolean NOT NULL DEFAULT false,
    total int NOT NULL DEFAULT 0,
    results jsonb NOT NULL DEFAULT '{}',
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS sms_optouts (
    phone_hash text PRIMARY KEY,
    phone_enc text NOT NULL,
    source text NOT NULL,
    opted_out_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS sms_inbound (
    id bigserial PRIMARY KEY,
    from_last4 text,
    employee_id int REFERENCES employees(id) ON DELETE SET NULL,
    keyword text,
    body text,
    received_at timestamptz NOT NULL DEFAULT now())`);
  for (const [k, v] of Object.entries(require('../src/sms').DEFAULTS)) {
    await pool.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [k, JSON.stringify(v)]);
  }
  // Content library (Dec 12 2026): what games draw from. See src/content.js for the rules.
  await pool.query(`CREATE TABLE IF NOT EXISTS content_items (
    id serial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('question','word','category_set','fact','photo_set')),
    key text NOT NULL,
    title text NOT NULL,
    data jsonb NOT NULL DEFAULT '{}',
    topic text NOT NULL,
    market_id int REFERENCES markets(id),
    source text,
    owner text,
    needs_compliance boolean NOT NULL DEFAULT false,
    reviewed_by int REFERENCES employees(id),
    reviewed_at timestamptz,
    review_note text,
    review_date date,
    expires_on date,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
    consent_by int REFERENCES employees(id),
    consent_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (kind, key))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS content_items_kind_idx ON content_items(kind, status)`);
  // "This month's priority": featured items everyone sees first (Product of the Month, a campaign).
  await pool.query(`ALTER TABLE content_items ADD COLUMN IF NOT EXISTS featured boolean NOT NULL DEFAULT false`);
  // Personal rotation: what each person has seen, and today's puzzle for each daily game.
  await pool.query(`CREATE TABLE IF NOT EXISTS content_seen (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    ref text NOT NULL,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, ref))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS puzzle_assign (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    game text NOT NULL,
    day date NOT NULL,
    seq int NOT NULL,
    ref text NOT NULL,
    PRIMARY KEY (employee_id, game, day))`);
  // The 601: CNB information library (admin only). Seeded once from data/the601.md.
  await pool.query(`CREATE TABLE IF NOT EXISTS the601_items (
    id serial PRIMARY KEY,
    section text NOT NULL,
    title text NOT NULL,
    body text NOT NULL DEFAULT '',
    kind text NOT NULL DEFAULT 'fact' CHECK (kind IN ('fact','branch','source')),
    changes_often boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','unsettled','retired')),
    internal boolean NOT NULL DEFAULT false,
    note text,
    sort int NOT NULL DEFAULT 0,
    last_checked date NOT NULL DEFAULT CURRENT_DATE,
    checked_by int REFERENCES employees(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (section, title))`);
  // Knowledge games (Dec 12 2026): Who to Call scenarios, match sets (Name That Branch, Product Match), timelines.
  await pool.query(`ALTER TABLE content_items DROP CONSTRAINT IF EXISTS content_items_kind_check`);
  await pool.query(`ALTER TABLE content_items ADD CONSTRAINT content_items_kind_check CHECK (kind IN ('question','word','category_set','fact','photo_set','scenario','match_set','timeline'))`);
  await pool.query(`ALTER TABLE content_items ADD COLUMN IF NOT EXISTS the601_id int REFERENCES the601_items(id) ON DELETE SET NULL`);
  await require('../src/the601').seed(pool);
  // Ledger tips (Eddie, Dec 13 2026): extra detail and the right kind of thank-you Ledger adds when it answers from an item.
  // Written by 601 editors; Ledger uses a tip only after Compliance (or an Administrator other than the writer) approves it.
  await pool.query(`ALTER TABLE the601_items ADD COLUMN IF NOT EXISTS ledger_tip text`);
  await pool.query(`ALTER TABLE the601_items ADD COLUMN IF NOT EXISTS ledger_tip_status text CHECK (ledger_tip_status IN ('pending','approved'))`);
  await pool.query(`ALTER TABLE the601_items ADD COLUMN IF NOT EXISTS ledger_tip_by int REFERENCES employees(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE the601_items ADD COLUMN IF NOT EXISTS ledger_tip_at timestamptz`);
  await pool.query(`ALTER TABLE the601_items ADD COLUMN IF NOT EXISTS ledger_tip_ok_by int REFERENCES employees(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE the601_items ADD COLUMN IF NOT EXISTS ledger_tip_ok_at timestamptz`);
  // One-time draft from Eddie's Dec 13 note. Pending: the hours still need confirming before Compliance approves.
  if (!(await pool.query(`SELECT 1 FROM settings WHERE key='seed_tip_customer_service'`)).rowCount) {
    await pool.query(`UPDATE the601_items SET ledger_tip=$1, ledger_tip_status='pending', ledger_tip_at=now()
      WHERE section='Contact' AND title='Customer service' AND ledger_tip IS NULL`,
    ['Thank them for taking care of our customers. The customer service center is available 24/7, except Thanksgiving Day and Christmas Day. An after-hours call center handles most calls outside business hours.']);
    await pool.query(`INSERT INTO settings (key, value) VALUES ('seed_tip_customer_service', 'true') ON CONFLICT DO NOTHING`);
  }
  await require('../src/the601-games').seed(pool);
  // Daily puzzles: one counted play per person per day.
  await pool.query(`ALTER TABLE game_plays ADD COLUMN IF NOT EXISTS day date`);
  await pool.query(`CREATE INDEX IF NOT EXISTS game_plays_day_idx ON game_plays(day, game) WHERE day IS NOT NULL`);
  // Points (Dec 2026): start/end times on uploaded hours split work vs after-hours; dinners, luncheons and
  // off-the-clock events are attendance (event_hours), never volunteer hours.
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS start_time time`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS end_time time`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS points_kind text`);
  await pool.query(`CREATE TABLE IF NOT EXISTS event_hours (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id),
    opp_id int REFERENCES opportunities(id) ON DELETE SET NULL,
    shift_id int REFERENCES shifts(id) ON DELETE SET NULL,
    date date NOT NULL,
    minutes int NOT NULL CHECK (minutes >= 0 AND minutes <= 24*60),
    kind text NOT NULL CHECK (kind IN ('evening','luncheon','social')),
    event_name text,
    org_name text,
    start_time time,
    end_time time,
    import_key text UNIQUE,
    import_batch int REFERENCES import_batches(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS event_hours_emp_idx ON event_hours(employee_id, date)`);
  // Board service hours (Eddie, Dec 12 2026): kept apart from volunteer hours, with their own report line.
  await pool.query(`CREATE TABLE IF NOT EXISTS board_hours (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id),
    date date NOT NULL,
    minutes int NOT NULL CHECK (minutes > 0 AND minutes <= 24*60),
    org_name text,
    details text,
    start_time time,
    end_time time,
    import_key text UNIQUE,
    import_batch int REFERENCES import_batches(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS board_hours_emp_idx ON board_hours(employee_id, date)`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('points_board', '"volunteer"') ON CONFLICT DO NOTHING`);
  await pool.query(`ALTER TABLE import_batches DROP CONSTRAINT IF EXISTS import_batches_kind_check`);
  await pool.query(`ALTER TABLE import_batches ADD CONSTRAINT import_batches_kind_check CHECK (kind IN ('roster','history','photos','profile_photos','sample_clear','remove_year','org'))`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('points_social', '"event"') ON CONFLICT DO NOTHING`);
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
  // Bank-network lock: "Test as if off-network" for one Administrator session, for an hour (src/netlock.js).
  await pool.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS netlock_test_at timestamptz`);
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
  await require('../src/sms').protectOptOuts(pool);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS employees_work_email_hash ON employees(work_email_hash) WHERE work_email_hash IS NOT NULL`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('featured_game', '"auto"') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('profile_check_months', '12') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO markets (name) VALUES ('Permian Basin'),('Lubbock'),('Dallas') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('impact_rate', '34.99') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('helpdesk_email', '"ticket@cnbtx.com"') ON CONFLICT DO NOTHING`);
  // Who can see whose details (Eddie, Dec 13 2026): department hierarchy and manager links. See src/scope.js.
  await pool.query(`ALTER TABLE departments ADD COLUMN IF NOT EXISTS parent_id int REFERENCES departments(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS manager_id int REFERENCES employees(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS employees_manager_idx ON employees(manager_id)`);
  // Manager picker (Dec 13 2026, src/managers.js): an admin/HR flag for managers whose team isn't linked yet,
  // and the manager an employee picked from the list on a profile change request.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS is_manager boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE profile_requests ADD COLUMN IF NOT EXISTS manager_id int REFERENCES employees(id) ON DELETE SET NULL`);
  // Chat helper (Eddie, Dec 12 2026): every question is logged for admin review. See src/assistant.js.
  await pool.query(`CREATE TABLE IF NOT EXISTS assistant_log (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    question text NOT NULL,
    answer text NOT NULL,
    outcome text NOT NULL CHECK (outcome IN ('answered','not_found','declined','blocked','error','capped','busy')),
    sources jsonb NOT NULL DEFAULT '[]',
    model text,
    input_tokens int NOT NULL DEFAULT 0,
    output_tokens int NOT NULL DEFAULT 0,
    cache_read_tokens int NOT NULL DEFAULT 0,
    cost_usd numeric(12,6) NOT NULL DEFAULT 0,
    ms int,
    helpful boolean,
    flagged boolean NOT NULL DEFAULT false,
    review_note text,
    reviewed_by int REFERENCES employees(id),
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`ALTER TABLE assistant_log DROP CONSTRAINT IF EXISTS assistant_log_outcome_check`);
  await pool.query(`ALTER TABLE assistant_log ADD CONSTRAINT assistant_log_outcome_check CHECK (outcome IN ('answered','not_found','declined','private','blocked','error','capped','busy'))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS assistant_log_emp_idx ON assistant_log(employee_id, created_at)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS assistant_log_created_idx ON assistant_log(created_at)`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('assistant_enabled', 'true'), ('assistant_name', '"Ledger"'), ('assistant_cap', '20'), ('assistant_model', '"claude-haiku-5-5"') ON CONFLICT DO NOTHING`);
  // Email from culture@cnbtx.com (Eddie, Dec 12 2026). See src/mail.js. The recipient log keeps employee ids
  // and results only, never email addresses.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS email_optout_at timestamptz`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS email_token text`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS employees_email_token ON employees(email_token) WHERE email_token IS NOT NULL`);
  await pool.query(`CREATE TABLE IF NOT EXISTS email_messages (
    id serial PRIMARY KEY,
    subject text NOT NULL,
    body text NOT NULL,
    button_label text,
    button_url text,
    audience jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sending','sent')),
    provider text,
    recipient_count int,
    created_by int REFERENCES employees(id),
    updated_by int REFERENCES employees(id),
    sent_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    finished_at timestamptz)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS email_recipients (
    id serial PRIMARY KEY,
    message_id int NOT NULL REFERENCES email_messages(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
    error text,
    provider_id text,
    sent_at timestamptz,
    UNIQUE (message_id, employee_id))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS email_recipients_pending ON email_recipients(id) WHERE status='pending'`);
  // Personal PDF attachments (Dec 13 2026): 'resume' = each person's own résumé; 'team' = a supervisor's team overview.
  await pool.query(`ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS attachment text CHECK (attachment IN ('resume','team'))`);
  await pool.query(`ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS attach_period jsonb`);
  // Culture Committee standing meeting (Eddie, Dec 12 2026): first Wednesday of every month, 10th floor conference room.
  // One series row, plus one change row per date that was moved, retimed, given notes or cancelled. See src/meetings.js.
  await pool.query(`CREATE TABLE IF NOT EXISTS committee_meeting_series (
    id serial PRIMARY KEY,
    title text NOT NULL,
    nth int NOT NULL CHECK (nth IN (1,2,3,4,5,-1)),
    weekday int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_time time NOT NULL,
    end_time time NOT NULL,
    time_confirmed boolean NOT NULL DEFAULT false,
    location text NOT NULL,
    notes text NOT NULL DEFAULT '',
    starts_on date NOT NULL,
    ends_on date,
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS committee_meeting_changes (
    series_id int NOT NULL REFERENCES committee_meeting_series(id) ON DELETE CASCADE,
    series_date date NOT NULL,
    cancelled boolean NOT NULL DEFAULT false,
    new_date date,
    start_time time,
    end_time time,
    location text,
    notes text,
    reason text NOT NULL DEFAULT '',
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (series_id, series_date))`);
  await pool.query(`INSERT INTO committee_meeting_series (title, nth, weekday, start_time, end_time, time_confirmed, location, starts_on)
    SELECT 'Culture Committee meeting', 1, 3, '11:00', '12:00', true, '10th floor conference room', '2026-12-01'
    WHERE NOT EXISTS (SELECT 1 FROM committee_meeting_series)`);
  // Eddie confirmed 12/12: 11:00 AM to noon. Only replaces the old placeholder; a time someone already saved stays.
  await pool.query(`UPDATE committee_meeting_series SET start_time='11:00', end_time='12:00', time_confirmed=true, updated_at=now()
    WHERE NOT time_confirmed AND start_time='12:00' AND end_time='13:00'`);

  // Gallery album extras (Eddie, Dec 13 2026): a cover photo and a "what we did" description, set by Marketing or admins.
  // Keyed by the gallery's album id ('b-<folder>' for built-in albums, 'u-<id>' for uploaded ones).
  await pool.query(`CREATE TABLE IF NOT EXISTS gallery_meta (
    album_key text PRIMARY KEY,
    cover int,
    description text NOT NULL DEFAULT '',
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query('ALTER TABLE gallery_meta ADD COLUMN IF NOT EXISTS title text');
  // Employee photo sharing (Eddie, Dec 13 2026): uploads wait for Marketing or an admin to approve them before
  // they appear in the gallery. One submission = one event, one or many photos.
  await pool.query(`CREATE TABLE IF NOT EXISTS gallery_submissions (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    album_key text,
    event_title text,
    event_date date,
    caption text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected')),
    submitted_at timestamptz,
    decided_by int REFERENCES employees(id),
    decided_at timestamptz,
    decision_note text,
    releases_confirmed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS gallery_uploads (
    id serial PRIMARY KEY,
    submission_id int NOT NULL REFERENCES gallery_submissions(id) ON DELETE CASCADE,
    sha text NOT NULL,
    full_jpg bytea NOT NULL,
    thumb_jpg bytea NOT NULL,
    bytes int NOT NULL,
    removed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (submission_id, sha))`);
  await pool.query('CREATE INDEX IF NOT EXISTS gallery_submissions_album ON gallery_submissions(album_key) WHERE status=\'approved\'');
  // Photo proof on self-logged volunteer hours (Eddie, Dec 13 2026): at least one photo of the employee at the event.
  // Board service is exempt. Photos are only shown to the employee and to the people who approve hours.
  await pool.query(`CREATE TABLE IF NOT EXISTS hours_photos (
    id serial PRIMARY KEY,
    hours_id int NOT NULL REFERENCES hours(id) ON DELETE CASCADE,
    full_jpg bytea NOT NULL,
    thumb_jpg bytea NOT NULL,
    bytes int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS hours_photos_hours_idx ON hours_photos(hours_id)`);
  // No photo? The employee says why (Eddie, Dec 13 2026); the approver sees the reason.
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS no_photo_reason text`);
  // Board hours tied to a board seat, logged by the board member. Imported rows stay approved; new ones go to approvals.
  await pool.query(`ALTER TABLE board_hours ADD COLUMN IF NOT EXISTS board_seat_id int REFERENCES board_seats(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE board_hours ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'import'`);
  await pool.query(`ALTER TABLE board_hours ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved'`);
  await pool.query(`ALTER TABLE board_hours ADD COLUMN IF NOT EXISTS decided_by int REFERENCES employees(id)`);
  await pool.query(`ALTER TABLE board_hours ADD COLUMN IF NOT EXISTS decided_at timestamptz`);
  await pool.query(`ALTER TABLE board_hours ADD COLUMN IF NOT EXISTS decision_note text`);
  await pool.query(`ALTER TABLE board_hours DROP CONSTRAINT IF EXISTS board_hours_status_check`);
  await pool.query(`ALTER TABLE board_hours ADD CONSTRAINT board_hours_status_check CHECK (status IN ('pending','approved','rejected'))`);
  // Executives see hours for every market on Home (an admin can mark someone; EVP/SVP titles count automatically).
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS executive boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE board_seats ADD COLUMN IF NOT EXISTS added_by int REFERENCES employees(id)`);
  // Terms and disclosures (Eddie, Dec 13 2026): accepted at first sign-in (and on each new version), including
  // agreeing to texts. Declining blocks the app and lists the person for admins to follow up. See src/terms.js.
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS terms_version int NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS terms_declined_at timestamptz`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS terms_followup_at timestamptz`);
  await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS terms_followup_by int REFERENCES employees(id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS terms_responses (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    version int NOT NULL,
    accepted boolean NOT NULL,
    texts boolean NOT NULL DEFAULT false,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS terms_responses_emp_idx ON terms_responses(employee_id, at DESC)`);
  // Push notifications (Eddie, Dec 13 2026): web push to phones that turned them on. See src/push.js.
  await pool.query(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    endpoint text NOT NULL UNIQUE,
    p256dh text NOT NULL,
    auth text NOT NULL,
    device text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_ok_at timestamptz)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS push_campaigns (
    id serial PRIMARY KEY,
    title text NOT NULL,
    body text NOT NULL,
    url text NOT NULL DEFAULT '/#/',
    market_id int REFERENCES markets(id),
    next_at timestamptz,
    repeat text NOT NULL DEFAULT 'none' CHECK (repeat IN ('none','weekly','monthly')),
    status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','sent','paused','cancelled')),
    last_sent_at timestamptz,
    sends int NOT NULL DEFAULT 0,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS push_log (
    id serial PRIMARY KEY,
    dedupe_key text UNIQUE,
    kind text NOT NULL,
    campaign_id int REFERENCES push_campaigns(id) ON DELETE SET NULL,
    title text NOT NULL,
    people int NOT NULL DEFAULT 0,
    devices int NOT NULL DEFAULT 0,
    delivered int NOT NULL DEFAULT 0,
    at timestamptz NOT NULL DEFAULT now())`);
  // Dashboard TV mode (Dec 13 2026): office TVs pair once with a 6-digit code, then hold a device token (no employee sign-in).
  await pool.query(`CREATE TABLE IF NOT EXISTS tv_devices (
    token_hash text PRIMARY KEY,
    label text,
    paired_at timestamptz NOT NULL DEFAULT now(),
    last_seen timestamptz NOT NULL DEFAULT now(),
    ip text,
    user_agent text,
    revoked_at timestamptz)`);
  // Names can't be hidden on "Who's going" (Eddie, Nov 15 2026): turn back on anyone who switched the old setting off.
  await pool.query(`UPDATE employees SET show_name=true WHERE NOT show_name`);
  // Employees can't opt out of Community Connection emails (Eddie, Dec 14 2026): they come from the bank's own
  // mailbox (culture@cnbtx.com) through bank-owned software to CNB work email. Clear any old opt-out and keep an
  // audit row per person with the date they had opted out. Texts are separate and stay opt-out-able (sms_optouts).
  await pool.query(`WITH old AS (SELECT id, email_optout_at FROM employees WHERE email_optout_at IS NOT NULL FOR UPDATE),
      cleared AS (UPDATE employees e SET email_optout_at=NULL FROM old WHERE e.id=old.id RETURNING e.id)
    INSERT INTO audit_log (actor_id, action, target, detail)
    SELECT NULL, 'email.optout.cleared', 'employee:' || old.id,
      jsonb_build_object('opted_out_at', old.email_optout_at, 'reason', 'CNB work emails cannot be turned off (Eddie, Dec 14 2026)')
    FROM old JOIN cleared ON cleared.id=old.id`);
  // Terms revision allowing employees to share event photos with family and friends (Dec 13 2026).
  await require('../src/terms').migratePhotoSharing(pool);
  // Headshot file names Eddie confirmed belong to someone under a married name (Dec 15 2026), remembered as picks for
  // Admin Desk > Data imports > Profile photos. Added only if the person exists and the name has no pick yet.
  // Runs once (marker setting), so a pick an admin later clears stays cleared.
  if (!(await pool.query(`SELECT 1 FROM settings WHERE key='profile_photo_picks_seeded'`)).rowCount) {
  for (const [file, empNo] of [['morgan janisch', 'W-MLUERA'], ['martha barraza', 'W-MMANRIQUEZ'], ['makenzie bradley', 'W-MPOGUE'], ['kristen phipps', 'W-KSUNDQUIST']]) {
    await pool.query(`INSERT INTO settings (key, value) SELECT 'profile_photo_picks', jsonb_build_object($1::text, e.id) FROM employees e WHERE e.emp_no=$2
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value || settings.value`, [file, empNo]);
  }
  await pool.query(`INSERT INTO settings (key, value) VALUES ('profile_photo_picks_seeded', '"2026-12-15"') ON CONFLICT DO NOTHING`);
  }
  // Estimated hours (Eddie, Dec 15 2026): an admin adjustment for a stretch with no records (CommunitySpark has
  // nothing for Jan-May 2024). Kept OUT of the hours table on purpose, so it never reaches points, the leaderboard,
  // the 50-Hour Club, résumés, CRA/Compliance reports or the report builder. Only the person's My Activity year
  // view and the Data imports year tie-out add it in, labeled as an estimate.
  await pool.query(`CREATE TABLE IF NOT EXISTS hour_estimates (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    period_from date NOT NULL,
    period_to date NOT NULL CHECK (period_to >= period_from),
    minutes int NOT NULL CHECK (minutes > 0),
    label text NOT NULL,
    note text,
    approved_by text NOT NULL,
    approved_on date NOT NULL,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  // Feature modules (tickets, raffles, rewards store...) create their own tables. See src/modules/index.js.
  await require('../src/modules').migrate(pool);
}

if (require.main === module) {
  migrate().then(() => { console.log('Database is ready.'); return pool.end(); })
    .catch(e => { console.error(e); process.exit(1); });
}
module.exports = { migrate };
