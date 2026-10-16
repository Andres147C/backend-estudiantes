import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UsuarioSesion } from '../auth/guards/sesion.guard';
import { CrearCursoDto } from './dto/agronomia.dto';
import { esAdmin } from './comun';

const SELECT_CURSO = `
  SELECT c.id, c.nombre, c.carrera_id, ca.nombre AS carrera, c.periodo, c.semestre, c.paralelo,
         c.docente_id, d.nombres || ' ' || d.apellidos AS docente, c.activo,
         (SELECT count(*)::int FROM curso_estudiantes ce WHERE ce.curso_id = c.id) AS estudiantes
    FROM cursos c
    JOIN carreras ca ON ca.id = c.carrera_id
    JOIN usuarios d ON d.id = c.docente_id`;

/** Cursos (grupos de clase) de cada docente y sus estudiantes inscritos. */
@Injectable()
export class CursosService {
  constructor(private readonly db: DataSource) {}

  /** El administrador ve todos los cursos; el docente, solo los suyos. */
  listar(actor: UsuarioSesion) {
    return this.db.query(
      `${SELECT_CURSO} WHERE ($1 OR c.docente_id = $2) ORDER BY c.activo DESC, c.periodo DESC, c.nombre`,
      [esAdmin(actor), actor.sub],
    );
  }

  carreras() {
    return this.db.query(`SELECT id, nombre FROM carreras WHERE activo ORDER BY nombre`);
  }

  private async propio(actor: UsuarioSesion, id: number) {
    const [curso] = await this.db.query(`${SELECT_CURSO} WHERE c.id = $1`, [id]);
    if (!curso) throw new NotFoundException('Curso no encontrado');
    if (!esAdmin(actor) && curso.docente_id !== actor.sub) {
      throw new ForbiddenException('Solo puedes gestionar tus propios cursos');
    }
    return curso;
  }

  async crear(actor: UsuarioSesion, dto: CrearCursoDto) {
    const [{ id }] = await this.db.query(
      `INSERT INTO cursos (nombre, carrera_id, periodo, semestre, paralelo, docente_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [dto.nombre, dto.carrera_id, dto.periodo, dto.semestre ?? null, dto.paralelo ?? null, actor.sub],
    );
    return this.propio(actor, id);
  }

  async actualizar(actor: UsuarioSesion, id: number, dto: CrearCursoDto & { activo?: boolean }) {
    await this.propio(actor, id);
    await this.db.query(
      `UPDATE cursos SET nombre = $2, carrera_id = $3, periodo = $4, semestre = $5, paralelo = $6,
              activo = coalesce($7, activo)
        WHERE id = $1`,
      [id, dto.nombre, dto.carrera_id, dto.periodo, dto.semestre ?? null, dto.paralelo ?? null, dto.activo ?? null],
    );
    return this.propio(actor, id);
  }

  async estudiantes(actor: UsuarioSesion, id: number) {
    await this.propio(actor, id);
    return this.db.query(
      `SELECT u.id, u.cedula, u.nombres, u.apellidos, u.correo, u.activo
         FROM curso_estudiantes ce JOIN usuarios u ON u.id = ce.estudiante_id
        WHERE ce.curso_id = $1 ORDER BY u.apellidos, u.nombres`,
      [id],
    );
  }

  /** Reemplaza la lista de inscritos: estudiantes activos de la carrera del curso. */
  async inscribir(actor: UsuarioSesion, id: number, ids: number[]) {
    const curso = await this.propio(actor, id);
    if (ids.length) {
      const validos: { id: number }[] = await this.db.query(
        `SELECT u.id FROM usuarios u JOIN roles r ON r.id = u.rol_id
          WHERE u.id = ANY($1) AND u.activo AND r.nombre_rol = 'ESTUDIANTE' AND u.carrera_id = $2`,
        [ids, curso.carrera_id],
      );
      if (validos.length !== ids.length) {
        throw new BadRequestException(`Solo se pueden inscribir estudiantes activos de ${curso.carrera}`);
      }
    }
    await this.db.transaction(async (m) => {
      await m.query(
        `DELETE FROM curso_estudiantes WHERE curso_id = $1 AND NOT (estudiante_id = ANY($2))`,
        [id, ids],
      );
      await m.query(
        `INSERT INTO curso_estudiantes (curso_id, estudiante_id)
         SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
        [id, ids],
      );
    });
    return this.estudiantes(actor, id);
  }
}
