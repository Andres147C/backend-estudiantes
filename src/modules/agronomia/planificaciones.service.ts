import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { UsuarioSesion } from '../auth/guards/sesion.guard';
import {
  ActualizarPlanificacionDto,
  AsignarEstudiantesDto,
  CrearPlanificacionDto,
  DescartarSugerenciaDto,
  InsumoPlanificadoDto,
} from './dto/agronomia.dto';
import { edadMesesSql, esAdmin, sumarDias, validarRango } from './comun';

/** Máximo de eventos que crea una repetición. */
const MAX_REPETICIONES = 60;

const SELECT_PLANIFICACION = `
  SELECT p.id, p.titulo, p.tipo_tarea_id, tt.nombre_tarea AS tipo, tt.color, tt.consume_insumos,
         p.lote_id, l.nombre_lote AS lote, p.planta_id, pl.codigo_planta AS planta,
         p.curso_id, c.nombre AS curso, p.fecha::text AS fecha, p.fecha_fin::text AS fecha_fin,
         to_char(p.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(p.hora_fin, 'HH24:MI') AS hora_fin,
         p.serie_id, p.recomendacion_id, r.titulo AS recomendacion, p.estado, p.observacion,
         u.nombres || ' ' || u.apellidos AS creado_por,
         coalesce((SELECT json_agg(json_build_object('insumo_id', i.id, 'nombre', i.nombre, 'unidad', i.unidad,
                                                     'cantidad', pi.cantidad_planificada::float8,
                                                     'stock', i.stock_actual::float8) ORDER BY i.nombre)
                     FROM planificacion_insumos pi JOIN insumos i ON i.id = pi.insumo_id
                    WHERE pi.planificacion_id = p.id), '[]') AS insumos,
         coalesce((SELECT json_agg(json_build_object('tarea_id', t.id, 'usuario_id', e.id,
                                                     'nombre', e.nombres || ' ' || e.apellidos,
                                                     'estado', t.estado) ORDER BY e.apellidos, e.nombres)
                     FROM tareas t JOIN usuarios e ON e.id = t.usuario_id
                    WHERE t.planificacion_id = p.id AND t.estado <> 'CANCELADA'), '[]') AS asignados
    FROM planificaciones p
    JOIN tipos_tarea tt ON tt.id = p.tipo_tarea_id
    JOIN lotes l ON l.id = p.lote_id
    LEFT JOIN plantas pl ON pl.id = p.planta_id
    LEFT JOIN cursos c ON c.id = p.curso_id
    LEFT JOIN recomendaciones r ON r.id = p.recomendacion_id
    LEFT JOIN usuarios u ON u.id = p.creado_por`;

/**
 * Calendario de actividades.
 *
 *  planificaciones = el evento (qué, dónde, cuándo y qué insumos se gastarán).
 *  tareas          = la asignación del evento a cada estudiante (lo que ve
 *                    en «Mis tareas» de la app móvil). Sin tareas = sin asignar.
 */
@Injectable()
export class PlanificacionesService {
  constructor(private readonly db: DataSource) {}

  listar(desde: string, hasta: string, loteId?: number) {
    validarRango(desde, hasta);
    return this.db.query(
      `${SELECT_PLANIFICACION}
        WHERE p.estado = 'ACTIVA' AND p.fecha <= $2 AND coalesce(p.fecha_fin, p.fecha) >= $1
          AND ($3::int IS NULL OR p.lote_id = $3)
        ORDER BY p.fecha, p.hora_inicio NULLS FIRST, p.id`,
      [desde, hasta, loteId ?? null],
    );
  }

  async obtener(id: number, m: EntityManager | DataSource = this.db) {
    const [planificacion] = await m.query(`${SELECT_PLANIFICACION} WHERE p.id = $1`, [id]);
    if (!planificacion) throw new NotFoundException('Actividad no encontrada');
    return planificacion;
  }

