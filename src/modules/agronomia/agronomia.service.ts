import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { UsuarioSesion } from '../auth/guards/sesion.guard';
import { ConsumoInsumoDto } from './dto/agronomia.dto';
import { esAdmin, escaparLike } from './comun';

/** Orden de avance de una tarea: no se puede retroceder. */
const ORDEN_ESTADO: Record<string, number> = { PENDIENTE: 0, EN_PROCESO: 1, FINALIZADA: 2 };

/**
 * Panel de decisiones rápidas, catálogos y lo que el estudiante hace con sus
 * tareas (cambiar el estado y registrar los insumos que gastó). La app móvil
 * usa estos mismos endpoints para que las reglas del stock estén en un solo lugar.
 */
@Injectable()
export class AgronomiaService {
  constructor(private readonly db: DataSource) {}

  // ------------------------------------------------------------------ panel

  async panel() {
    const [[indicadores], alertas, agenda, lotes, semana] = await Promise.all([
      this.db.query(
        `SELECT
           (SELECT count(*) FROM tareas WHERE estado IN ('PENDIENTE', 'EN_PROCESO')
               AND fecha_inicio <= current_date AND coalesce(fecha_fin, fecha_inicio) >= current_date)::int AS tareas_hoy,
           (SELECT count(*) FROM tareas WHERE estado IN ('PENDIENTE', 'EN_PROCESO')
               AND fecha_fin < current_date)::int AS tareas_vencidas,
           (SELECT count(*) FROM tareas WHERE estado = 'FINALIZADA'
               AND fecha_fin BETWEEN date_trunc('month', current_date) AND current_date)::int AS finalizadas_mes,
           (SELECT count(*) FROM tareas WHERE estado <> 'CANCELADA'
               AND fecha_fin BETWEEN date_trunc('month', current_date) AND current_date)::int AS programadas_mes,
           (SELECT count(*) FROM insumos WHERE estado = 'ACTIVO' AND stock_minimo > 0
               AND stock_actual <= stock_minimo)::int AS insumos_bajo_minimo,
           (SELECT count(*) FROM planificaciones p WHERE p.estado = 'ACTIVA'
               AND p.fecha BETWEEN current_date AND current_date + 7
               AND NOT EXISTS (SELECT 1 FROM tareas t WHERE t.planificacion_id = p.id))::int AS sin_asignar`,
      ),
      this.db.query(
        `SELECT tipo, nivel, titulo, detalle, referencia_id, lote_id, fecha::text AS fecha
           FROM v_alertas_agro
          ORDER BY CASE nivel WHEN 'ALTA' THEN 0 ELSE 1 END, fecha NULLS LAST
          LIMIT 50`,
      ),
      this.db.query(
        `SELECT p.id, p.titulo, p.fecha::text AS fecha, to_char(p.hora_inicio, 'HH24:MI') AS hora_inicio,
                to_char(p.hora_fin, 'HH24:MI') AS hora_fin, tt.nombre_tarea AS tipo, tt.color,
                l.nombre_lote AS lote,
                (SELECT count(*)::int FROM tareas t WHERE t.planificacion_id = p.id AND t.estado <> 'CANCELADA') AS asignados,
                (SELECT count(*)::int FROM tareas t WHERE t.planificacion_id = p.id AND t.estado = 'FINALIZADA') AS finalizadas
           FROM planificaciones p
           JOIN tipos_tarea tt ON tt.id = p.tipo_tarea_id
           JOIN lotes l ON l.id = p.lote_id
          WHERE p.estado = 'ACTIVA' AND p.fecha <= current_date + 1
            AND coalesce(p.fecha_fin, p.fecha) >= current_date
          ORDER BY p.fecha, p.hora_inicio NULLS FIRST LIMIT 20`,
      ),
      this.db.query(
        `SELECT e.lote_id AS id, e.nombre_lote, e.etapa, e.edad_meses, e.cantidad_arboles,
                (SELECT max(t.fecha_fin)::text FROM tareas t
                  WHERE t.lote_id = e.lote_id AND t.estado = 'FINALIZADA') AS ultima_actividad,
                (SELECT count(*)::int FROM tareas t WHERE t.lote_id = e.lote_id
                    AND t.estado IN ('PENDIENTE', 'EN_PROCESO') AND t.fecha_fin < current_date) AS vencidas,
                (SELECT count(*)::int FROM planificaciones p WHERE p.lote_id = e.lote_id AND p.estado = 'ACTIVA'
                    AND p.fecha BETWEEN current_date AND current_date + 7) AS proximas
           FROM v_lotes_edad e ORDER BY e.nombre_lote`,
      ),
      this.db.query(
        `SELECT d::date::text AS fecha,
                (SELECT count(*)::int FROM planificaciones p WHERE p.estado = 'ACTIVA'
                    AND p.fecha <= d::date AND coalesce(p.fecha_fin, p.fecha) >= d::date) AS actividades
           FROM generate_series(current_date, current_date + 6, interval '1 day') AS d`,
      ),
    ]);
    return { indicadores, alertas, agenda, lotes, semana };
  }

