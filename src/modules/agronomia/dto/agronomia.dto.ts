import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** Recorta espacios y convierte "" en undefined (para que @IsOptional aplique). */
const limpiar = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const recortado = value.trim().replace(/\s+/g, ' ');
  return recortado === '' ? undefined : recortado;
};
/** "" o null → undefined en campos numéricos opcionales. */
const vacioANulo = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

const FECHA = { strict: true, strictSeparator: true };
const MSJ_FECHA = { message: 'Fecha inválida (formato AAAA-MM-DD)' };
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const MSJ_HORA = { message: 'Hora inválida (formato HH:MM)' };

export const ETAPAS_LOTE = ['PREPARACION_TERRENO', 'PLANTADO'] as const;
export const CATEGORIAS_INSUMO = [
  'FERTILIZANTE',
  'ABONO',
  'PLAGUICIDA',
  'AGUA',
  'SEMILLA',
  'HERRAMIENTA',
  'OTRO',
] as const;
export const PRIORIDADES = ['ALTA', 'MEDIA', 'BAJA'] as const;
export const ESTADOS_TAREA = ['PENDIENTE', 'EN_PROCESO', 'FINALIZADA'] as const;

// ------------------------------------------------------------------ rangos

export class RangoFechasDto {
  @IsISO8601(FECHA, MSJ_FECHA)
  desde: string;

  @IsISO8601(FECHA, MSJ_FECHA)
  hasta: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  lote_id?: number;
}

// ------------------------------------------------------------------ lotes

export class CrearLoteDto {
  @Transform(limpiar)
  @IsString()
  @Length(1, 50, { message: 'El código debe tener entre 1 y 50 caracteres' })
  codigo_lote: string;

  @Transform(limpiar)
  @IsString()
  @Length(2, 100, { message: 'El nombre debe tener entre 2 y 100 caracteres' })
  nombre_lote: string;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(150)
  ubicacion?: string;

  @Transform(vacioANulo)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Área inválida' })
  @IsPositive({ message: 'El área debe ser mayor que cero' })
  area_hectareas?: number;

  @IsIn(ETAPAS_LOTE, { message: 'Etapa inválida' })
  etapa: (typeof ETAPAS_LOTE)[number];

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt({ message: 'El número de árboles debe ser entero' })
  @Min(0)
  @Max(1000000)
  cantidad_arboles?: number;

  /** Fecha exacta de siembra. Si no se conoce, se envía la edad. */
  @Transform(limpiar)
  @IsOptional()
  @IsISO8601(FECHA, MSJ_FECHA)
  fecha_siembra?: string;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(80)
  edad_anios?: number;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(11)
  edad_meses?: number;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(60)
  variedad?: string;
}

export class ActualizarLoteDto extends CrearLoteDto {
  @IsOptional()
  @IsIn(['ACTIVO', 'INACTIVO'], { message: 'Estado inválido' })
  estado?: 'ACTIVO' | 'INACTIVO';
}

// ---------------------------------------------------------- planificaciones

export class InsumoPlanificadoDto {
  @IsInt()
  insumo_id: number;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Cantidad inválida' })
  @IsPositive({ message: 'La cantidad debe ser mayor que cero' })
  cantidad: number;
}

export class RepeticionDto {
  @IsInt()
  @Min(1, { message: 'Repetir cada al menos 1 día' })
  @Max(365)
  cada_dias: number;

  @IsISO8601(FECHA, MSJ_FECHA)
  hasta: string;
}

export class CrearPlanificacionDto {
  @Transform(limpiar)
  @IsString()
  @Length(2, 150, { message: 'El título debe tener entre 2 y 150 caracteres' })
  titulo: string;

  @IsInt({ message: 'Seleccione el tipo de actividad' })
  tipo_tarea_id: number;

  @IsInt({ message: 'Seleccione el lote' })
  lote_id: number;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  planta_id?: number;

  @IsISO8601(FECHA, MSJ_FECHA)
  fecha: string;

  @Transform(limpiar)
  @IsOptional()
  @IsISO8601(FECHA, MSJ_FECHA)
  fecha_fin?: string;

  @Transform(limpiar)
  @IsOptional()
  @Matches(HORA, MSJ_HORA)
  hora_inicio?: string;

  @Transform(limpiar)
  @IsOptional()
  @Matches(HORA, MSJ_HORA)
  hora_fin?: string;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacion?: string;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  recomendacion_id?: number;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  curso_id?: number;

  /** Estudiantes a los que se asigna de una vez (vacío = se asigna después). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  estudiantes?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => InsumoPlanificadoDto)
  insumos?: InsumoPlanificadoDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => RepeticionDto)
  repetir?: RepeticionDto;
}

export class ActualizarPlanificacionDto {
  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @Length(2, 150, { message: 'El título debe tener entre 2 y 150 caracteres' })
  titulo?: string;

  @IsOptional()
  @IsISO8601(FECHA, MSJ_FECHA)
  fecha?: string;

  /** null quita la fecha final (la actividad dura un solo día). */
  @IsOptional()
  @IsISO8601(FECHA, MSJ_FECHA)
  fecha_fin?: string | null;

