// Estado de la cuenta de quien pregunta (equivale a la función estado_cuenta() de Postgres).
// A diferencia del resto de la API NO lanza cuando el usuario está bloqueado: responde el motivo para que la
// pantalla pueda llevarlo a /subscription-suspended o al inicio de sesión con el mensaje correcto.
import { localVigente, puedeOperarLocalRestringido } from '../../lib/constantes-locales';
import { esSinLocal, idDeVista, leerSesionYPerfil } from '../authz';
import { leerVistaPorRol } from '../vistaPorRol';
import type { VistaPorRol } from '../../utils/vistaPorRol';
import type { Entorno } from '../entorno';
import { cargarLocales } from '../repos/locales';

export type MotivoBloqueo = 'ok' | 'local_suspendido' | 'usuario_inactivo' | 'sesion_cerrada' | 'sin_perfil';

export interface EstadoCuenta {
  acceso: boolean;
  motivo: MotivoBloqueo;
  vistaPorRol?: VistaPorRol;
  /** Datos del usuario (la interfaz arma la sesión con esto) */
  usuario?: {
    id: string; email: string; nombre: string; rol: string; local_id: string | null; status: string;
    /** La clave actual es temporal: la interfaz obliga a cambiarla antes de seguir */
    debe_cambiar_clave: boolean;
    /** Cuándo empezó esta sesión (ISO) y cuándo se creó la cuenta: se muestran en el perfil */
    sesion_iniciada_en: string;
    creado_en: string;
  };
  rol?: string;
  local_id?: string | null;
  local_nombre?: string;
  subscription_status?: string;
  subscription_expires_at?: string | null;
}

export async function estadoCuenta(env: Entorno, request: Request): Promise<EstadoCuenta> {
  const { userId, sesionId, emitidaMs, perfil } = await leerSesionYPerfil(env, request);
  if (!perfil) return { acceso: false, motivo: 'sin_perfil' };

  const vigente = perfil.status === 'active' && (!perfil.last_force_logout_at || emitidaMs >= Date.parse(perfil.last_force_logout_at));
  const vista = vigente ? await leerVistaPorRol(env, request, { rol: perfil.rol, sesionId, debeCambiarClave: perfil.debe_cambiar_clave === 1 }) : null;
  const rol = vista?.rol ?? perfil.rol;
  const localId = vista ? vista.localId : perfil.local_id;
  const id = vista ? idDeVista(userId) : userId;
  const locales = await cargarLocales(env);
  const local = localId ? locales.find((l) => l.id === localId) : undefined;

  let motivo: MotivoBloqueo = 'ok';
  if (perfil.status !== 'active') {
    motivo = 'usuario_inactivo';
  } else if (perfil.last_force_logout_at && emitidaMs < Date.parse(perfil.last_force_logout_at)) {
    motivo = 'sesion_cerrada';
  } else if (rol === 'administrador') {
    motivo = 'ok'; // el administrador nunca queda bloqueado por una suscripción
  } else if (esSinLocal(rol, localId)) {
    if (!locales.some((l) => (rol === 'contador' || puedeOperarLocalRestringido(l.id, rol, id)) && localVigente(l))) motivo = 'local_suspendido';
  } else if (!local || !puedeOperarLocalRestringido(local.id, rol, id) || !localVigente(local)) {
    motivo = 'local_suspendido';
  }

  return {
    acceso: motivo === 'ok',
    motivo,
    ...(vista ? { vistaPorRol: vista } : {}),
    usuario: {
      id, email: perfil.email, nombre: perfil.nombre, rol, local_id: localId, status: perfil.status,
      debe_cambiar_clave: perfil.debe_cambiar_clave === 1,
      sesion_iniciada_en: new Date(emitidaMs).toISOString(),
      creado_en: perfil.created_at,
    },
    rol,
    local_id: localId,
    local_nombre: local?.nombre,
    subscription_status: local?.subscription_status,
    subscription_expires_at: local?.subscription_expires_at ?? null,
  };
}
