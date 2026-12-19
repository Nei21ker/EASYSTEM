-- Comprueba el origen por cantidad después de las salidas de stock, dentro del lote de la venta.
CREATE TRIGGER validar_origen_cantidad_venta_cashea BEFORE INSERT ON ventas
WHEN NEW.cashea_orden IS NOT NULL
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM json_each(NEW.items) linea
    WHERE json_type(linea.value, '$.origen_cantidad') = 'object'
      AND NOT EXISTS (
        SELECT 1 FROM movimientos_inventario m
        JOIN productos p ON p.id = m.producto_id
        JOIN locales fuente ON fuente.id = m.local_id
        JOIN locales caja ON caja.id = NEW.local_id
        WHERE m.id = json_extract(linea.value, '$.movimiento_id') AND m.tipo = 'SALIDA'
          AND m.producto_id = json_extract(linea.value, '$.producto_id') AND p.control_por_cantidad = 1
          AND m.cantidad = json_extract(linea.value, '$.cantidad')
          AND m.local_id = json_extract(linea.value, '$.origen_cantidad.local_id')
          AND fuente.sede = 'Cosmos' AND fuente.activo = 1 AND fuente.cashea_habilitado = 1
          AND fuente.subscription_status = 'ACTIVE'
          AND (fuente.subscription_expires_at IS NULL OR julianday(fuente.subscription_expires_at) > julianday('now'))
          AND caja.sede = 'Cosmos' AND caja.activo = 1 AND caja.cashea_habilitado = 1
          AND caja.subscription_status = 'ACTIVE'
          AND (caja.subscription_expires_at IS NULL OR julianday(caja.subscription_expires_at) > julianday('now'))
      )
  ) THEN RAISE(ABORT, 'Origen Cashea ya no disponible') END;
END;
