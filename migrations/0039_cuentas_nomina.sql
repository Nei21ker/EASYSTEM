ALTER TABLE empleados ADD COLUMN pago_tipo_cuenta TEXT CHECK (pago_tipo_cuenta IN ('CORRIENTE', 'AHORRO'));
ALTER TABLE empleados ADD COLUMN pago_numero_cuenta TEXT CHECK (length(pago_numero_cuenta) = 20 AND pago_numero_cuenta NOT GLOB '*[^0-9]*');
ALTER TABLE empleados ADD COLUMN referencia_semanal_eur REAL CHECK (referencia_semanal_eur > 0 AND referencia_semanal_eur <= 100000);
