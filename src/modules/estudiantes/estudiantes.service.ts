import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, FindOptionsWhere, ILike, In, Not, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { Rol } from '../roles/entities/rol.entity';
import { Carrera } from '../carreras/entities/carrera.entity';
import { Permiso } from '../permisos/entities/permiso.entity';
import { UsuarioPermiso } from '../permisos/entities/usuario-permiso.entity';
import { Role } from '../../common/enums/roles.enum';
import { errorCorreoInstitucional } from '../../common/validators/correo-institucional';
import { CrearEstudianteDto, ActualizarEstudianteDto } from './dto/estudiante.dto';

/** Usuario autenticado que hace la petición (validado por backend-login). */
export interface Actor {
  sub: number;
  rol: string;
}

type OrigenPermiso = 'ROL' | 'CARRERA' | 'DELEGADO';

/**
 * Gestión de usuarios, roles y permisos.
 *
 * Reglas:
 *  - ADMINISTRADOR: crea y gestiona administradores, docentes y estudiantes;
 *    puede delegar cualquier permiso a docentes y estudiantes.
 *  - DOCENTE: crea y gestiona solo estudiantes; puede delegarles únicamente
 *    los permisos que él mismo tiene, y quitar solo los que él otorgó.
 *  - ESTUDIANTE: pertenece a una carrera (AGROPECUARIA | ALIMENTOS); no
 *    gestiona usuarios.
 *  - Si un docente pierde un permiso, se quitan en cascada las delegaciones
 *    que él hizo de ese permiso.
 */
@Injectable()
export class EstudiantesService {
  constructor(
    @InjectRepository(Usuario)
    private usuarioRepository: Repository<Usuario>,
    @InjectRepository(Rol)
    private rolRepository: Repository<Rol>,
    @InjectRepository(Carrera)
    private carreraRepository: Repository<Carrera>,
    @InjectRepository(Permiso)
    private permisoRepository: Repository<Permiso>,
    @InjectRepository(UsuarioPermiso)
    private usuarioPermisoRepository: Repository<UsuarioPermiso>,
    private dataSource: DataSource,
  ) {}

  // ---------------------------------------------------------------- helpers

  private esAdmin(actor: Actor) {
    return actor.rol === Role.ADMINISTRADOR;
  }

  /** Roles que el actor puede asignar al crear o editar. */
  private rolesAsignables(actor: Actor): string[] {
    return this.esAdmin(actor)
      ? [Role.ADMINISTRADOR, Role.DOCENTE, Role.ESTUDIANTE]
      : [Role.ESTUDIANTE];
  }

  /** Un docente solo puede gestionar estudiantes. */
  private asegurarGestionable(actor: Actor, objetivo: Usuario) {
    if (this.esAdmin(actor)) return;
    if (objetivo.rol?.nombre_rol !== Role.ESTUDIANTE) {
      throw new ForbiddenException('Un docente solo puede gestionar estudiantes');
    }
  }

  private async buscarUsuario(id: number) {
    const usuario = await this.usuarioRepository.findOne({ where: { id } });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');
    return usuario;
  }

  /** Valida el rol pedido y la carrera (obligatoria solo para estudiantes). */
  private async resolverRolYCarrera(actor: Actor, rolId: number, carreraId?: number | null) {
    const rol = await this.rolRepository.findOne({ where: { id: rolId } });
    if (!rol) throw new NotFoundException('El rol indicado no existe');
    if (!this.rolesAsignables(actor).includes(rol.nombre_rol)) {
      throw new ForbiddenException(`No tienes permitido asignar el rol ${rol.nombre_rol}`);
    }

    if (rol.nombre_rol !== Role.ESTUDIANTE) return { rol, carrera: null };

    if (!carreraId) throw new BadRequestException('Selecciona la carrera del estudiante');
    const carrera = await this.carreraRepository.findOne({ where: { id: carreraId, activo: true } });
    if (!carrera) throw new NotFoundException('La carrera indicada no existe');
    return { rol, carrera };
  }

  /** Impide quedarse sin administradores activos. */
  private async asegurarOtroAdmin(exceptoId: number) {
    const otros = await this.usuarioRepository.count({
      where: { id: Not(exceptoId), activo: true, rol: { nombre_rol: Role.ADMINISTRADOR } },
    });
    if (otros === 0) {
      throw new BadRequestException('Debe quedar al menos un administrador activo');
    }
  }

  private async permisosEfectivos(usuarioId: number) {
    return (await this.dataSource.query(
      `SELECT "codigo", "origen" FROM "v_permisos_efectivos" WHERE "usuario_id" = $1`,
      [usuarioId],
    )) as { codigo: string; origen: OrigenPermiso }[];
  }

