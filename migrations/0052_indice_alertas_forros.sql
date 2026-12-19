CREATE INDEX IF NOT EXISTS inventario_local_alertas_forros_idx
  ON inventario_local (local_id, stock_actual, producto_id)
  WHERE stock_actual < 10;
