import { z } from 'zod';
import { admiteLocalEnVista, requiereLocalEnVista, type VistaPorRol } from '../../../utils/vistaPorRol';
import { localVigente, puedeOperarLocalRestringido } from '../../../lib/constantes-locales';
import { exigirRol, idDeVista, ROLES } from '../../../server/authz';
import { ErrorApi } from '../../../server/errores';
import { conSesion, leerJson } from '../../../server/http';
import { cargarLocales } from '../../../server/repos/locales';
import { borrarCookieVista, crearCookieVista } from '../../../server/vistaPorRol';

export const prerender = false;

const esquema = z.object({ rol: z.string().max(40), localId: z.string().max(100).nullable() });
const opciones = { gestionarVistaPorRol: true } as const;

export const POST = conSesion(async ({ env, sesion, request }) => {
  exigirRol(sesion, ['administrador']);
  const datos = await leerJson(request, esquema);
  const rol = ROLES.find((r): r is VistaPorRol['rol'] => r === datos.rol && r !== 'administrador');
  if (!rol || !sesion.sesionId || (requiereLocalEnVista(rol) && !datos.localId) ||
      (datos.localId && !admiteLocalEnVista(rol))) {
    throw new ErrorApi(400, 'Selecciona un rol y su local, cuando corresponda.', 'vista_invalida');
  }
  if (datos.localId) {
    const local = (await cargarLocales(env)).find((l) => l.id === datos.localId);
    if (!local || !localVigente(local) || !puedeOperarLocalRestringido(local.id, rol, idDeVista(sesion.userId)) ||
        (rol === 'tecnico' && local.tipo !== 'servicio_tecnico')) {
      throw new ErrorApi(400, 'Selecciona un local vigente para ese rol.', 'local_invalido');
    }
  }
  const vista: VistaPorRol = { rol, localId: datos.localId };
  return Response.json({ vista }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': await crearCookieVista(env, request, sesion.sesionId, vista) } });
}, opciones);

export const DELETE = conSesion(async ({ sesion, request }) => {
  exigirRol(sesion, ['administrador']);
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': borrarCookieVista(request) } });
}, opciones);
