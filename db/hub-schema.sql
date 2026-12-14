-- Team Hub (private workspace for the product and marketing team). Safe to run more than once.
-- NO CUSTOMER DATA: metrics are totals and counts by month, branch and product only.

CREATE TABLE IF NOT EXISTS hub_templates (
  key text PRIMARY KEY,
  name text NOT NULL,
  about text NOT NULL DEFAULT '',
  scope text NOT NULL DEFAULT 'none',
  grants text[] NOT NULL DEFAULT '{}',
  built_in boolean NOT NULL DEFAULT false,
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now());

-- One row per person with Team Hub access. Deleting the row (or active=false) removes access on the next request.
CREATE TABLE IF NOT EXISTS hub_members (
  employee_id int PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  roles text[] NOT NULL DEFAULT '{}',
  scope text NOT NULL DEFAULT 'none' CHECK (scope IN ('all','market','branch','none')),
  scope_value text,
  expires_on date,
  active boolean NOT NULL DEFAULT true,
  invited_email text,
  sso_subject text UNIQUE,            -- reserved for Microsoft 365 (Entra ID) sign-in later
  added_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_overrides (
  id serial PRIMARY KEY,
  employee_id int NOT NULL REFERENCES hub_members(employee_id) ON DELETE CASCADE,
  perm text NOT NULL,
  effect text NOT NULL CHECK (effect IN ('grant','deny')),
  expires_on date,
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, perm));

CREATE TABLE IF NOT EXISTS hub_files (
  id serial PRIMARY KEY,
  name text NOT NULL,
  mime text NOT NULL,
  size int NOT NULL,
  data bytea NOT NULL,
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_products (
  slug text PRIMARY KEY,
  name text NOT NULL,
  lanes text NOT NULL CHECK (lanes IN ('c','b','cb')),
  kind text NOT NULL DEFAULT 'service',
  description text NOT NULL DEFAULT '',
  audience text NOT NULL DEFAULT '',
  points jsonb NOT NULL DEFAULT '[]',
  rates_url text,
  ad_copy text NOT NULL DEFAULT '',
  review_status text NOT NULL DEFAULT 'draft',
  sort int NOT NULL DEFAULT 0,
  created_by int REFERENCES employees(id),
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_ideas (
  id serial PRIMARY KEY,
  body text NOT NULL,
  col text NOT NULL DEFAULT 'new' CHECK (col IN ('new','exploring','ready','sent','approved','parked')),
  sort double precision NOT NULL DEFAULT 0,
  product text REFERENCES hub_products(slug) ON DELETE SET NULL,
  month text,
  market text,
  owner_id int REFERENCES employees(id),
  file_ids int[] NOT NULL DEFAULT '{}',
  review_status text NOT NULL DEFAULT 'draft',
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_votes (
  idea_id int NOT NULL REFERENCES hub_ideas(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY (idea_id, employee_id));

CREATE TABLE IF NOT EXISTS hub_comments (
  id serial PRIMARY KEY,
  item_type text NOT NULL,
  item_id text NOT NULL,
  body text NOT NULL,
  author_id int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS hub_comments_item_idx ON hub_comments(item_type, item_id);

-- Months on the Marketing Calendar ('YYYY-MM'). past=true rows are sample 2026 history, not shown on the board.
CREATE TABLE IF NOT EXISTS hub_months (
  month text PRIMARY KEY,
  consumer text[] NOT NULL DEFAULT '{}',
  commercial text[] NOT NULL DEFAULT '{}',
  hook text NOT NULL DEFAULT '',
  past boolean NOT NULL DEFAULT false,
  final boolean NOT NULL DEFAULT false,
  review_status text NOT NULL DEFAULT 'draft',
  created_by int REFERENCES employees(id),
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_channels (
  id serial PRIMARY KEY,
  month text NOT NULL REFERENCES hub_months(month) ON DELETE CASCADE,
  channel text NOT NULL,
  owner_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Not started',
  message text NOT NULL DEFAULT '',
  review_status text NOT NULL DEFAULT 'draft',
  created_by int REFERENCES employees(id),
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (month, channel));

CREATE TABLE IF NOT EXISTS hub_assets (
  id serial PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'Ad',
  file_id int REFERENCES hub_files(id) ON DELETE SET NULL,
  product text REFERENCES hub_products(slug) ON DELETE SET NULL,
  month text,
  channel text,
  review_status text NOT NULL DEFAULT 'draft',
  expires_on date,
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_month_assets (
  month text NOT NULL REFERENCES hub_months(month) ON DELETE CASCADE,
  asset_id int NOT NULL REFERENCES hub_assets(id) ON DELETE CASCADE,
  final boolean NOT NULL DEFAULT false,
  added_by int REFERENCES employees(id),
  PRIMARY KEY (month, asset_id));

CREATE TABLE IF NOT EXISTS hub_docs (
  id serial PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'Plan',
  body text NOT NULL DEFAULT '',
  review_status text NOT NULL DEFAULT 'draft',
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now());

-- Read-only, dated PDF snapshots. Never edited after they are saved.
CREATE TABLE IF NOT EXISTS hub_snapshots (
  id serial PRIMARY KEY,
  title text NOT NULL,
  source text NOT NULL,
  source_id text,
  final boolean NOT NULL DEFAULT false,
  pdf bytea NOT NULL,
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now());

-- Compliance decision history. Rows are never updated or deleted, so old approvals stay on record.
CREATE TABLE IF NOT EXISTS hub_reviews (
  id serial PRIMARY KEY,
  item_type text NOT NULL,
  item_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('sent','approved','approved_notes','changes','reset')),
  comment text,
  actor_id int REFERENCES employees(id),
  at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb);
CREATE INDEX IF NOT EXISTS hub_reviews_item_idx ON hub_reviews(item_type, item_id);

-- Totals only: month ('YYYY-MM'), branch name or 'ALL', product slug or 'ALL', metric, value.
CREATE TABLE IF NOT EXISTS hub_metrics (
  month text NOT NULL,
  branch text NOT NULL,
  product text NOT NULL,
  metric text NOT NULL,
  value numeric NOT NULL,
  source text NOT NULL DEFAULT 'sample' CHECK (source IN ('sample','import')),
  import_id int,
  PRIMARY KEY (month, branch, product, metric));

CREATE TABLE IF NOT EXISTS hub_imports (
  id serial PRIMARY KEY,
  filename text,
  rows int NOT NULL,
  replaced_sample boolean NOT NULL DEFAULT false,
  created_by int REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS hub_goals (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('product','branch')),
  key text NOT NULL,
  month text NOT NULL,
  metric text NOT NULL DEFAULT 'new_accounts',
  target numeric NOT NULL CHECK (target > 0),
  created_by int REFERENCES employees(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, key, month, metric));
