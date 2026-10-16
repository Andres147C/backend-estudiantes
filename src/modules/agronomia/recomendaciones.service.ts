import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { RecomendacionDto } from './dto/agronomia.dto';

const SELECT_RECOMENDACION = `
  SELECT r.id, r.titulo, r.descripcion, r.tipo_tarea_id, tt.nombre_tarea AS tipo, tt.color,
         r.etapa_lote, r.edad_min_meses, r.edad_max_meses, r.mes_inicio, r.mes_fin,
         r.frecuencia_dias, r.prioridad, r.fuente, r.activo
    FROM recomendaciones r JOIN tipos_tarea tt ON tt.id = r.tipo_tarea_id`;

/** Reglas que alimentan las sugerencias del calendario (edad del cultivo + mes). */
@Injectable()
export class RecomendacionesService {
  constructor(private readonly db: DataSource) {}

  listar() {
    return this.db.query(`${SELECT_RECOMENDACION} ORDER BY r.activo DESC, r.etapa_lote, r.edad_min_meses, r.titulo`);
  }

  private async obtener(id: number) {
    const [fila] = await this.db.query(`${SELECT_RECOMENDACION} WHERE r.id = $1`, [id]);
    if (!fila) throw new NotFoundException('Recomendación no encontrada');
    return fila;
  }

  private validar(dto: RecomendacionDto) {
    if (dto.edad_max_meses != null && dto.edad_max_meses < dto.edad_min_meses) {
      throw new BadRequestException('La edad máxima no puede ser menor que la mínima');
    }
  }

  private valores(dto: RecomendacionDto) {
    return [
      dto.titulo, dto.descripcion, dto.tipo_tarea_id, dto.etapa_lote, dto.edad_min_meses,
      dto.edad_max_meses ?? null, dto.mes_inicio, dto.mes_fin, dto.frecuencia_dias ?? null,
      dto.prioridad, dto.fuente ?? null, dto.activo ?? true,
    ];
  }

  async crear(dto: RecomendacionDto) {
    this.validar(dto);
    const [{ id }] = await this.db.query(
      `INSERT INTO recomendaciones (titulo, descripcion, tipo_tarea_id, etapa_lote, edad_min_meses, edad_max_meses,
                                    mes_inicio, mes_fin, frecuencia_dias, prioridad, fuente, activo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      this.valores(dto),
    );
    return this.obtener(id);
  }

  async actualizar(id: number, dto: RecomendacionDto) {
    this.validar(dto);
    await this.obtener(id);
    await this.db.query(
      `UPDATE recomendaciones SET titulo = $2, descripcion = $3, tipo_tarea_id = $4, etapa_lote = $5,
              edad_min_meses = $6, edad_max_meses = $7, mes_inicio = $8, mes_fin = $9, frecuencia_dias = $10,
              prioridad = $11, fuente = $12, activo = $13
        WHERE id = $1`,
      [id, ...this.valores(dto)],
    );
    return this.obtener(id);
  }
}
