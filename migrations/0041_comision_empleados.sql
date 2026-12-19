ALTER TABLE empleados ADD COLUMN comision_por_venta TEXT CHECK (length(trim(comision_por_venta)) BETWEEN 1 AND 200);
