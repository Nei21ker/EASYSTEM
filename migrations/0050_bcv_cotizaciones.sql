CREATE TABLE tasas_bcv_publicadas (
  fecha_valor TEXT PRIMARY KEY,
  tasa REAL NOT NULL CHECK (tasa > 0 AND tasa < 10000000),
  fuente TEXT NOT NULL,
  confirmada_en TEXT NOT NULL
);