  // ------------------------------------------------------------ validaciones

  /** Comprueba que todos sean estudiantes activos. */
  private async validarEstudiantes(m: EntityManager, ids: number[]) {
    if (!ids.length) return;
    const validos: { id: number }[] = await m.query(
      `SELECT u.id FROM usuarios u JOIN roles r ON r.id = u.rol_id
        WHERE u.id = ANY($1) AND u.activo AND r.nombre_rol = 'ESTUDIANTE'`,
      [ids],
    );
    if (validos.length !== ids.length) {
      throw new BadRequestException('Solo se pueden asignar estudiantes activos');
    }
  }

  /** Un docente solo usa sus propios cursos. Devuelve los estudiantes del curso. */
  private async estudiantesDelCurso(m: EntityManager, actor: UsuarioSesion, cursoId: number) {
    const [curso] = await m.query(`SELECT docente_id FROM cursos WHERE id = $1`, [cursoId]);
    if (!curso) throw new BadRequestException('El curso no existe');
    if (!esAdmin(actor) && curso.docente_id !== actor.sub) {
      throw new ForbiddenException('Solo puedes usar tus propios cursos');
    }
    const filas: { estudiante_id: number }[] = await m.query(
      `SELECT ce.estudiante_id FROM curso_estudiantes ce JOIN usuarios u ON u.id = ce.estudiante_id
        WHERE ce.curso_id = $1 AND u.activo`,
      [cursoId],
    );
    return filas.map((f) => f.estudiante_id);
  }

  private validarHoras(inicio?: string | null, fin?: string | null) {
    if (fin && !inicio) throw new BadRequestException('Indique también la hora de inicio');
    if (inicio && fin && fin <= inicio) {
      throw new BadRequestException('La hora final debe ser posterior a la hora inicial');
    }
  }

  private async guardarInsumos(m: EntityManager, planificacionId: number, insumos: InsumoPlanificadoDto[]) {
    const ids = insumos.map((i) => i.insumo_id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Un insumo está repetido en la lista');
    }
    await m.query(`DELETE FROM planificacion_insumos WHERE planificacion_id = $1`, [planificacionId]);
    for (const insumo of insumos) {
      const insertado: unknown[] = await m.query(
        `INSERT INTO planificacion_insumos (planificacion_id, insumo_id, cantidad_planificada)
         SELECT $1, id, $3 FROM insumos WHERE id = $2 AND estado = 'ACTIVO'
         RETURNING insumo_id`,
        [planificacionId, insumo.insumo_id, insumo.cantidad],
      );
      if (!insertado.length) throw new BadRequestException('Uno de los insumos no existe o está inactivo');
    }
  }

  /** Crea una tarea por estudiante con las fechas, el lote y el tipo de la planificación. */
  private async crearTareas(m: EntityManager, actor: UsuarioSesion, planificacionId: number, estudiantes: number[]) {
    if (!estudiantes.length) return;
    await m.query(
      `INSERT INTO tareas (lote_id, planta_id, usuario_id, tipo_tarea_id, fecha_inicio, fecha_fin,
                           estado, observacion, planificacion_id, asignado_por)
       SELECT p.lote_id, p.planta_id, e.id, p.tipo_tarea_id, p.fecha, coalesce(p.fecha_fin, p.fecha),
              'PENDIENTE', coalesce(p.observacion, p.titulo), p.id, $3
         FROM planificaciones p, unnest($2::int[]) AS e(id)
        WHERE p.id = $1`,
      [planificacionId, estudiantes, actor.sub],
    );
  }

  // ------------------------------------------------------------------ crear

