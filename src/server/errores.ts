/** Error con código HTTP y un mensaje en español que se muestra tal cual al usuario. */
export class ErrorApi extends Error {
  constructor(
    public status: number,
    mensaje: string,
    public codigo?: string
  ) {
    super(mensaje);
    this.name = 'ErrorApi';
  }
}

/** D1 y el adaptador de autenticación pueden envolver el error original. */
export function esCuotaD1Agotada(error: unknown): boolean {
  for (let nivel = 0; error instanceof Error && nivel < 5; nivel++, error = error.cause) {
    if (/exceeded D1.s free tier daily row (read|write) limit/i.test(error.message)) return true;
  }
  return false;
}

export function baseDatosNoDisponible(): ErrorApi {
  return new ErrorApi(
    503,
    'Sin conexión con la base de datos. Puedes registrar ventas en un equipo preparado para trabajar sin conexión.',
    'base_datos_no_disponible'
  );
}
