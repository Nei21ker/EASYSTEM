-- La constancia sobrevive a la eliminación de una venta, para que un reintento no vuelva a crearla.
CREATE TABLE IF NOT EXISTS operaciones_venta_pos (
  id TEXT PRIMARY KEY,
  local_id TEXT NOT NULL,
  vendedor_id TEXT NOT NULL
);
