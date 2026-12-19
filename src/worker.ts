// Punto de entrada del Worker: atiende las peticiones con Astro (igual que antes) y, además, corre las tareas programadas (cron).
import { handle } from '@astrojs/cloudflare/handler';
import { conCabecerasDeSeguridad } from './server/cabeceras';
import type { Entorno } from './server/entorno';
import { actualizarTasaDesdeBcv, prepararTasaBcvSiguiente } from './server/servicios/tasaBcv';

const HORARIOS_PREPARACION = new Set(['0 21-23 * * MON-FRI', '0 0 * * TUE-SAT']);

export default {
  // Toda respuesta que pasa por el Worker (API, archivos, redirecciones) sale con las cabeceras de seguridad
  fetch: async (...args: Parameters<typeof handle>) => conCabecerasDeSeguridad(await handle(...args)),

  /**
   * Caracas: prepara el siguiente día por la tarde y lo aplica a las 6 a. m., con reintentos.
   */
  async scheduled(evento: { cron: string; scheduledTime: number }, entorno: unknown): Promise<void> {
    const env = entorno as Entorno;
    const ahora = new Date(evento.scheduledTime);
    const preparacion = HORARIOS_PREPARACION.has(evento.cron.toUpperCase());
    const operacion = preparacion ? 'preparacion' : 'aplicacion';
    const r = await (preparacion ? prepararTasaBcvSiguiente : actualizarTasaDesdeBcv)(env, { ahora });
    const comprobante = { operacion, cron: evento.cron, programada: ahora.toISOString(), ...r };
    await env.FOTOS_PRIVADAS.put(`bcv/ultima-${operacion}.json`, JSON.stringify(comprobante)).catch((err: unknown) => {
      console.error('No se pudo conservar el resultado del BCV.', err);
    });
    if (r.resultado === 'error') throw new Error(`Tasa BCV automática: ${r.motivo}`);
    console.log('Tasa BCV automática', comprobante);
  },
};
