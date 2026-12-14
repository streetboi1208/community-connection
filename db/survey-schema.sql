-- Team Hub surveys. Safe to run more than once.
-- ANONYMITY: sv_responses has no employee column, no IP, and only the date (not the time) of each answer,
-- so a response can't be matched to a person or to sign-in records.

CREATE TABLE IF NOT EXISTS sv_surveys (
  id serial PRIMARY KEY,
  template_key text,
  title text NOT NULL,
  lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en','es')),
  parent_id int REFERENCES sv_surveys(id) ON DELETE CASCADE,   -- the Spanish version points to the English survey
  translation_status text CHECK (translation_status IN ('needed','in_review','approved')),
  audience text NOT NULL CHECK (audience IN ('employees','public')),
  eligible_groups text[] NOT NULL DEFAULT '{}',                -- role groups allowed to answer; empty = every employee
  anonymous boolean NOT NULL DEFAULT true,
  min_group int NOT NULL DEFAULT 5 CHECK (min_group >= 1),
  status text NOT NULL DEFAULT 'test' CHECK (status IN ('test','live','closed')),
  schedule jsonb NOT NULL DEFAULT '{}',
  opens_on date,
  closes_on date,
  intro text NOT NULL DEFAULT '',
  thanks text NOT NULL DEFAULT '',
  definition jsonb NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  public_code text UNIQUE,
  review_status text NOT NULL DEFAULT 'draft',
  created_by int REFERENCES employees(id) ON DELETE SET NULL,
  updated_by int REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS sv_responses (
  id serial PRIMARY KEY,
  survey_id int NOT NULL REFERENCES sv_surveys(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('live','test','sample')),
  submitted_on date NOT NULL DEFAULT CURRENT_DATE,
  lang text NOT NULL DEFAULT 'en',
  path text,
  source text,
  branch text,
  answers jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS sv_responses_survey_idx ON sv_responses(survey_id, kind);

-- Source-tagged public links (QR codes). Each link knows its source and, optionally, its branch.
CREATE TABLE IF NOT EXISTS sv_links (
  id serial PRIMARY KEY,
  survey_id int NOT NULL REFERENCES sv_surveys(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  source text NOT NULL,
  branch text,
  created_by int REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());

-- "Would you like a banker to contact you" with the consent box checked. Created only when consent = true.
CREATE TABLE IF NOT EXISTS sv_followups (
  id serial PRIMARY KEY,
  survey_id int NOT NULL REFERENCES sv_surveys(id) ON DELETE CASCADE,
  response_id int REFERENCES sv_responses(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'live',
  name text, phone text, email text,
  consent_text text NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT now(),
  path text, source text, branch text,
  tags text[] NOT NULL DEFAULT '{}',
  products text[] NOT NULL DEFAULT '{}',
  owner_id int REFERENCES employees(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed')),
  note text,
  updated_by int REFERENCES employees(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());

-- Shout-outs from the thank-you screen. Stored apart from survey answers and NOT anonymous (it records names).
CREATE TABLE IF NOT EXISTS sv_shoutouts (
  id serial PRIMARY KEY,
  from_id int REFERENCES employees(id) ON DELETE SET NULL,
  to_name text NOT NULL,
  to_id int REFERENCES employees(id) ON DELETE SET NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','shared','hidden')),
  kind text NOT NULL DEFAULT 'live',
  created_at timestamptz NOT NULL DEFAULT now());

-- Quarterly pulse history for the People and Product scorecard (period like 2026-Q3).
CREATE TABLE IF NOT EXISTS sv_pulse (
  period text NOT NULL,
  metric text NOT NULL,
  value numeric,
  n int NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'sample',
  PRIMARY KEY (period, metric));

ALTER TABLE hub_products ADD COLUMN IF NOT EXISTS owner_id int REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS role_group text;
