import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import type { Entorno } from '../../server/entorno';

// Las rutas de /api corren en el Worker; el resto del sitio sigue siendo estático.
export const prerender = false;

/** Comprueba que D1 y R2 responden. Pública a propósito (no devuelve datos). */
export const GET: APIRoute = async () => {
  const e = env as unknown as Entorno;
  // SELECT 1 no lee ninguna fila y puede responder aun con el cupo de lectura agotado.
  let d1 = false;
  try {
    await e.DB.prepare('SELECT id FROM locales LIMIT 1').first();
    d1 = true;
  } catch {
    d1 = false;
  }
  // Solo lectura (head): la ruta es pública y escribir en R2 en cada llamada tendría costo
  let r2 = false;
  try {
    await e.FOTOS_PRIVADAS.head('salud/ping');
    r2 = true;
  } catch {
    r2 = false;
  }
  return Response.json({ ok: d1 && r2, d1, r2 }, { status: d1 && r2 ? 200 : 503 });
};