  // ------------------------------------------------------------- catálogos

  async catalogos(actor: UsuarioSesion) {
    const [tipos, lotes, insumos, cursos] = await Promise.all([
      this.db.query(
        `SELECT id, nombre_tarea AS nombre, descripcion, color, consume_insumos
           FROM tipos_tarea WHERE estado = 'ACTIVO' ORDER BY nombre_tarea`,
      ),
      this.db.query(
        `SELECT lote_id AS id, codigo_lote, nombre_lote, etapa, edad_meses, cantidad_arboles
           FROM v_lotes_edad ORDER BY nombre_lote`,
      ),
      this.db.query(
        `SELECT id, nombre, categoria, unidad, stock_actual::float8 AS stock_actual
           FROM insumos WHERE estado = 'ACTIVO' ORDER BY nombre`,
      ),
      this.db.query(
        `SELECT c.id, c.nombre, c.periodo, c.paralelo,
                (SELECT count(*)::int FROM curso_estudiantes ce WHERE ce.curso_id = c.id) AS estudiantes
           FROM cursos c WHERE c.activo AND ($1 OR c.docente_id = $2)
          ORDER BY c.periodo DESC, c.nombre`,
        [esAdmin(actor), actor.sub],
      ),
    ]);
    return { tipos, lotes, insumos, cursos };
  }

  /** Estudiantes activos para asignar o inscribir (por curso, carrera o búsqueda). */
  estudiantes(busqueda?: string, carreraId?: number, cursoId?: number) {
    const texto = busqueda?.trim() ? `%${escaparLike(busqueda.trim())}%` : null;
    return this.db.query(
      `SELECT u.id, u.cedula, u.nombres, u.apellidos, u.correo, ca.nombre AS carrera
         FROM usuarios u
         JOIN roles r ON r.id = u.rol_id
         LEFT JOIN carreras ca ON ca.id = u.carrera_id
        WHERE u.activo AND r.nombre_rol = 'ESTUDIANTE'
          AND ($1::text IS NULL OR u.nombres || ' ' || u.apellidos ILIKE $1 OR u.cedula ILIKE $1 OR u.correo ILIKE $1)
          AND ($2::int IS NULL OR u.carrera_id = $2)
          AND ($3::int IS NULL OR EXISTS (SELECT 1 FROM curso_estudiantes ce
                                           WHERE ce.curso_id = $3 AND ce.estudiante_id = u.id))
        ORDER BY u.apellidos, u.nombres
        LIMIT CASE WHEN $3::int IS NULL THEN 50 ELSE 500 END`,
      [texto, carreraId ?? null, cursoId ?? null],
    );
  }

  // --------------------------------------------------------- tareas propias

  /** Tareas del usuario: las de hoy, las próximas y las vencidas sin terminar. */
  misTareas(actor: UsuarioSesion) {
    return this.db.query(
      `SELECT t.id, t.estado, t.fecha_inicio::text AS fecha_inicio, t.fecha_fin::text AS fecha_fin,
              tt.nombre_tarea AS tipo, tt.color, l.nombre_lote AS lote, p.titulo,
              to_char(p.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(p.hora_fin, 'HH24:MI') AS hora_fin,
              coalesce(p.observacion, t.observacion) AS observacion,
              coalesce((SELECT json_agg(json_build_object('insumo_id', i.id, 'nombre', i.nombre, 'unidad', i.unidad,
                                                          'planificado', pi.cantidad_planificada::float8,
                                                          'usado', ti.cantidad_usada::float8) ORDER BY i.nombre)
                          FROM planificacion_insumos pi
                          JOIN insumos i ON i.id = pi.insumo_id
                          LEFT JOIN tarea_insumos ti ON ti.tarea_id = t.id AND ti.insumo_id = i.id
                         WHERE pi.planificacion_id = p.id), '[]') AS insumos
         FROM tareas t
         JOIN tipos_tarea tt ON tt.id = t.tipo_tarea_id
         JOIN lotes l ON l.id = t.lote_id
         LEFT JOIN planificaciones p ON p.id = t.planificacion_id
        WHERE t.usuario_id = $1 AND t.estado <> 'CANCELADA'
          AND (t.estado <> 'FINALIZADA' OR t.fecha_fin >= current_date - 7)
          AND (t.fecha_inicio IS NULL OR t.fecha_inicio <= current_date + 14)
        ORDER BY t.fecha_inicio NULLS LAST, p.hora_inicio NULLS FIRST, t.id`,
      [actor.sub],
    );
  }

