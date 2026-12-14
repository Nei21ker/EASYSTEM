CREATE TABLE perfiles_utility (
  id TEXT PRIMARY KEY REFERENCES user (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'utility' CHECK (rol IN ('administrador', 'gerente', 'supervisor', 'utility', 'encargado', 'vendedor', 'tecnico', 'contador')),
  local_id TEXT REFERENCES locales (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  last_force_logout_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  debe_cambiar_clave INTEGER NOT NULL DEFAULT 0
);

INSERT INTO perfiles_utility (id, email, nombre, rol, local_id, status, last_force_logout_at, created_at, debe_cambiar_clave)
SELECT id, email, nombre,
  CASE
    WHEN id = 'ae21e837-bcbc-4138-bb33-fcdb49001a91' THEN 'supervisor'
    WHEN rol IN ('supervisor', 'encargado', 'vendedor') THEN 'utility'
    ELSE rol
  END,
  CASE WHEN id = 'ae21e837-bcbc-4138-bb33-fcdb49001a91' OR rol IN ('supervisor', 'encargado', 'vendedor') THEN NULL ELSE local_id END,
  status, last_force_logout_at, created_at, debe_cambiar_clave
FROM perfiles;

DROP TABLE perfiles;
ALTER TABLE perfiles_utility RENAME TO perfiles;
INSERT INTO cambios (tabla, local_id, version) VALUES ('perfiles', '', 1) ON CONFLICT (tabla, local_id) DO UPDATE SET version = version + 1;
INSERT INTO cambios (tabla, local_id, version) VALUES ('locales', '', 1) ON CONFLICT (tabla, local_id) DO UPDATE SET version = version + 1;
