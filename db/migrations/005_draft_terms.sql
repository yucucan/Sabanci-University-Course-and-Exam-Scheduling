-- A semester being read from Excel stays a draft, and out of the semester list, until it is named and created.
ALTER TABLE defterdar.terms ADD COLUMN draft boolean NOT NULL DEFAULT false;
ALTER TABLE defterdar.terms ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