  /** La tarea si es del usuario o si este puede gestionar actividades. */
  private async tareaAccesible(m: EntityManager | DataSource, actor: UsuarioSesion, id: number) {
    const [tarea] = await m.query(`SELECT id, usuario_id, estado FROM tareas WHERE id = $1`, [id]);
    if (!tarea) throw new NotFoundException('Tarea no encontrada');
    if (tarea.usuario_id !== actor.sub && !actor.permisos.includes('AGRO_ACTIVIDADES')) {
      throw new ForbiddenException('Esta tarea no está asignada a ti');
    }
    if (tarea.estado === 'CANCELADA') throw new BadRequestException('La tarea fue cancelada');
    return tarea as { id: number; usuario_id: number; estado: string };
  }

  async cambiarEstado(actor: UsuarioSesion, id: number, estado: string) {
    const tarea = await this.tareaAccesible(this.db, actor, id);
    if (ORDEN_ESTADO[estado] < ORDEN_ESTADO[tarea.estado]) {
      throw new BadRequestException('Una tarea no puede volver a un estado anterior');
    }
    await this.db.query(`UPDATE tareas SET estado = $2 WHERE id = $1`, [id, estado]);
    return { id, estado };
  }

  /**
   * Registra (o corrige) cuánto se gastó de un insumo en la tarea y mueve el
   * stock por la diferencia, dejando el movimiento en el historial.
   */
  async registrarConsumo(actor: UsuarioSesion, id: number, dto: ConsumoInsumoDto) {
    return this.db.transaction(async (m) => {
      await this.tareaAccesible(m, actor, id);
      const [insumo] = await m.query(
        `SELECT id, nombre, unidad, stock_actual::float8 AS stock FROM insumos WHERE id = $1 FOR UPDATE`,
        [dto.insumo_id],
      );
      if (!insumo) throw new NotFoundException('Insumo no encontrado');

      const [previo] = await m.query(
        `SELECT id, coalesce(cantidad_usada, 0)::float8 AS usado FROM tarea_insumos
          WHERE tarea_id = $1 AND insumo_id = $2`,
        [id, dto.insumo_id],
      );
      const diferencia = Math.round((dto.cantidad_usada - (previo?.usado ?? 0)) * 100) / 100;
      if (diferencia > insumo.stock) {
        throw new BadRequestException(
          `No hay stock suficiente de ${insumo.nombre}: quedan ${insumo.stock} ${insumo.unidad}`,
        );
      }

      const [{ id: tareaInsumoId }] = await m.query(
        `INSERT INTO tarea_insumos (tarea_id, insumo_id, cantidad_usada, registrado_por, fecha_uso)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (tarea_id, insumo_id)
         DO UPDATE SET cantidad_usada = EXCLUDED.cantidad_usada, registrado_por = EXCLUDED.registrado_por,
                       fecha_uso = now()
         RETURNING id`,
        [id, dto.insumo_id, dto.cantidad_usada, actor.sub],
      );
      if (diferencia !== 0) {
        await m.query(`UPDATE insumos SET stock_actual = stock_actual - $2 WHERE id = $1`, [
          dto.insumo_id,
          diferencia,
        ]);
        await m.query(
          `INSERT INTO movimientos_insumo (insumo_id, tipo, cantidad, tarea_insumo_id, usuario_id, observacion)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            dto.insumo_id, diferencia > 0 ? 'SALIDA' : 'ENTRADA', Math.abs(diferencia), tareaInsumoId,
            actor.sub, previo ? `Corrección del consumo de la tarea ${id}` : `Consumo en la tarea ${id}`,
          ],
        );
      }
      return { tarea_id: id, insumo_id: dto.insumo_id, cantidad_usada: dto.cantidad_usada };
    });
  }
}

