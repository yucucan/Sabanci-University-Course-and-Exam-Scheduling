-- When the current sign-in code was sent, so a new code can be refused for a minute after
-- every send (the expiry stays fixed for the 10-minute window and cannot be used for that).
ALTER TABLE defterdar.login_codes ADD COLUMN IF NOT EXISTS sent_at timestamptz NOT NULL DEFAULT now();
