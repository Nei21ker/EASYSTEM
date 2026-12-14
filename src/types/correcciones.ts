import type { MonedaPrecio } from '../utils/precioBs';

export const LIMITE_CORRECCION = 50;

export interface PiezaPendienteCorreccion {
  codigo: string;
  producto_origen: string;
}

export interface GrupoCorreccion {
  id: string;
  producto_nombre: string;
  codigos: string[];
  fecha: string;
}

export interface EstadoCorrecciones {
  pendientes: PiezaPendienteCorreccion[];
  grupos: GrupoCorreccion[];
  masPendientes: boolean;
}

export interface AltaCorreccion {
  localId: string;
  codigos: string[];
  nombre: string;
  categoria: string;
  modeloId?: string;
  precio: number;
  moneda: MonedaPrecio;
}

export interface ReingresoCorreccion {
  localId: string;
  codigos: string[];
  productoId: string;
  precio: number;
  moneda: MonedaPrecio;
  confirmarPrecio?: boolean;
}
