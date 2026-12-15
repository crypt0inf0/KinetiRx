CREATE TABLE doctors (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    qualification  TEXT NOT NULL DEFAULT '',
    specialty      TEXT NOT NULL DEFAULT '',
    phone          TEXT NOT NULL DEFAULT '',
    clinic         TEXT NOT NULL DEFAULT '',
    address        TEXT NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_doctors_name_normalized_unique
    ON doctors (lower(btrim(name)));
