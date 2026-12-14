export const LIMITE_RETIRO_LOCAL = 500;
export const MOTIVO_RETIRO_LOCAL = 'Baja por ingreso en el local equivocado';
export const RETIRO_NO_COINCIDE = 'El stock cambió o sus etiquetas no coinciden con las existencias.';

export interface ExistenciasConfirmadas {
  id: string;
  stock: number;
}