  @IsOptional()
  @Matches(HORA, MSJ_HORA)
  hora_inicio?: string | null;

  @IsOptional()
  @Matches(HORA, MSJ_HORA)
  hora_fin?: string | null;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacion?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => InsumoPlanificadoDto)
  insumos?: InsumoPlanificadoDto[];
}

export class AsignarEstudiantesDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  estudiantes: number[];

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  curso_id?: number;
}

export class DescartarSugerenciaDto {
  @IsInt()
  lote_id: number;

  @IsInt()
  recomendacion_id: number;

  /** Cualquier fecha del mes que se descarta. */
  @IsISO8601(FECHA, MSJ_FECHA)
  fecha: string;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

// ------------------------------------------------------------------ insumos

export class CrearInsumoDto {
  @Transform(limpiar)
  @IsString()
  @Length(2, 100, { message: 'El nombre debe tener entre 2 y 100 caracteres' })
  nombre: string;

  @IsIn(CATEGORIAS_INSUMO, { message: 'Categoría inválida' })
  categoria: (typeof CATEGORIAS_INSUMO)[number];

  @Transform(limpiar)
  @IsString()
  @Length(1, 20, { message: 'Indique la unidad (kg, L, unidad…)' })
  unidad: string;

  @Transform(vacioANulo)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  stock_inicial?: number;

  @Transform(vacioANulo)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  stock_minimo?: number;
}

export class ActualizarInsumoDto {
  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @Length(2, 100, { message: 'El nombre debe tener entre 2 y 100 caracteres' })
  nombre?: string;

  @IsOptional()
  @IsIn(CATEGORIAS_INSUMO, { message: 'Categoría inválida' })
  categoria?: (typeof CATEGORIAS_INSUMO)[number];

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @Length(1, 20)
  unidad?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  stock_minimo?: number;

  @IsOptional()
  @IsIn(['ACTIVO', 'INACTIVO'], { message: 'Estado inválido' })
  estado?: 'ACTIVO' | 'INACTIVO';
}

export class MovimientoInsumoDto {
  /** ENTRADA suma al stock; AJUSTE fija el stock contado físicamente. */
  @IsIn(['ENTRADA', 'AJUSTE'], { message: 'Tipo de movimiento inválido' })
  tipo: 'ENTRADA' | 'AJUSTE';

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Cantidad inválida' })
  @Min(0)
  cantidad: number;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacion?: string;
}

// ------------------------------------------------------------------- cursos

export class CrearCursoDto {
  @Transform(limpiar)
  @IsString()
  @Length(2, 100, { message: 'El nombre debe tener entre 2 y 100 caracteres' })
  nombre: string;

  @IsInt({ message: 'Seleccione la carrera' })
  carrera_id: number;

  @Transform(limpiar)
  @IsString()
  @Matches(/^\d{4}-(1|2)$/, { message: 'Periodo inválido (ej. 2026-2)' })
  periodo: string;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  semestre?: number;

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(5)
  paralelo?: string;
}

export class ActualizarCursoDto extends CrearCursoDto {
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

export class EstudiantesCursoDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  estudiantes: number[];
}

// ---------------------------------------------------------- recomendaciones

export class RecomendacionDto {
  @Transform(limpiar)
  @IsString()
  @Length(3, 150, { message: 'El título debe tener entre 3 y 150 caracteres' })
  titulo: string;

  @Transform(limpiar)
  @IsString()
  @Length(3, 2000, { message: 'Describa la recomendación' })
  descripcion: string;

  @IsInt({ message: 'Seleccione el tipo de actividad' })
  tipo_tarea_id: number;

  @IsIn(ETAPAS_LOTE, { message: 'Etapa inválida' })
  etapa_lote: (typeof ETAPAS_LOTE)[number];

  @IsInt()
  @Min(0)
  edad_min_meses: number;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  @Min(0)
  edad_max_meses?: number;

  @IsInt()
  @Min(1)
  @Max(12)
  mes_inicio: number;

  @IsInt()
  @Min(1)
  @Max(12)
  mes_fin: number;

  @Transform(vacioANulo)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  frecuencia_dias?: number;

  @IsIn(PRIORIDADES, { message: 'Prioridad inválida' })
  prioridad: (typeof PRIORIDADES)[number];

  @Transform(limpiar)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fuente?: string;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

// ------------------------------------------------------------------- tareas

export class EstadoTareaDto {
  @IsIn(ESTADOS_TAREA, { message: 'Estado inválido' })
  estado: (typeof ESTADOS_TAREA)[number];
}

export class ConsumoInsumoDto {
  @IsInt()
  insumo_id: number;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Cantidad inválida' })
  @Min(0)
  cantidad_usada: number;
}
