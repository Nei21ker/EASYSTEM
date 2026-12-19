ALTER TABLE nomina_semanal ADD COLUMN descuentos_json TEXT CHECK (json_valid(descuentos_json));
ALTER TABLE nomina_semanal ADD COLUMN tasa_usd_descuento REAL;

CREATE TRIGGER nomina_semanal_descuentos_inmutables
BEFORE UPDATE OF descuentos_json, tasa_usd_descuento ON nomina_semanal
WHEN OLD.pagado_en IS NOT NULL
 AND (NEW.descuentos_json IS NOT OLD.descuentos_json OR NEW.tasa_usd_descuento IS NOT OLD.tasa_usd_descuento)
BEGIN
  SELECT RAISE(ABORT, 'pago_semanal_inmutable');
END;