  private async codigosEfectivos(usuarioId: number) {
    return new Set((await this.permisosEfectivos(usuarioId)).map((p) => p.codigo));
  }

  /** Permisos que el actor puede delegar al usuario objetivo. */
  private async codigosAsignables(actor: Actor, objetivo: Usuario): Promise<Set<string>> {
    // El administrador ya tiene todos los permisos: no se le delega nada.
    if (objetivo.rol.nombre_rol === Role.ADMINISTRADOR) return new Set();
    if (this.esAdmin(actor)) {
      return new Set((await this.permisoRepository.find()).map((p) => p.codigo));
    }
    // Docente → estudiante: solo lo que el docente tiene.
    return this.codigosEfectivos(actor.sub);
  }

  /**
   * Quita las delegaciones hechas por `otorganteId` de permisos que ya no
   * tiene (p. ej. el admin le quitó un permiso a un docente o dejó de ser
   * docente). Así un estudiante nunca conserva algo que su docente perdió.
   */
  private async limpiarDelegaciones(otorganteId: number) {
    const tiene = await this.codigosEfectivos(otorganteId);
    const hechas = await this.usuarioPermisoRepository.find({ where: { otorgadoPor: otorganteId } });
    const huerfanas = hechas.filter((d) => !tiene.has(d.permiso.codigo));
    if (huerfanas.length) {
      await this.usuarioPermisoRepository.delete({ id: In(huerfanas.map((d) => d.id)) });
    }
  }

  /**
   * Cierra todas las sesiones del usuario en token_session (tabla del
   * servicio de autenticación compartido), para que el cambio aplique de
   * inmediato en todos los módulos del sistema.
   */
  private async cerrarSesiones(usuarioId: number) {
    await this.dataSource.query('DELETE FROM "token_session" WHERE "usuario_id" = $1', [usuarioId]);
  }

  private aSalida(usuario: Usuario) {
    return {
      id: usuario.id,
      cedula: usuario.cedula,
      nombres: usuario.nombres,
      apellidos: usuario.apellidos,
      telefono: usuario.telefono,
      correo: usuario.correo,
      activo: usuario.activo,
      correo_verificado: !!usuario.correoVerificadoAt,
      rol: usuario.rol ? { id: usuario.rol.id, nombre_rol: usuario.rol.nombre_rol } : null,
      carrera: usuario.carrera
        ? { id: usuario.carrera.id, codigo: usuario.carrera.codigo, nombre: usuario.carrera.nombre }
        : null,
      creado_por: usuario.creadoPor,
    };
  }

  // ------------------------------------------------------------- catálogos

  async catalogos(actor: Actor) {
    const asignables = this.rolesAsignables(actor);
    const [roles, carreras, permisos, mios] = await Promise.all([
      this.rolRepository.find({ order: { id: 'ASC' } }),
      this.carreraRepository.find({ where: { activo: true }, order: { id: 'ASC' } }),
      this.permisoRepository.find({ order: { modulo: 'ASC', id: 'ASC' } }),
      this.codigosEfectivos(actor.sub),
    ]);
    return {
      roles: roles.filter((r) => asignables.includes(r.nombre_rol)),
      carreras,
      permisos,
      misPermisos: [...mios].sort(),
    };
  }

  // ------------------------------------------------------------- usuarios

  async listar(actor: Actor, busqueda?: string) {
    // Un docente solo ve estudiantes.
    const base: FindOptionsWhere<Usuario> = this.esAdmin(actor)
      ? {}
      : { rol: { nombre_rol: Role.ESTUDIANTE } };

    // % y _ son comodines de LIKE: se escapan para buscarlos literalmente.
    const patron = busqueda?.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
    const where = patron
      ? (['nombres', 'apellidos', 'cedula', 'correo'] as const).map((campo) => ({
          ...base,
          [campo]: ILike(`%${patron}%`),
        }))
      : base;

    const usuarios = await this.usuarioRepository.find({ where, order: { id: 'DESC' } });
    return usuarios.map((u) => this.aSalida(u));
  }

  async obtener(actor: Actor, id: number) {
    const usuario = await this.buscarUsuario(id);
    this.asegurarGestionable(actor, usuario);
    return this.aSalida(usuario);
  }

