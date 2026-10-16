import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CrearLoteDto } from './dto/agronomia.dto';
import { edadMesesSql, hoy } from './comun';

const COLUMNAS_LOTE = `
  l.id, l.codigo_lote, l.nombre_lote, l.ubicacion, l.area_hectareas::float8 AS area_hectareas,
  l.estado, l.etapa, l.cantidad_arboles, l.fecha_siembra::text AS fecha_siembra,
  l.fecha_siembra_estimada, l.fecha_inicio_registro::text AS fecha_inicio_registro, l.variedad,
  CASE WHEN l.etapa = 'PLANTADO' AND l.fecha_siembra IS NOT NULL
       THEN ${edadMesesSql('l.fecha_siembra')} END AS edad_meses,
  (SELECT count(*)::int FROM plantas p WHERE p.lote_id = l.id) AS plantas_registradas,
  (SELECT max(t.fecha_fin)::text FROM tareas t
    WHERE t.lote_id = l.id AND t.estado = 'FINALIZADA') AS ultima_actividad,
  (SELECT count(*)::int FROM tareas t
    WHERE t.lote_id = l.id AND t.estado IN ('PENDIENTE', 'EN_PROCESO')) AS tareas_pendientes,
  (SELECT count(*)::int FROM tareas t
    WHERE t.lote_id = l.id AND t.estado IN ('PENDIENTE', 'EN_PROCESO')
      AND t.fecha_fin < current_date) AS tareas_vencidas`;

/**
 * Lotes (plantaciones): etapa, número de árboles y edad. Si el lote ya está
 * plantado y no se conoce la fecha exacta, se calcula a partir de la edad que
 * ingresa el docente y se marca como estimada.
 */
@Injectable()
export class LotesService {
  constructor(private readonly db: DataSource) {}

  listar() {
    return this.db.query(
      `SELECT ${COLUMNAS_LOTE} FROM lotes l ORDER BY l.estado, l.nombre_lote`,
    );
  }

  async obtener(id: number) {
    const [lote] = await this.db.query(`SELECT ${COLUMNAS_LOTE} FROM lotes l WHERE l.id = $1`, [id]);
    if (!lote) throw new NotFoundException('Lote no encontrado');
    return lote;
  }

  /** Detalle del lote para su dashboard: actividades, insumos e historial. */
  async detalle(id: number) {
    const lote = await this.obtener(id);
    const [porTipo, insumos, historial, proximas] = await Promise.all([
      this.db.query(
        `SELECT tt.nombre_tarea AS tipo, tt.color,
                count(*) FILTER (WHERE t.estado = 'FINALIZADA')::int AS finalizadas,
                count(*) FILTER (WHERE t.estado IN ('PENDIENTE', 'EN_PROCESO'))::int AS pendientes
           FROM tareas t JOIN tipos_tarea tt ON tt.id = t.tipo_tarea_id
          WHERE t.lote_id = $1 AND t.estado <> 'CANCELADA'
          GROUP BY tt.nombre_tarea, tt.color ORDER BY 3 DESC, 1`,
        [id],
      ),
      this.db.query(
        `SELECT * FROM (
           SELECT i.nombre, i.unidad,
                  coalesce((SELECT sum(pi.cantidad_planificada) FROM planificacion_insumos pi
                              JOIN planificaciones p ON p.id = pi.planificacion_id
                             WHERE p.lote_id = $1 AND p.estado = 'ACTIVA' AND pi.insumo_id = i.id), 0)::float8 AS planificado,
                  coalesce((SELECT sum(ti.cantidad_usada) FROM tarea_insumos ti
                              JOIN tareas t ON t.id = ti.tarea_id
                             WHERE t.lote_id = $1 AND ti.insumo_id = i.id), 0)::float8 AS usado
             FROM insumos i) x
          WHERE planificado > 0 OR usado > 0
          ORDER BY nombre`,
        [id],
      ),
      this.db.query(
        `SELECT t.id, tt.nombre_tarea AS tipo, tt.color, t.estado,
                t.fecha_inicio::text AS fecha_inicio, t.fecha_fin::text AS fecha_fin,
                u.nombres || ' ' || u.apellidos AS responsable
           FROM tareas t
           JOIN tipos_tarea tt ON tt.id = t.tipo_tarea_id
           JOIN usuarios u ON u.id = t.usuario_id
          WHERE t.lote_id = $1
          ORDER BY t.fecha_inicio DESC NULLS LAST, t.id DESC LIMIT 15`,
        [id],
      ),
      this.db.query(
        `SELECT p.id, p.titulo, p.fecha::text AS fecha, tt.nombre_tarea AS tipo, tt.color
           FROM planificaciones p JOIN tipos_tarea tt ON tt.id = p.tipo_tarea_id
          WHERE p.lote_id = $1 AND p.estado = 'ACTIVA' AND p.fecha >= current_date
          ORDER BY p.fecha, p.hora_inicio NULLS FIRST LIMIT 8`,
        [id],
      ),
    ]);
    return { lote, porTipo, insumos, historial, proximas };
  }

