import { BadRequestException } from '@nestjs/common';
import type { Request } from 'express';
import type { UsuarioSesion } from '../auth/guards/sesion.guard';
import { Role } from '../../common/enums/roles.enum';

export type RequestConUsuario = Request & { user: UsuarioSesion };

export const esAdmin = (actor: UsuarioSesion) => actor.rol === Role.ADMINISTRADOR;

/** Edad en meses de una plantación a la fecha `referencia` (expresión SQL). */
export const edadMesesSql = (fechaSiembra: string, referencia = 'current_date') =>
  `(extract(year FROM age(${referencia}, ${fechaSiembra})) * 12
    + extract(month FROM age(${referencia}, ${fechaSiembra})))::int`;

/** Escapa los comodines de LIKE para que «%» o «_» se busquen literalmente. */
export const escaparLike = (texto: string) => texto.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Valida un rango de fechas AAAA-MM-DD y su tamaño máximo en días. */
export function validarRango(desde: string, hasta: string, maxDias = 100) {
  const dias = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000;
  if (dias < 0) throw new BadRequestException('La fecha final no puede ser anterior a la inicial');
  if (dias > maxDias) throw new BadRequestException(`El rango no puede superar ${maxDias} días`);
}

/** Suma días a una fecha AAAA-MM-DD sin pasar por la zona horaria local. */
export function sumarDias(fecha: string, dias: number) {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });
