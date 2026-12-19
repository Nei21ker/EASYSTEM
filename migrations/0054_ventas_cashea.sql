ALTER TABLE locales ADD COLUMN cashea_habilitado INTEGER NOT NULL DEFAULT 0 CHECK (cashea_habilitado IN (0, 1));

ALTER TABLE ventas ADD COLUMN cashea_orden TEXT;
ALTER TABLE ventas ADD COLUMN cashea_inicial_usd REAL;
ALTER TABLE ventas ADD COLUMN cashea_financiado_usd REAL;
ALTER TABLE devoluciones ADD COLUMN cashea_ajuste TEXT;

-- El registro de órdenes sobrevive incluso al borrado administrativo del historial.
CREATE TABLE cashea_ordenes (
  orden TEXT PRIMARY KEY COLLATE NOCASE,
  venta_id TEXT NOT NULL UNIQUE
) WITHOUT ROWID;

CREATE TRIGGER registrar_orden_cashea AFTER INSERT ON ventas
WHEN NEW.cashea_orden IS NOT NULL
BEGIN
  SELECT CASE WHEN COALESCE((SELECT cashea_habilitado FROM locales WHERE id = NEW.local_id), 0) <> 1
    THEN RAISE(ABORT, 'Cashea deshabilitado en el local') END;
  INSERT INTO cashea_ordenes (orden, venta_id) VALUES (NEW.cashea_orden, NEW.id);
END;

CREATE UNIQUE INDEX devoluciones_cashea_ajuste
  ON devoluciones (venta_id, cashea_ajuste COLLATE NOCASE) WHERE cashea_ajuste IS NOT NULL;

CREATE TRIGGER limitar_reembolso_cashea BEFORE INSERT ON devoluciones
WHEN NEW.cashea_ajuste IS NOT NULL AND NEW.reembolso IS NOT NULL
BEGIN
  SELECT CASE WHEN ROUND(100 * (COALESCE((
    SELECT SUM(json_extract(reembolso, '$.monto_usd')) FROM devoluciones WHERE venta_id = NEW.venta_id
  ), 0) + json_extract(NEW.reembolso, '$.monto_usd'))) >
  ROUND(100 * (SELECT cashea_inicial_usd FROM ventas WHERE id = NEW.venta_id))
    THEN RAISE(ABORT, 'El reembolso supera la inicial de Cashea') END;
END;
