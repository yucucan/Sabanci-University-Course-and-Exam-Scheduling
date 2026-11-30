CREATE TABLE defterdar.planners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE
);
CREATE TABLE defterdar.login_codes (
  email text PRIMARY KEY, digest text NOT NULL, expires timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
CREATE TABLE defterdar.sessions (
  digest text PRIMARY KEY, planner uuid NOT NULL REFERENCES defterdar.planners, expires timestamptz NOT NULL
);
CREATE TABLE defterdar.terms (
  id uuid PRIMARY KEY, name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  revision integer NOT NULL DEFAULT 1
);
CREATE TABLE defterdar.members (
  term uuid REFERENCES defterdar.terms, planner uuid REFERENCES defterdar.planners,
  role text NOT NULL CHECK(role IN ('owner','editor','viewer')), PRIMARY KEY(term,planner)
);
CREATE TABLE defterdar.invitations (
  digest text PRIMARY KEY, term uuid NOT NULL REFERENCES defterdar.terms,
  role text NOT NULL CHECK(role IN ('editor','viewer')), expires timestamptz NOT NULL
);
CREATE TABLE defterdar.revisions (
  term uuid REFERENCES defterdar.terms, revision integer NOT NULL, operation uuid NOT NULL,
  actor uuid NOT NULL REFERENCES defterdar.planners, label text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(), state jsonb NOT NULL,
  PRIMARY KEY(term,revision), UNIQUE(term,operation)
);
CREATE TABLE defterdar.jobs (
  id uuid PRIMARY KEY, term uuid NOT NULL, revision integer NOT NULL,
  actor uuid NOT NULL REFERENCES defterdar.planners, kind text NOT NULL CHECK(kind IN ('courses','exams','import')),
  settings jsonb NOT NULL, upload text, status text NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued','running','ready','failed','cancelled','applied')),
  created_at timestamptz NOT NULL DEFAULT now(), lease uuid, deadline timestamptz, attempts int NOT NULL DEFAULT 0,
  result jsonb, error text, applied_revision integer,
  FOREIGN KEY(term,revision) REFERENCES defterdar.revisions(term,revision)
);
CREATE INDEX jobs_queue ON defterdar.jobs(created_at) WHERE status IN ('queued','running');
CREATE INDEX jobs_term ON defterdar.jobs(term,created_at DESC);
