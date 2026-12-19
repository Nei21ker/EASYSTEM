CREATE INDEX IF NOT EXISTS productos_nombre_idx ON productos (nombre);
CREATE INDEX IF NOT EXISTS unidades_por_imprimir_idx ON unidades_producto (local_id, estado, created_at) WHERE impresa_en IS NULL;
CREATE INDEX IF NOT EXISTS unidades_local_estado_codigo_idx ON unidades_producto (local_id, estado, codigo);
