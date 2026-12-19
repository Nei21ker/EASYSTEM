CREATE TABLE ventas_codigos_unidad (
  codigo TEXT NOT NULL,
  venta_id TEXT NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
  PRIMARY KEY (codigo, venta_id)
);
CREATE INDEX ventas_codigos_unidad_venta_idx ON ventas_codigos_unidad (venta_id);

INSERT OR IGNORE INTO ventas_codigos_unidad (codigo, venta_id)
SELECT upper(trim(u.value)), v.id
FROM ventas v, json_each(v.items) i,
     json_each(CASE WHEN i.type = 'object' THEN i.value ELSE '{}' END, '$.unidades') u
WHERE u.type = 'text' AND trim(u.value) <> '';

CREATE TRIGGER trg_ventas_codigos_unidad_insert
AFTER INSERT ON ventas
BEGIN
  INSERT OR IGNORE INTO ventas_codigos_unidad (codigo, venta_id)
  SELECT upper(trim(u.value)), NEW.id
  FROM json_each(NEW.items) i,
       json_each(CASE WHEN i.type = 'object' THEN i.value ELSE '{}' END, '$.unidades') u
  WHERE u.type = 'text' AND trim(u.value) <> '';
END;

CREATE TRIGGER trg_ventas_codigos_unidad_items
AFTER UPDATE OF items ON ventas
BEGIN
  DELETE FROM ventas_codigos_unidad WHERE venta_id = OLD.id;
  INSERT OR IGNORE INTO ventas_codigos_unidad (codigo, venta_id)
  SELECT upper(trim(u.value)), NEW.id
  FROM json_each(NEW.items) i,
       json_each(CASE WHEN i.type = 'object' THEN i.value ELSE '{}' END, '$.unidades') u
  WHERE u.type = 'text' AND trim(u.value) <> '';
END;
