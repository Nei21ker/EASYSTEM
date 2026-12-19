ALTER TABLE empleados ADD COLUMN tarifa_diaria_eur REAL CHECK (tarifa_diaria_eur > 0 AND tarifa_diaria_eur <= 10000);
ALTER TABLE empleados ADD COLUMN pago_banco TEXT;
ALTER TABLE empleados ADD COLUMN pago_documento TEXT;
ALTER TABLE empleados ADD COLUMN pago_telefono TEXT;

CREATE TABLE nomina_tasas_eur (
  fecha_valor TEXT PRIMARY KEY,
  tasa REAL NOT NULL CHECK (tasa > 0 AND tasa < 10000000),
  fuente TEXT NOT NULL CHECK (fuente IN ('BCV Today', 'DolarApi', 'Confirmada por gerencia')),
  registrado_por TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE nomina_semanal (
  empleado_id TEXT NOT NULL REFERENCES empleados(id) ON DELETE RESTRICT,
  semana_inicio TEXT NOT NULL,
  local_id TEXT NOT NULL REFERENCES locales(id) ON DELETE RESTRICT,
  dias INTEGER NOT NULL CHECK (dias BETWEEN 0 AND 127),
  tarifa_diaria_eur REAL,
  total_eur REAL,
  total_bs REAL,
  tasa_eur REAL,
  fecha_valor TEXT REFERENCES nomina_tasas_eur(fecha_valor),
  fecha_pago TEXT,
  pagado_en TEXT,
  pagado_por TEXT REFERENCES user(id) ON DELETE SET NULL,
  referencia TEXT,
  comprobante_path TEXT,
  PRIMARY KEY (empleado_id, semana_inicio),
  CHECK (pagado_en IS NULL OR (
    dias > 0 AND tarifa_diaria_eur IS NOT NULL AND total_eur IS NOT NULL
    AND total_bs IS NOT NULL AND tasa_eur IS NOT NULL AND fecha_valor IS NOT NULL AND fecha_pago IS NOT NULL
  ))
);
CREATE INDEX idx_nomina_semanal_periodo ON nomina_semanal(semana_inicio, local_id);

CREATE TRIGGER nomina_semanal_pago_inmutable
BEFORE UPDATE ON nomina_semanal
WHEN OLD.pagado_en IS NOT NULL
  AND (NEW.empleado_id IS NOT OLD.empleado_id OR NEW.semana_inicio IS NOT OLD.semana_inicio
    OR NEW.local_id IS NOT OLD.local_id OR NEW.dias IS NOT OLD.dias
    OR NEW.tarifa_diaria_eur IS NOT OLD.tarifa_diaria_eur OR NEW.total_eur IS NOT OLD.total_eur
    OR NEW.total_bs IS NOT OLD.total_bs OR NEW.tasa_eur IS NOT OLD.tasa_eur
    OR NEW.fecha_valor IS NOT OLD.fecha_valor OR NEW.fecha_pago IS NOT OLD.fecha_pago
    OR NEW.pagado_en IS NOT OLD.pagado_en OR NEW.referencia IS NOT OLD.referencia
    OR NEW.comprobante_path IS NOT OLD.comprobante_path)
BEGIN
  SELECT RAISE(ABORT, 'pago_semanal_inmutable');
END;

CREATE TRIGGER nomina_semanal_pago_no_borrar
BEFORE DELETE ON nomina_semanal WHEN OLD.pagado_en IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'pago_semanal_inmutable');
END;
