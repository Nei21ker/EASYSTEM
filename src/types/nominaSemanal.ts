export interface TasaEuroNomina {
  fecha_valor: string;
  tasa: number;
  fuente: 'BCV Today' | 'DolarApi' | 'Confirmada por gerencia' | 'Demo';
}

export interface PagoSemanal {
  empleado_id: string;
  semana_inicio: string;
  local_id: string;
  dias: number;
  tarifa_diaria_eur: number | null;
  total_eur: number | null;
  total_bs: number | null;
  tasa_eur: number | null;
  fecha_valor: string | null;
  fecha_pago: string | null;
  pagado_en: string | null;
  referencia: string | null;
  comprobante_path: string | null;
  descuento_moneda?: DescuentoNomina['moneda'] | null;
  descuento_monto?: number | null;
  descuentos_json?: string | null;
  tasa_usd_descuento?: number | null;
}

export interface DescuentoNomina {
  moneda: 'EUR' | 'BS';
  monto: number;
}

export interface DescuentosNomina {
  bs: number | null;
  divisa: { moneda: 'EUR' | 'USD'; monto: number } | null;
}

export interface NominaSemanal {
  pagos: PagoSemanal[];
  fechaPago: string;
  fechaValor: string;
  tasa: TasaEuroNomina | null;
  tasaReferencia?: TasaEuroNomina | null;
  tasaUsd?: number | null;
  pagoSistema?: {
    fecha: string;
    montoUsdt: number;
    titular: string;
    cuenta: string;
    cedula: string;
    telefono: string;
  };
}

export interface DatosPagoSemanal {
  empleadoId: string;
  inicio: string;
  dias: number;
  descuento?: DescuentoNomina | null;
  descuentos?: DescuentosNomina;
  confirmar?: { fechaPago: string; tarifa: number; tasa: number; totalEuros?: number; totalBs?: number; referencia?: string; comprobantePath?: string };
}
