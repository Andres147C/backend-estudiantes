import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UsuarioSesion } from '../auth/guards/sesion.guard';
import { ActualizarInsumoDto, CrearInsumoDto, MovimientoInsumoDto } from './dto/agronomia.dto';

const COLUMNAS_INSUMO = `
  i.id, i.nombre, i.categoria, i.unidad, i.stock_actual::float8 AS stock_actual,
  i.stock_minimo::float8 AS stock_minimo, i.estado,
  coalesce((SELECT sum(pi.cantidad_planificada) FROM planificacion_insumos pi
              JOIN planificaciones p ON p.id = pi.planificacion_id
             WHERE pi.insumo_id = i.id AND p.estado = 'ACTIVA'
               AND p.fecha BETWEEN current_date AND current_date + 7), 0)::float8 AS comprometido_7_dias,
  coalesce((SELECT sum(ti.cantidad_usada) FROM tarea_insumos ti
             WHERE ti.insumo_id = i.id AND ti.fecha_uso >= date_trunc('month', current_date)), 0)::float8 AS usado_mes`;

/** Catálogo de insumos y su stock (entradas, ajustes y consumo en actividades). */
@Injectable()
export class InsumosService {
  constructor(private readonly db: DataSource) {}

  listar() {
    return this.db.query(`SELECT ${COLUMNAS_INSUMO} FROM insumos i ORDER BY i.estado, i.nombre`);
  }

  async obtener(id: number) {
    const [insumo] = await this.db.query(`SELECT ${COLUMNAS_INSUMO} FROM insumos i WHERE i.id = $1`, [id]);
    if (!insumo) throw new NotFoundException('Insumo no encontrado');
    return insumo;
  }

  async crear(actor: UsuarioSesion, dto: CrearInsumoDto) {
    const id = await this.db.transaction(async (m) => {
      const [{ id }] = await m.query(
        `INSERT INTO insumos (nombre, categoria, unidad, stock_actual, stock_minimo)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [dto.nombre, dto.categoria, dto.unidad, dto.stock_inicial ?? 0, dto.stock_minimo ?? 0],
      );
      if (dto.stock_inicial) {
        await m.query(
          `INSERT INTO movimientos_insumo (insumo_id, tipo, cantidad, usuario_id, observacion)
           VALUES ($1, 'ENTRADA', $2, $3, 'Stock inicial')`,
          [id, dto.stock_inicial, actor.sub],
        );
      }
      return id as number;
    });
    return this.obtener(id);
  }

  async actualizar(id: number, dto: ActualizarInsumoDto) {
    await this.obtener(id);
    await this.db.query(
      `UPDATE insumos SET nombre = coalesce($2, nombre), categoria = coalesce($3::insumos_categoria_enum, categoria),
              unidad = coalesce($4, unidad), stock_minimo = coalesce($5, stock_minimo),
              estado = coalesce($6::insumos_estado_enum, estado)
        WHERE id = $1`,
      [id, dto.nombre ?? null, dto.categoria ?? null, dto.unidad ?? null, dto.stock_minimo ?? null, dto.estado ?? null],
    );
    return this.obtener(id);
  }

  /** ENTRADA suma al stock; AJUSTE lo fija en la cantidad contada físicamente. */
  async movimiento(actor: UsuarioSesion, id: number, dto: MovimientoInsumoDto) {
    await this.db.transaction(async (m) => {
      const [insumo] = await m.query(
        `SELECT stock_actual::float8 AS stock, unidad FROM insumos WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!insumo) throw new NotFoundException('Insumo no encontrado');

      let nuevo: number;
      let cantidad: number;
      let observacion = dto.observacion ?? null;
      if (dto.tipo === 'ENTRADA') {
        if (dto.cantidad <= 0) throw new BadRequestException('La cantidad debe ser mayor que cero');
        nuevo = insumo.stock + dto.cantidad;
        cantidad = dto.cantidad;
      } else {
        nuevo = dto.cantidad;
        cantidad = Math.abs(nuevo - insumo.stock);
        if (cantidad === 0) throw new BadRequestException('El stock ya tiene ese valor');
        observacion = `Ajuste de ${insumo.stock} a ${nuevo} ${insumo.unidad}${observacion ? `: ${observacion}` : ''}`;
      }
      await m.query(`UPDATE insumos SET stock_actual = $2 WHERE id = $1`, [id, nuevo]);
      await m.query(
        `INSERT INTO movimientos_insumo (insumo_id, tipo, cantidad, usuario_id, observacion)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, dto.tipo, cantidad, actor.sub, observacion],
      );
    });
    return this.obtener(id);
  }

  movimientos(id: number) {
    return this.db.query(
      `SELECT mv.id, mv.tipo, mv.cantidad::float8 AS cantidad, mv.observacion, mv.fecha,
              u.nombres || ' ' || u.apellidos AS usuario, ti.tarea_id
         FROM movimientos_insumo mv
         LEFT JOIN usuarios u ON u.id = mv.usuario_id
         LEFT JOIN tarea_insumos ti ON ti.id = mv.tarea_insumo_id
        WHERE mv.insumo_id = $1
        ORDER BY mv.fecha DESC, mv.id DESC LIMIT 100`,
      [id],
    );
  }
}
