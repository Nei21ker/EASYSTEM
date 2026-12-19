export const MOTIVO_ELIMINAR_UNIDAD = 'Unidad eliminada desde Productos';
export const MAX_UNIDADES_BAJA_PRODUCTO = 500;
export type UnidadParaEliminar = {
  productoId: string;
  localId: string;
} & ({ codigo: string } | { codigos: string[] });
