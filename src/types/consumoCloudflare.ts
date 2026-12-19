export interface CupoCloudflare {
  usadas: number;
  limite: number;
  restantes: number;
}

export type ConsumoCloudflare =
  | { estado: 'sin_configurar' }
  | {
      estado: 'disponible';
      reinicio: string;
      consultadoEn: string;
      lectura: CupoCloudflare;
      escritura: CupoCloudflare;
      consultas: { lectura: number; escritura: number };
    };
