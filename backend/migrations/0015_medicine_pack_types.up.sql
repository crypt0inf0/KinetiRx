CREATE TABLE medicine_pack_types (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO medicine_pack_types (id, name) VALUES
    ('strip', 'Strip'),
    ('bottle', 'Bottle'),
    ('tube', 'Tube'),
    ('vial', 'Vial'),
    ('sachet', 'Sachet'),
    ('box', 'Box'),
    ('jar', 'Jar'),
    ('ampoule', 'Ampoule'),
    ('other', 'Other');