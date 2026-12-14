ALTER TABLE tasas_cambio ADD COLUMN correccion_manual INTEGER NOT NULL DEFAULT 0 CHECK (correccion_manual IN (0, 1));