  async crear(actor: UsuarioSesion, dto: CrearPlanificacionDto) {
    if (dto.fecha_fin && dto.fecha_fin < dto.fecha) {
      throw new BadRequestException('La fecha final no puede ser anterior a la inicial');
    }
    this.validarHoras(dto.hora_inicio, dto.hora_fin);

    // Fechas de cada evento (uno solo, o la serie si se repite).
    const fechas = [dto.fecha];
    if (dto.repetir) {
      if (dto.repetir.hasta < dto.fecha) {
        throw new BadRequestException('La repetición debe terminar después de la primera fecha');
      }
      let siguiente = sumarDias(dto.fecha, dto.repetir.cada_dias);
      while (siguiente <= dto.repetir.hasta) {
        fechas.push(siguiente);
        if (fechas.length > MAX_REPETICIONES) {
          throw new BadRequestException(`La repetición no puede crear más de ${MAX_REPETICIONES} actividades`);
        }
        siguiente = sumarDias(siguiente, dto.repetir.cada_dias);
      }
    }
    const duracion = dto.fecha_fin
      ? (Date.parse(dto.fecha_fin) - Date.parse(dto.fecha)) / 86_400_000
      : 0;
    const serieId = fechas.length > 1 ? randomUUID() : null;

    return this.db.transaction(async (m) => {
      const [lote] = await m.query(`SELECT estado FROM lotes WHERE id = $1`, [dto.lote_id]);
      if (!lote) throw new BadRequestException('El lote no existe');
      if (lote.estado !== 'ACTIVO') throw new BadRequestException('El lote está inactivo');

      let estudiantes = dto.estudiantes ?? [];
      if (dto.curso_id) {
        const delCurso = await this.estudiantesDelCurso(m, actor, dto.curso_id);
        if (!dto.estudiantes) estudiantes = delCurso;
      }
      await this.validarEstudiantes(m, estudiantes);

      const ids: number[] = [];
      for (const fecha of fechas) {
        const [{ id }] = await m.query(
          `INSERT INTO planificaciones (titulo, tipo_tarea_id, lote_id, planta_id, curso_id, fecha, fecha_fin,
                                        hora_inicio, hora_fin, serie_id, recomendacion_id, observacion, creado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [
            dto.titulo, dto.tipo_tarea_id, dto.lote_id, dto.planta_id ?? null, dto.curso_id ?? null,
            fecha, duracion ? sumarDias(fecha, duracion) : null, dto.hora_inicio ?? null,
            dto.hora_fin ?? null, serieId, dto.recomendacion_id ?? null, dto.observacion ?? null, actor.sub,
          ],
        );
        if (dto.insumos?.length) await this.guardarInsumos(m, id, dto.insumos);
        await this.crearTareas(m, actor, id, estudiantes);
        ids.push(id);
      }
      return { creadas: ids.length, ids, planificacion: await this.obtener(ids[0], m) };
    });
  }

  // ------------------------------------------------------------- actualizar

  async actualizar(id: number, dto: ActualizarPlanificacionDto) {
    return this.db.transaction(async (m) => {
      const actual = await this.obtener(id, m);
      if (actual.estado !== 'ACTIVA') throw new BadRequestException('La actividad está cancelada');

      const fecha = dto.fecha ?? actual.fecha;
      const fechaFin = dto.fecha_fin === undefined ? actual.fecha_fin : dto.fecha_fin;
      const horaInicio = dto.hora_inicio === undefined ? actual.hora_inicio : dto.hora_inicio;
      const horaFin = dto.hora_fin === undefined ? actual.hora_fin : dto.hora_fin;
      if (fechaFin && fechaFin < fecha) {
        throw new BadRequestException('La fecha final no puede ser anterior a la inicial');
      }
      this.validarHoras(horaInicio, horaFin);

      await m.query(
        `UPDATE planificaciones SET titulo = $2, fecha = $3, fecha_fin = $4, hora_inicio = $5, hora_fin = $6,
                observacion = $7 WHERE id = $1`,
        [id, dto.titulo ?? actual.titulo, fecha, fechaFin, horaInicio, horaFin,
         dto.observacion === undefined ? actual.observacion : dto.observacion],
      );
      // Las asignaciones que aún no terminan se mueven con la actividad.
      await m.query(
        `UPDATE tareas SET fecha_inicio = $2, fecha_fin = coalesce($3::date, $2::date)
          WHERE planificacion_id = $1 AND estado IN ('PENDIENTE', 'EN_PROCESO')`,
        [id, fecha, fechaFin],
      );
      if (dto.insumos) await this.guardarInsumos(m, id, dto.insumos);
      return this.obtener(id, m);
    });
  }

  /** Reemplaza los estudiantes asignados. No quita a quien ya empezó o registró algo. */
  async asignar(actor: UsuarioSesion, id: number, dto: AsignarEstudiantesDto) {
    return this.db.transaction(async (m) => {
      const actual = await this.obtener(id, m);
      if (actual.estado !== 'ACTIVA') throw new BadRequestException('La actividad está cancelada');
      if (dto.curso_id) await this.estudiantesDelCurso(m, actor, dto.curso_id);
      await this.validarEstudiantes(m, dto.estudiantes);

      const deseados = new Set(dto.estudiantes);
      const actuales: { tarea_id: number; usuario_id: number; nombre: string; estado: string }[] =
        actual.asignados;
      const aQuitar = actuales.filter((a) => !deseados.has(a.usuario_id));
      const aAgregar = dto.estudiantes.filter((e) => !actuales.some((a) => a.usuario_id === e));

      if (aQuitar.length) {
        const bloqueados: { nombre: string }[] = await m.query(
          `SELECT u.nombres || ' ' || u.apellidos AS nombre
             FROM tareas t JOIN usuarios u ON u.id = t.usuario_id
            WHERE t.id = ANY($1)
              AND (t.estado <> 'PENDIENTE'
                   OR EXISTS (SELECT 1 FROM registros r WHERE r.tarea_id = t.id)
                   OR EXISTS (SELECT 1 FROM tarea_insumos ti WHERE ti.tarea_id = t.id))`,
          [aQuitar.map((a) => a.tarea_id)],
        );
        if (bloqueados.length) {
          throw new BadRequestException(
            `No se puede quitar a ${bloqueados.map((b) => b.nombre).join(', ')}: ya empezó la actividad`,
          );
        }
        await m.query(`DELETE FROM tareas WHERE id = ANY($1)`, [aQuitar.map((a) => a.tarea_id)]);
      }
      // Si alguna asignación se había cancelado antes, se elimina para volver a crearla.
      await m.query(
        `DELETE FROM tareas WHERE planificacion_id = $1 AND usuario_id = ANY($2) AND estado = 'CANCELADA'`,
        [id, aAgregar],
      );
      await this.crearTareas(m, actor, id, aAgregar);
      if (dto.curso_id !== undefined) {
        await m.query(`UPDATE planificaciones SET curso_id = $2 WHERE id = $1`, [id, dto.curso_id]);
      }
      return this.obtener(id, m);
    });
  }

  /** Cancela la actividad (y, si se pide, las siguientes de la misma serie). */
  async cancelar(id: number, serie: boolean) {
    return this.db.transaction(async (m) => {
      const actual = await this.obtener(id, m);
      const filas: { id: number }[] = await m.query(
        `UPDATE planificaciones SET estado = 'CANCELADA'
          WHERE estado = 'ACTIVA'
            AND (id = $1 OR ($2 AND serie_id IS NOT NULL AND serie_id = $3 AND fecha >= $4))
          RETURNING id`,
        [id, serie, actual.serie_id, actual.fecha],
      ).then((r: [{ id: number }[], number]) => r[0]);
      await m.query(
        `UPDATE tareas SET estado = 'CANCELADA'
          WHERE planificacion_id = ANY($1) AND estado IN ('PENDIENTE', 'EN_PROCESO')`,
        [filas.map((f) => f.id)],
      );
      return { canceladas: filas.length };
    });
  }

  // ---------------------------------------------------------- sugerencias

  /**
   * Recomendaciones que aplican a cada lote en el rango (desde hoy), según su
   * etapa, la edad que tendrá la plantación ese mes y el mes del año. Se
   * omiten las descartadas y las que ya se planificaron.
   */
  sugerencias(desde: string, hasta: string, loteId?: number) {
    validarRango(desde, hasta);
    return this.db.query(
      `WITH meses AS (
         SELECT generate_series(date_trunc('month', $1::date), $2::date, interval '1 month')::date AS mes
       ), base AS (
         SELECT l.id AS lote_id, l.nombre_lote, l.etapa, m.mes, r.*,
                CASE WHEN l.fecha_siembra IS NOT NULL THEN ${edadMesesSql('l.fecha_siembra', 'm.mes')} END AS edad
           FROM lotes l
           CROSS JOIN meses m
           JOIN recomendaciones r ON r.activo AND r.etapa_lote = l.etapa
          WHERE l.estado = 'ACTIVO' AND ($3::int IS NULL OR l.id = $3)
            AND CASE WHEN r.mes_inicio <= r.mes_fin
                     THEN extract(month FROM m.mes) BETWEEN r.mes_inicio AND r.mes_fin
                     ELSE extract(month FROM m.mes) >= r.mes_inicio OR extract(month FROM m.mes) <= r.mes_fin
                END
       )
       SELECT b.lote_id, b.nombre_lote AS lote, b.id AS recomendacion_id, b.titulo, b.descripcion,
              b.tipo_tarea_id, tt.nombre_tarea AS tipo, tt.color, b.prioridad, b.frecuencia_dias,
              b.edad AS edad_meses, b.fuente, d::date::text AS fecha
         FROM base b
         JOIN tipos_tarea tt ON tt.id = b.tipo_tarea_id
         CROSS JOIN LATERAL generate_series(
           CASE WHEN b.frecuencia_dias IS NULL THEN greatest(b.mes, $1::date, current_date) ELSE b.mes END,
           (b.mes + interval '1 month' - interval '1 day')::date,
           make_interval(days => coalesce(b.frecuencia_dias, 1000))) AS d
        WHERE (b.etapa = 'PREPARACION_TERRENO'
               OR (b.edad >= b.edad_min_meses AND (b.edad_max_meses IS NULL OR b.edad <= b.edad_max_meses)))
          AND d::date BETWEEN greatest($1::date, current_date) AND $2::date
          AND NOT EXISTS (SELECT 1 FROM recomendaciones_descartadas x
                           WHERE x.lote_id = b.lote_id AND x.recomendacion_id = b.id AND x.mes = b.mes)
          AND NOT EXISTS (SELECT 1 FROM planificaciones p
                           WHERE p.lote_id = b.lote_id AND p.recomendacion_id = b.id AND p.estado = 'ACTIVA'
                             AND CASE WHEN b.frecuencia_dias IS NULL
                                      THEN date_trunc('month', p.fecha) = b.mes
                                      ELSE abs(p.fecha - d::date) * 2 < b.frecuencia_dias END)
        ORDER BY d, CASE b.prioridad WHEN 'ALTA' THEN 0 WHEN 'MEDIA' THEN 1 ELSE 2 END, b.nombre_lote`,
      [desde, hasta, loteId ?? null],
    );
  }

  async descartar(actor: UsuarioSesion, dto: DescartarSugerenciaDto) {
    await this.db.query(
      `INSERT INTO recomendaciones_descartadas (lote_id, recomendacion_id, mes, descartado_por, motivo)
       VALUES ($1, $2, date_trunc('month', $3::date)::date, $4, $5)
       ON CONFLICT DO NOTHING`,
      [dto.lote_id, dto.recomendacion_id, dto.fecha, actor.sub, dto.motivo ?? null],
    );
    return { descartada: true };
  }
}
