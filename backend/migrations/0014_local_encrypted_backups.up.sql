CREATE TABLE local_backup_config (
    id           BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    enabled      BOOLEAN NOT NULL DEFAULT true,
    frequency    TEXT NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily', 'weekly', 'monthly')),
    time_zone    TEXT NOT NULL DEFAULT 'UTC',
    retain_count INTEGER NOT NULL DEFAULT 30 CHECK (retain_count BETWEEN 1 AND 365),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO local_backup_config (id, enabled, frequency, time_zone, retain_count)
VALUES (true, true, 'daily', 'UTC', 30);

CREATE TABLE local_backup_history (
    id           TEXT PRIMARY KEY,
    source       TEXT NOT NULL CHECK (source IN ('manual', 'scheduled', 'pre_reset')),
    frequency    TEXT CHECK (frequency IN ('daily', 'weekly', 'monthly')),
    period_key   TEXT,
    status       TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'failed')),
    file_name    TEXT NOT NULL UNIQUE,
    size_bytes   BIGINT,
    sha256       TEXT,
    error        TEXT,
    started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    UNIQUE (frequency, period_key),
    CHECK (
        (source = 'scheduled' AND frequency IS NOT NULL AND period_key IS NOT NULL)
        OR
        (source <> 'scheduled' AND frequency IS NULL AND period_key IS NULL)
    )
);

CREATE INDEX local_backup_history_completed_idx
    ON local_backup_history (completed_at DESC);
