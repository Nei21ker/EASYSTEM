CREATE TABLE deudas_proveedores (
  id TEXT PRIMARY KEY NOT NULL,
  local_id TEXT NOT NULL REFERENCES locales(id) ON DELETE RESTRICT,
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 120),
  fecha TEXT NOT NULL,
  monto_centavos INTEGER NOT NULL CHECK (monto_centavos BETWEEN 1 AND 100000000),
  saldo_centavos INTEGER NOT NULL CHECK (saldo_centavos BETWEEN 0 AND monto_centavos),
  creado_por TEXT REFERENCES user(id) ON DELETE SET NULL,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX deudas_proveedores_local_idx ON deudas_proveedores(local_id, fecha DESC);
CREATE INDEX deudas_proveedores_alerta_idx ON deudas_proveedores(fecha, id, local_id) WHERE saldo_centavos > 0;
CREATE INDEX deudas_proveedores_alerta_local_idx ON deudas_proveedores(local_id, fecha, id) WHERE saldo_centavos > 0;

CREATE TABLE abonos_proveedores (
  id TEXT PRIMARY KEY NOT NULL,
  deuda_id TEXT NOT NULL REFERENCES deudas_proveedores(id) ON DELETE RESTRICT,
  fecha TEXT NOT NULL,
  monto_centavos INTEGER NOT NULL CHECK (monto_centavos BETWEEN 1 AND 100000000),
  registrado_por TEXT REFERENCES user(id) ON DELETE SET NULL,
  registrado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX abonos_proveedores_deuda_idx ON abonos_proveedores(deuda_id, fecha DESC);

CREATE TRIGGER abonos_proveedores_aplicar_saldo
AFTER INSERT ON abonos_proveedores
BEGIN
  SELECT RAISE(ABORT, 'saldo_proveedor_insuficiente') WHERE EXISTS (
    SELECT 1 FROM deudas_proveedores WHERE id = NEW.deuda_id AND saldo_centavos < NEW.monto_centavos
  );
  UPDATE deudas_proveedores SET saldo_centavos = saldo_centavos - NEW.monto_centavos WHERE id = NEW.deuda_id;
END;
