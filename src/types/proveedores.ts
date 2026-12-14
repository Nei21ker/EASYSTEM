export interface AbonoProveedor {
  id: string;
  fecha: string;
  monto_centavos: number;
}

export interface AlertaDeudaProveedor {
  id: string;
  local_id: string;
  nombre: string;
  fecha: string;
  saldo_centavos: number;
}

export interface DeudaProveedor extends AlertaDeudaProveedor {
  monto_centavos: number;
  abonos: AbonoProveedor[];
}

export interface NuevaDeudaProveedor {
  localId: string;
  nombre: string;
  monto: number;
  fecha: string;
  operacionId?: string;
}

export interface NuevoAbonoProveedor {
  monto: number;
  fecha: string;
  operacionId: string;
}

export interface AlertasDeudasProveedores {
  deudas: AlertaDeudaProveedor[];
  hayMas: boolean;
}
