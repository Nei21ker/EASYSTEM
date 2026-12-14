-- Solo guarda los productos que realmente generan una alerta de reabastecimiento.
CREATE INDEX IF NOT EXISTS inventario_local_stock_bajo_idx
  ON inventario_local (local_id, producto_id)
  WHERE stock_minimo > 0 AND stock_actual <= stock_minimo;
