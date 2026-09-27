import { registerDecorator, ValidationOptions } from 'class-validator';

/** Códigos de provincia: 01–24 (provincias) y 30 (ecuatorianos en el exterior / extranjeros). */
const PROVINCIA_EXTRANJEROS = 30;
const COEFICIENTES = [2, 1, 2, 1, 2, 1, 2, 1, 2];

/**
 * Valida una cédula ecuatoriana de persona natural:
 *  - 10 dígitos.
 *  - Dos primeros dígitos = provincia (01–24) o 30.
 *  - Tercer dígito < 6 (persona natural).
 *  - Dígito verificador según el algoritmo módulo 10 del Registro Civil.
 */
export function esCedulaEcuatoriana(valor: unknown): boolean {
  if (typeof valor !== 'string' || !/^\d{10}$/.test(valor)) return false;

  const provincia = Number(valor.slice(0, 2));
  if (!((provincia >= 1 && provincia <= 24) || provincia === PROVINCIA_EXTRANJEROS)) {
    return false;
  }

  if (Number(valor[2]) >= 6) return false;

  const suma = COEFICIENTES.reduce((acc, coef, i) => {
    const producto = Number(valor[i]) * coef;
    return acc + (producto > 9 ? producto - 9 : producto);
  }, 0);
  const verificador = (10 - (suma % 10)) % 10;

  return verificador === Number(valor[9]);
}

export function IsCedulaEcuatoriana(opciones?: ValidationOptions) {
  return (objeto: object, propiedad: string) =>
    registerDecorator({
      name: 'isCedulaEcuatoriana',
      target: objeto.constructor,
      propertyName: propiedad,
      options: {
        message:
          'La cédula no es válida (10 dígitos, provincia 01–24 o 30, dígito verificador correcto)',
        ...opciones,
      },
      validator: { validate: esCedulaEcuatoriana },
    });
}
