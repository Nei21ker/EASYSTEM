CREATE TABLE correcciones_grupos (
  id TEXT PRIMARY KEY,
  local_id TEXT NOT NULL REFERENCES locales (id),
  producto_id TEXT NOT NULL,
  producto_nombre TEXT NOT NULL,
  codigos TEXT NOT NULL CHECK (json_valid(codigos)),
  fecha TEXT NOT NULL,
  por_id TEXT NOT NULL,
  por_nombre TEXT NOT NULL
);
CREATE INDEX correcciones_grupos_local_fecha ON correcciones_grupos (local_id, fecha DESC, id DESC);

CREATE TABLE correcciones_piezas (
  codigo TEXT PRIMARY KEY,
  local_id TEXT NOT NULL REFERENCES locales (id),
  producto_origen TEXT NOT NULL,
  retirado_en TEXT NOT NULL,
  retirado_por TEXT NOT NULL,
  retirado_nombre TEXT NOT NULL,
  grupo_id TEXT REFERENCES correcciones_grupos (id),
  codigo_nuevo TEXT UNIQUE
);
CREATE INDEX correcciones_pendientes_local ON correcciones_piezas (local_id, retirado_en, codigo) WHERE grupo_id IS NULL;

CREATE TRIGGER trg_correccion_reingreso
BEFORE UPDATE OF grupo_id ON correcciones_piezas
WHEN OLD.grupo_id IS NOT NULL OR NEW.grupo_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'La pieza ya fue reingresada');
END;

CREATE TRIGGER trg_correccion_no_reactivar_qr
BEFORE UPDATE OF estado ON unidades_producto
WHEN OLD.estado = 'BAJA' AND NEW.estado <> 'BAJA'
  AND EXISTS (SELECT 1 FROM correcciones_piezas WHERE codigo = OLD.codigo)
BEGIN
  SELECT RAISE(ABORT, 'Usa Corregir piezas para reingresar esta unidad');
END;
