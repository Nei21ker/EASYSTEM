ALTER TABLE nomina_semanal ADD COLUMN descuento_moneda TEXT CHECK (descuento_moneda IN ('EUR', 'BS'));
ALTER TABLE nomina_semanal ADD COLUMN descuento_monto REAL CHECK (descuento_monto > 0 AND descuento_monto <= 1000000000);

CREATE TRIGGER nomina_semanal_descuento_inmutable
BEFORE UPDATE OF descuento_moneda, descuento_monto ON nomina_semanal
WHEN OLD.pagado_en IS NOT NULL
  AND (NEW.descuento_moneda IS NOT OLD.descuento_moneda OR NEW.descuento_monto IS NOT OLD.descuento_monto)
BEGIN
  SELECT RAISE(ABORT, 'pago_semanal_inmutable');
END;
