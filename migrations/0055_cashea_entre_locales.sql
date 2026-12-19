CREATE INDEX idx_ventas_cashea_fecha ON ventas(fecha, local_id) WHERE cashea_orden IS NOT NULL;

-- Se ejecuta después de descontar las piezas, dentro del mismo lote de venta.
-- También protege contra un traslado o una desactivación entre la lectura y el cobro.
CREATE TRIGGER validar_origenes_venta_cashea BEFORE INSERT ON ventas
WHEN NEW.cashea_orden IS NOT NULL
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM json_each(NEW.items) linea
    JOIN json_each(json_extract(linea.value, '$.origenes_unidades')) origen
    WHERE NOT EXISTS (
      SELECT 1 FROM unidades_producto u
      JOIN locales fuente ON fuente.id = u.local_id
      JOIN locales caja ON caja.id = NEW.local_id
      WHERE u.codigo = origen.key AND u.producto_id = json_extract(linea.value, '$.producto_id')
        AND u.estado = 'VENDIDA' AND u.local_id = json_extract(origen.value, '$.local_id')
        AND fuente.sede = 'Cosmos' AND fuente.activo = 1 AND fuente.cashea_habilitado = 1
        AND fuente.subscription_status = 'ACTIVE'
        AND (fuente.subscription_expires_at IS NULL OR julianday(fuente.subscription_expires_at) > julianday('now'))
        AND caja.sede = 'Cosmos' AND caja.activo = 1 AND caja.cashea_habilitado = 1
        AND caja.subscription_status = 'ACTIVE'
        AND (caja.subscription_expires_at IS NULL OR julianday(caja.subscription_expires_at) > julianday('now'))
    )
  ) THEN RAISE(ABORT, 'Origen Cashea ya no disponible') END;
END;
