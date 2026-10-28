import { Role } from '../enums/roles.enum';

/**
 * Correos institucionales de la ULEAM:
 *  - Estudiante: e + su cédula @live.uleam.edu.ec (ej. e2300625098@live.uleam.edu.ec).
 *  - Docente y administrador: nombre.apellido@uleam.edu.ec; se permiten más
 *    partes (nombre.segundo.apellido) y números al final para homónimos.
 */
const ESTUDIANTE = /^e(\d{10})@live\.uleam\.edu\.ec$/;
const PERSONAL = /^[a-z]+(\.[a-z]+)+\d*@uleam\.edu\.ec$/;

export const FORMATO_CORREO: Record<string, string> = {
  [Role.ESTUDIANTE]:
    'e + cédula @live.uleam.edu.ec (ej. e2300625098@live.uleam.edu.ec)',
  [Role.DOCENTE]: 'nombre.apellido@uleam.edu.ec',
  [Role.ADMINISTRADOR]: 'nombre.apellido@uleam.edu.ec',
};

/** Devuelve el error del correo para ese rol, o null si es válido. El correo ya viene en minúsculas. */
export function errorCorreoInstitucional(
  correo: string,
  rol: string,
  cedula?: string | null,
): string | null {
  if (rol === Role.ESTUDIANTE) {
    const coincide = ESTUDIANTE.exec(correo);
    if (!coincide) {
      return `El correo del estudiante debe ser ${FORMATO_CORREO[rol]}`;
    }
    if (cedula && coincide[1] !== cedula) {
      return `El correo del estudiante debe llevar su cédula: e${cedula}@live.uleam.edu.ec`;
    }
    return null;
  }
  if (!PERSONAL.test(correo)) {
    return `El correo de un ${rol.toLowerCase()} debe ser ${FORMATO_CORREO[rol] ?? FORMATO_CORREO[Role.DOCENTE]}`;
  }
  return null;
}
