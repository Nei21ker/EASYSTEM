-- La devolución se inserta en el mismo lote que los movimientos de inventario.
-- Vuelve a comprobar el saldo dentro de la escritura, incluso para productos sin códigos.
CREATE TRIGGER trg_devolucion_saldo
BEFORE INSERT ON devoluciones
BEGIN
  SELECT RAISE(ABORT, 'La devolución supera el saldo de la venta.')
  WHERE EXISTS (
    SELECT 1
    FROM json_each(NEW.items_devueltos) AS nuevo
    WHERE (
      SELECT coalesce(sum(item.value ->> 'cantidad'), 0)
      FROM devoluciones AS d, json_each(d.items_devueltos) AS item
      WHERE d.venta_id = NEW.venta_id AND item.value ->> 'producto_id' = nuevo.value ->> 'producto_id'
    ) + (nuevo.value ->> 'cantidad') > (
      SELECT coalesce(sum(item.value ->> 'cantidad'), 0)
      FROM ventas AS v, json_each(v.items) AS item
      WHERE v.id = NEW.venta_id AND item.value ->> 'producto_id' = nuevo.value ->> 'producto_id'
    )
  ) OR EXISTS (
    SELECT 1
    FROM json_each(NEW.items_devueltos) AS nuevo, json_each(nuevo.value, '$.unidades') AS pieza
    JOIN devoluciones AS d ON d.venta_id = NEW.venta_id
    JOIN json_each(d.items_devueltos) AS item
    JOIN json_each(item.value, '$.unidades') AS anterior ON anterior.value = pieza.value
  );
END;