  async crear(actor: Actor, dto: CrearEstudianteDto) {
    const { rol, carrera } = await this.resolverRolYCarrera(actor, dto.rol_id, dto.carrera_id);

    const errorCorreo = errorCorreoInstitucional(dto.correo, rol.nombre_rol, dto.cedula);
    if (errorCorreo) throw new BadRequestException(errorCorreo);

    if (await this.usuarioRepository.exists({ where: { cedula: dto.cedula } })) {
      throw new ConflictException('Ya existe un usuario con esa cédula');
    }
    if (await this.usuarioRepository.exists({ where: { correo: dto.correo } })) {
      throw new ConflictException('Ya existe un usuario con ese correo');
    }

    // Contraseña temporal = número de cédula. Se obliga a cambiarla en el
    // primer ingreso (flujo /primer-ingreso de frontend-login).
    const password_hash = await bcrypt.hash(dto.cedula, 10);

    const usuario = await this.usuarioRepository.save({
      cedula: dto.cedula,
      nombres: dto.nombres,
      apellidos: dto.apellidos,
      telefono: dto.telefono,
      correo: dto.correo,
      password_hash,
      rol,
      carrera,
      creadoPor: actor.sub,
      activo: true,
      intentos_fallidos: 0,
      debeCambiarClave: true,
    });

    return this.aSalida(usuario);
  }

  async actualizar(actor: Actor, id: number, dto: ActualizarEstudianteDto) {
    const usuario = await this.buscarUsuario(id);
    this.asegurarGestionable(actor, usuario);
    const correoAntes = usuario.correo;
    const cedulaAntes = usuario.cedula;

    let rolCambio = false;
    if (dto.rol_id !== undefined || dto.carrera_id !== undefined) {
      const nuevoRolId = dto.rol_id ?? usuario.rol.id;
      if (usuario.id === actor.sub && nuevoRolId !== usuario.rol.id) {
        throw new BadRequestException('No puedes cambiar tu propio rol');
      }
      const { rol, carrera } = await this.resolverRolYCarrera(
        actor,
        nuevoRolId,
        dto.carrera_id !== undefined ? dto.carrera_id : usuario.carrera?.id,
      );
      rolCambio = rol.id !== usuario.rol.id;
      if (rolCambio && usuario.rol.nombre_rol === Role.ADMINISTRADOR) {
        await this.asegurarOtroAdmin(usuario.id);
      }
      usuario.rol = rol;
      usuario.carrera = carrera;
    }

    if (dto.cedula && dto.cedula !== usuario.cedula) {
      if (await this.usuarioRepository.exists({ where: { cedula: dto.cedula } })) {
        throw new ConflictException('Ya existe un usuario con esa cédula');
      }
      usuario.cedula = dto.cedula;
    }

    if (dto.correo && dto.correo !== usuario.correo) {
      if (await this.usuarioRepository.exists({ where: { correo: dto.correo } })) {
        throw new ConflictException('Ya existe un usuario con ese correo');
      }
      usuario.correo = dto.correo;
      // El correo nuevo todavía no está comprobado.
      usuario.correoVerificadoAt = null;
    }

    if (dto.nombres) usuario.nombres = dto.nombres;
    if (dto.apellidos) usuario.apellidos = dto.apellidos;
    if (dto.telefono !== undefined) usuario.telefono = dto.telefono as string;

    // El correo institucional se exige solo si cambia el correo, la cédula o
    // el rol: así se puede editar a usuarios antiguos con otro correo.
    if (rolCambio || usuario.correo !== correoAntes || usuario.cedula !== cedulaAntes) {
      const errorCorreo = errorCorreoInstitucional(usuario.correo, usuario.rol.nombre_rol, usuario.cedula);
      if (errorCorreo) throw new BadRequestException(errorCorreo);
    }

    await this.usuarioRepository.save(usuario);
    if (rolCambio) {
      // Si dejó de ser docente, sus estudiantes pierden lo que él les delegó
      // y que ya no tiene.
      await this.limpiarDelegaciones(usuario.id);
      // Sus tokens llevan el rol anterior: se cierran sus sesiones para que
      // ningún backend del proyecto siga usando ese rol.
      await this.cerrarSesiones(usuario.id);
    }
    return this.aSalida(usuario);
  }

  async cambiarEstado(actor: Actor, id: number, activo: boolean) {
    const usuario = await this.buscarUsuario(id);
    this.asegurarGestionable(actor, usuario);

    if (usuario.id === actor.sub) {
      throw new BadRequestException('No puedes cambiar el estado de tu propia cuenta');
    }
    if (!activo && usuario.rol.nombre_rol === Role.ADMINISTRADOR) {
      await this.asegurarOtroAdmin(usuario.id);
    }

    usuario.activo = activo;
    // Reactivar desbloquea a quien llegó al límite de intentos. Al desactivar
    // también se pone en 0: así backend-login distingue una cuenta desactivada
    // por un administrador (no se reactiva recuperando la contraseña) de una
    // bloqueada por intentos fallidos (sí).
    usuario.intentos_fallidos = 0;
    if (!activo) {
      // Al desactivar, se cierra cualquier sesión activa.
      await this.cerrarSesiones(usuario.id);
    }
    await this.usuarioRepository.save(usuario);
    return this.aSalida(usuario);
  }

