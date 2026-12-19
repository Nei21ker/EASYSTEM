-- Los tonos anteriores se siguen leyendo como respaldo. El amarillo anterior era la paleta marrón.
ALTER TABLE locales ADD COLUMN color_interfaz_preferido TEXT
  CHECK (color_interfaz_preferido IN ('azul', 'rojo', 'verde', 'amarillo', 'marron', 'morado', 'gris', 'turquesa'));