  plantas(id: number) {
    return this.db.query(
      `SELECT id, codigo_planta, estado_planta, fecha_siembra::text AS fecha_siembra
         FROM plantas WHERE lote_id = $1 ORDER BY codigo_planta`,
      [id],
    );
  }

  /** Fecha de siembra a guardar: la exacta, o la estimada a partir de la edad. */
  private fechaSiembra(dto: CrearLoteDto): { fecha: string | null; anios: number; meses: number; estimada: boolean } {
    if (dto.etapa === 'PREPARACION_TERRENO') return { fecha: null, anios: 0, meses: 0, estimada: false };
    if (dto.fecha_siembra) {
      if (dto.fecha_siembra > hoy()) {
        throw new BadRequestException('La fecha de siembra no puede ser futura');
      }
      return { fecha: dto.fecha_siembra, anios: 0, meses: 0, estimada: false };
    }
    if (dto.edad_anios == null && dto.edad_meses == null) {
      throw new BadRequestException('Indique la fecha de siembra o la edad de la plantación');
    }
    return { fecha: null, anios: dto.edad_anios ?? 0, meses: dto.edad_meses ?? 0, estimada: true };
  }

  async crear(dto: CrearLoteDto) {
    const f = this.fechaSiembra(dto);
    const [{ id }] = await this.db.query(
      `INSERT INTO lotes (codigo_lote, nombre_lote, ubicacion, area_hectareas, etapa, cantidad_arboles,
                          fecha_siembra, fecha_siembra_estimada, variedad)
       VALUES ($1, $2, $3, $4, $5, $6,
               CASE WHEN $10 THEN (current_date - make_interval(years => $8, months => $9))::date
                    ELSE $7::date END,
               $10, $11)
       RETURNING id`,
      [
        dto.codigo_lote, dto.nombre_lote, dto.ubicacion ?? null, dto.area_hectareas ?? null,
        dto.etapa, dto.cantidad_arboles ?? null, f.fecha, f.anios, f.meses, f.estimada,
        dto.variedad ?? null,
      ],
    );
    return this.obtener(id);
  }

  async actualizar(id: number, dto: CrearLoteDto & { estado?: string }) {
    await this.obtener(id);
    const f = this.fechaSiembra(dto);
    await this.db.query(
      `UPDATE lotes SET codigo_lote = $2, nombre_lote = $3, ubicacion = $4, area_hectareas = $5,
              etapa = $6, cantidad_arboles = $7,
              fecha_siembra = CASE WHEN $11 THEN (current_date - make_interval(years => $9, months => $10))::date
                                   ELSE $8::date END,
              fecha_siembra_estimada = $11, variedad = $12, estado = coalesce($13::lotes_estado_enum, estado)
        WHERE id = $1`,
      [
        id, dto.codigo_lote, dto.nombre_lote, dto.ubicacion ?? null, dto.area_hectareas ?? null,
        dto.etapa, dto.cantidad_arboles ?? null, f.fecha, f.anios, f.meses, f.estimada,
        dto.variedad ?? null, dto.estado ?? null,
      ],
    );
    return this.obtener(id);
  }
}
