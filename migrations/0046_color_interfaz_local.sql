ALTER TABLE locales ADD COLUMN color_interfaz TEXT NOT NULL DEFAULT 'azul'
  CHECK (color_interfaz IN ('azul', 'rojo', 'verde', 'amarillo', 'morado', 'gris', 'turquesa'));
