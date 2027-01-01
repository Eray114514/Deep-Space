-- The cloud save (server/account.js). No address is kept: `who` is a keyed fingerprint of it, `shown` is what
-- is left of it to be recognised by its owner.
CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, made INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ways (kind TEXT NOT NULL, who TEXT NOT NULL, account TEXT NOT NULL, shown TEXT NOT NULL, PRIMARY KEY (kind, who));
CREATE INDEX IF NOT EXISTS ways_account ON ways (account);
CREATE TABLE IF NOT EXISTS codes (who TEXT PRIMARY KEY, code TEXT NOT NULL, until INTEGER NOT NULL, tries INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account TEXT NOT NULL, until INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account);
CREATE TABLE IF NOT EXISTS saves (account TEXT PRIMARY KEY, rev INTEGER NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS counts (key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
