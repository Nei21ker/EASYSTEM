ALTER TABLE ventas ADD COLUMN revision_precio INTEGER NOT NULL DEFAULT 0;

CREATE TABLE ventas_correcciones_precio (
  id TEXT PRIMARY KEY,
  venta_id TEXT NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  fecha TEXT NOT NULL,
  administrador_id TEXT NOT NULL,
  administrador_nombre TEXT NOT NULL,
  motivo TEXT NOT NULL,
  anterior TEXT NOT NULL CHECK (json_valid(anterior)),
  corregido TEXT NOT NULL CHECK (json_valid(corregido)),
  UNIQUE (venta_id, revision)
);
