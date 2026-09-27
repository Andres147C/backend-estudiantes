import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { IsCedulaEcuatoriana } from '../../../common/validators/cedula-ecuatoriana.validator';

/** Recorta espacios y convierte "" en undefined (para que @IsOptional aplique). */
const limpiar = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const recortado = value.trim().replace(/\s+/g, ' ');
  return recortado === '' ? undefined : recortado;
};

const SOLO_LETRAS = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' ]+$/;

export class CrearEstudianteDto {
  @Transform(limpiar)
  @IsCedulaEcuatoriana()
  cedula: string;

  @Transform(limpiar)
  @IsString()
  @Length(2, 100, { message: 'Los nombres deben tener entre 2 y 100 caracteres' })
  @Matches(SOLO_LETRAS, { message: 'Los nombres solo pueden contener letras' })
  nombres: string;

  @Transform(limpiar)
  @IsString()
  @Length(2, 100, { message: 'Los apellidos deben tener entre 2 y 100 caracteres' })
  @Matches(SOLO_LETRAS, { message: 'Los apellidos solo pueden contener letras' })
  apellidos: string;

  // Celular (09XXXXXXXX) o convencional con código de provincia (0[2-7]XXXXXXX).
  @Transform(limpiar)
  @IsOptional()
  @Matches(/^(09\d{8}|0[2-7]\d{7})$/, {
    message: 'Teléfono inválido: celular 09XXXXXXXX o convencional 0[2-7]XXXXXXX',
  })
  telefono?: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Ingrese un correo electrónico válido' })
  @MaxLength(150)
  correo: string;

  @IsInt({ message: 'Seleccione un rol válido' })
  @Min(1, { message: 'Seleccione un rol válido' })
  rol_id: number;

  // Obligatoria para ESTUDIANTE; se ignora para ADMINISTRADOR y DOCENTE.
  @IsOptional()
  @IsInt({ message: 'Seleccione una carrera válida' })
  @Min(1, { message: 'Seleccione una carrera válida' })
  carrera_id?: number | null;
}

// Mismas reglas que al crear, pero todos los campos son opcionales: el
// frontend solo envía los campos que cambiaron (así se puede editar a un
// usuario antiguo aunque su cédula no cumpla la validación actual).
export class ActualizarEstudianteDto {
  @Transform(limpiar)
  @IsOptional()
  @IsCedulaEcuatoriana()
  cedula?: string;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @Length(2, 100, { message: 'Los nombres deben tener entre 2 y 100 caracteres' })
  @Matches(SOLO_LETRAS, { message: 'Los nombres solo pueden contener letras' })
  nombres?: string;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @Length(2, 100, { message: 'Los apellidos deben tener entre 2 y 100 caracteres' })
  @Matches(SOLO_LETRAS, { message: 'Los apellidos solo pueden contener letras' })
  apellidos?: string;

  // null = borrar el teléfono
  @Transform(({ value }) => (value === '' ? null : limpiar({ value })))
  @IsOptional()
  @Matches(/^(09\d{8}|0[2-7]\d{7})$/, {
    message: 'Teléfono inválido: celular 09XXXXXXXX o convencional 0[2-7]XXXXXXX',
  })
  telefono?: string | null;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsOptional()
  @IsEmail({}, { message: 'Ingrese un correo electrónico válido' })
  @MaxLength(150)
  correo?: string;

  @IsOptional()
  @IsInt({ message: 'Seleccione un rol válido' })
  @Min(1, { message: 'Seleccione un rol válido' })
  rol_id?: number;

  @IsOptional()
  @IsInt({ message: 'Seleccione una carrera válida' })
  @Min(1, { message: 'Seleccione una carrera válida' })
  carrera_id?: number | null;
}

/** Conjunto completo de permisos DELEGADOS que debe quedar al usuario. */
export class AsignarPermisosDto {
  @IsArray({ message: 'permisos debe ser una lista de códigos' })
  @ArrayUnique()
  @IsString({ each: true })
  permisos: string[];
}

export class CambiarEstadoDto {
  @IsBoolean({ message: 'El estado debe ser verdadero o falso' })
  activo: boolean;
}