  // ------------------------------------------------------------- permisos

  async permisosDe(actor: Actor, id: number) {
    const usuario = await this.buscarUsuario(id);
    this.asegurarGestionable(actor, usuario);

    const [efectivos, delegados, asignables] = await Promise.all([
      this.permisosEfectivos(id),
      this.usuarioPermisoRepository.find({ where: { usuarioId: id }, order: { otorgadoAt: 'ASC' } }),
      this.codigosAsignables(actor, usuario),
    ]);

    const idsOtorgantes = [...new Set(delegados.map((d) => d.otorgadoPor).filter((x): x is number => !!x))];
    const otorgantes = idsOtorgantes.length
      ? await this.usuarioRepository.find({ where: { id: In(idsOtorgantes) } })
      : [];
    const nombreDe = new Map(otorgantes.map((o) => [o.id, `${o.nombres} ${o.apellidos}`]));

    return {
      usuario: this.aSalida(usuario),
      base: efectivos
        .filter((p) => p.origen !== 'DELEGADO')
        .map((p) => ({ codigo: p.codigo, origen: p.origen })),
      delegados: delegados.map((d) => ({
        codigo: d.permiso.codigo,
        otorgado_por: d.otorgadoPor
          ? { id: d.otorgadoPor, nombre: nombreDe.get(d.otorgadoPor) ?? '—' }
          : null,
        otorgado_at: d.otorgadoAt,
        puede_quitar: this.esAdmin(actor) || d.otorgadoPor === actor.sub,
      })),
      asignables: [...asignables].sort(),
    };
  }

  /**
   * Deja al usuario con exactamente `codigos` como permisos delegados:
   * otorga los que faltan y quita los que sobran, respetando las reglas.
   */
  async asignarPermisos(actor: Actor, id: number, codigos: string[]) {
    const usuario = await this.buscarUsuario(id);
    this.asegurarGestionable(actor, usuario);
    if (usuario.rol.nombre_rol === Role.ADMINISTRADOR) {
      throw new BadRequestException('El administrador ya tiene todos los permisos');
    }

    const catalogo = new Map((await this.permisoRepository.find()).map((p) => [p.codigo, p]));
    const desconocidos = codigos.filter((c) => !catalogo.has(c));
    if (desconocidos.length) {
      throw new BadRequestException(`Permisos inexistentes: ${desconocidos.join(', ')}`);
    }

    const [efectivos, actuales, asignables] = await Promise.all([
      this.permisosEfectivos(id),
      this.usuarioPermisoRepository.find({ where: { usuarioId: id } }),
      this.codigosAsignables(actor, usuario),
    ]);
    // Lo que ya tiene por su rol o su carrera no hace falta delegarlo.
    const base = new Set(efectivos.filter((p) => p.origen !== 'DELEGADO').map((p) => p.codigo));
    const yaDelegados = new Set(actuales.map((d) => d.permiso.codigo));
    const pedidos = new Set(codigos);

    // Solo se otorga lo que falta y no viene ya por rol/carrera; solo se quita
    // lo que se desmarcó. Una delegación que coincide con un permiso base se
    // conserva si viene en la lista (antes se intentaba quitar y, si la había
    // otorgado otra persona, bloqueaba cualquier cambio de permisos).
    const aOtorgar = [...pedidos].filter((c) => !base.has(c) && !yaDelegados.has(c));
    const aQuitar = actuales.filter((d) => !pedidos.has(d.permiso.codigo));

    for (const codigo of aOtorgar) {
      if (!asignables.has(codigo)) {
        throw new ForbiddenException(
          `No puedes delegar "${catalogo.get(codigo)!.nombre}": solo puedes delegar permisos que tú tienes`,
        );
      }
    }
    for (const d of aQuitar) {
      if (!this.esAdmin(actor) && d.otorgadoPor !== actor.sub) {
        throw new ForbiddenException(
          `"${d.permiso.nombre}" lo otorgó otra persona: solo ella o un administrador pueden quitarlo`,
        );
      }
    }

    await this.dataSource.transaction(async (manager) => {
      if (aQuitar.length) {
        await manager.delete(UsuarioPermiso, { id: In(aQuitar.map((d) => d.id)) });
      }
      for (const codigo of aOtorgar) {
        await manager.save(UsuarioPermiso, {
          usuarioId: id,
          permiso: catalogo.get(codigo)!,
          otorgadoPor: actor.sub,
        });
      }
    });

    // Si el usuario es docente y perdió permisos, sus estudiantes también.
    if (aQuitar.length) await this.limpiarDelegaciones(id);

    return this.permisosDe(actor, id);
  }
}
