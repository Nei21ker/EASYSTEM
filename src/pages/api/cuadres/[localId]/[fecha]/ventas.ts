import { conSesion } from '../../../../../server/http';
import { listarVentasDelCuadre } from '../../../../../server/servicios/cuadres';

export const prerender = false;

export const GET = conSesion(({ env, sesion, params }) => listarVentasDelCuadre(env, sesion, params.localId as string, params.fecha as string));
