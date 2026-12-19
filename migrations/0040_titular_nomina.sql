ALTER TABLE empleados ADD COLUMN pago_titular TEXT CHECK (length(trim(pago_titular)) BETWEEN 1 AND 120);
