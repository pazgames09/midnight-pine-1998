-- Apply to a separate staging database before setting EXPEDITION_ENABLED=1.
CREATE TABLE IF NOT EXISTS mp98_expedition_ledger (
  account_key text NOT NULL REFERENCES mp98_accounts(account_key) ON DELETE CASCADE,
  event_key text NOT NULL,
  credits integer NOT NULL CHECK (credits BETWEEN -1000 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_key, event_key)
);
