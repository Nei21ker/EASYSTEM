import { ErrorApi } from '../errores';
import type { Entorno } from '../entorno';
import { exigirRol, type Sesion } from '../authz';
import { verificarClave } from '../password';

const VENTANA_MS = 15 * 60 * 1000;
const MAX_INTENTOS = 5;

export async function exigirConfirmacionReseteoVentas(env: Entorno, sesion: Sesion, confirmacion?: string, clave?: string): Promise<void> {
  exigirRol(sesion, ['administrador']);
  if (confirmacion?.trim() !== 'RESETEAR' || !clave) {
    throw new ErrorApi(400, 'Escribe RESETEAR e introduce tu contraseña de administrador.', 'confirmacion_reseteo_requerida');
  }

  const llave = 'reset-ventas:' + sesion.userId;
  const ahora = Date.now();
  const limite = ahora - VENTANA_MS;
  const intento = await env.DB.prepare(`INSERT INTO rateLimit (id, key, count, lastRequest) VALUES (?, ?, 1, ?)
    ON CONFLICT (key) DO UPDATE SET count = CASE WHEN lastRequest <= ? THEN 1 ELSE count + 1 END, lastRequest = ?
    WHERE rateLimit.count < ? OR rateLimit.lastRequest <= ?
    RETURNING count`)
    .bind(llave, llave, ahora, limite, ahora, MAX_INTENTOS, limite).first<{ count: number }>();
  if (!intento) throw new ErrorApi(429, 'Demasiados intentos. Espera 15 minutos antes de volver a intentar.', 'demasiados_intentos');

  const cuenta = await env.DB.prepare("SELECT password FROM account WHERE userId = ? AND providerId = 'credential'")
    .bind(sesion.userId).first<{ password: string | null }>();
  if (!cuenta?.password || !(await verificarClave(clave, cuenta.password))) {
    throw new ErrorApi(403, 'La contraseña del administrador no es correcta.', 'clave_reseteo_incorrecta');
  }

  await env.DB.prepare('DELETE FROM rateLimit WHERE key = ?').bind(llave).run();
}
