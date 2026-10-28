import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as bcrypt from 'bcrypt';
import ExcelJS from 'exceljs';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { Rol } from '../roles/entities/rol.entity';
import { Carrera } from '../carreras/entities/carrera.entity';
import { Role } from '../../common/enums/roles.enum';
import { CrearEstudianteDto } from './dto/estudiante.dto';
import { errorCorreoInstitucional } from '../../common/validators/correo-institucional';
import type { Actor } from './estudiantes.service';

/** Máximo de estudiantes por archivo (el hash de cada contraseña tarda ~70 ms). */
export const MAX_FILAS = 500;
/** Tamaño máximo del archivo, en bytes. */
export const MAX_BYTES = 2 * 1024 * 1024;

const HOJA = 'Estudiantes';

/**
 * Columnas de la plantilla, en orden. `regla` es lo que se muestra en la
 * hoja «Instrucciones» y en la nota de cada encabezado: la rúbrica para el
 * docente. Las reglas son las mismas de CrearEstudianteDto.
 */
const COLUMNAS = [
  {
    clave: 'cedula',
    titulo: 'Cédula',
    obligatoria: true,
    regla:
      'Cédula ecuatoriana de 10 dígitos, válida (provincia 01–24 o 30 y dígito verificador). Sin guiones ni espacios. No puede repetirse en el archivo ni existir en el sistema con otro correo.',
    ejemplo: '1300011119',
    ancho: 14,
  },
  {
    clave: 'nombres',
    titulo: 'Nombres',
    obligatoria: true,
    regla:
      'De 2 a 100 caracteres, solo letras (se permiten tildes, ñ, espacios y apóstrofo).',
    ejemplo: 'Ana María',
    ancho: 22,
  },
  {
    clave: 'apellidos',
    titulo: 'Apellidos',
    obligatoria: true,
    regla:
      'De 2 a 100 caracteres, solo letras (se permiten tildes, ñ, espacios y apóstrofo).',
    ejemplo: 'Anchundia Loor',
    ancho: 22,
  },
  {
    clave: 'correo',
    titulo: 'Correo',
    obligatoria: true,
    regla:
      'Correo institucional del estudiante: e + su cédula @live.uleam.edu.ec. Es con el que inicia sesión. No puede repetirse en el archivo ni pertenecer a otro usuario.',
    ejemplo: 'e1300011119@live.uleam.edu.ec',
    ancho: 34,
  },
  {
    clave: 'telefono',
    titulo: 'Teléfono',
    obligatoria: false,
    regla:
      'Opcional. Celular 09XXXXXXXX (10 dígitos) o convencional 0[2-7]XXXXXXX (9 dígitos).',
    ejemplo: '0991234567',
    ancho: 14,
  },
  {
    clave: 'carrera',
    titulo: 'Carrera',
    obligatoria: true,
    regla:
      'Elegir de la lista desplegable (también se acepta el código, p. ej. AGROPECUARIA).',
    ejemplo: 'Agropecuaria',
    ancho: 22,
  },
] as const;

/** Mensaje cuando una columna obligatoria llega vacía. */
const FALTA: Record<string, string> = {
  cedula: 'Falta la cédula',
  nombres: 'Faltan los nombres',
  apellidos: 'Faltan los apellidos',
  correo: 'Falta el correo',
};

type Clave = (typeof COLUMNAS)[number]['clave'];

export type EstadoFila = 'NUEVO' | 'YA_REGISTRADO' | 'ERROR';

export interface FilaImportada {
  /** Número de fila en Excel (la 1 es el encabezado). */
  fila: number;
  cedula: string;
  nombres: string;
  apellidos: string;
  correo: string;
  telefono: string;
  carrera: string;
  estado: EstadoFila;
  errores: string[];
}

export interface ResultadoValidacion {
  filas: FilaImportada[];
  resumen: {
    total: number;
    nuevos: number;
    yaRegistrados: number;
    conErrores: number;
  };
}

/** Minúsculas, sin tildes ni signos: para comparar encabezados y carreras. */
const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Encabezados aceptados para cada columna (ya normalizados). */
const ALIAS: Record<string, Clave> = {
  cedula: 'cedula',
  numerodecedula: 'cedula',
  nombres: 'nombres',
  nombre: 'nombres',
  apellidos: 'apellidos',
  apellido: 'apellidos',
  correo: 'correo',
  correoelectronico: 'correo',
  email: 'correo',
  telefono: 'telefono',
  celular: 'telefono',
  carrera: 'carrera',
};

/**
 * Texto de una celda. Excel guarda como número lo que parece número y le
 * quita el 0 inicial: 0912345678 llega como 912345678. Por eso la cédula se
 * completa a 10 dígitos y al teléfono se le devuelve el 0 (todos empiezan
 * con 0). Un correo escrito en Excel suele volverse hipervínculo.
 */
function textoDe(celda: ExcelJS.Cell, clave: Clave): string {
  const valor = celda.value;
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') {
    const digitos = String(Math.trunc(valor));
    if (clave === 'cedula') return digitos.padStart(10, '0');
    if (clave === 'telefono') return `0${digitos}`;
    return digitos;
  }
  return celda.text.trim();
}

/** Importación masiva de estudiantes desde la plantilla de Excel. */
@Injectable()
export class ImportacionService {
  constructor(
    @InjectRepository(Usuario)
    private usuarioRepository: Repository<Usuario>,
    @InjectRepository(Rol)
    private rolRepository: Repository<Rol>,
    @InjectRepository(Carrera)
    private carreraRepository: Repository<Carrera>,
    private dataSource: DataSource,
  ) {}

  private carrerasActivas() {
    return this.carreraRepository.find({
      where: { activo: true },
      order: { id: 'ASC' },
    });
  }

  // ------------------------------------------------------------- plantilla

  /** Plantilla .xlsx: hoja para llenar (con la lista de carreras) e instrucciones. */
  async plantilla(): Promise<Buffer> {
    const carreras = await this.carrerasActivas();
    const libro = new ExcelJS.Workbook();
    libro.creator = 'Sistema Guanábana';

    const hoja = libro.addWorksheet(HOJA, {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    hoja.columns = COLUMNAS.map((c) => ({
      header: c.titulo,
      key: c.clave,
      width: c.ancho,
    }));
    const encabezado = hoja.getRow(1);
    encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    encabezado.height = 20;
    COLUMNAS.forEach((c, i) => {
      const celda = encabezado.getCell(i + 1);
      celda.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: c.obligatoria ? 'FF2E7D32' : 'FF757575' },
      };
      celda.note = `${c.obligatoria ? 'Obligatoria' : 'Opcional'}. ${c.regla}`;
    });

    // Lista de carreras en una hoja oculta (una lista escrita en la validación
    // tiene un límite de 255 caracteres).
    const lista = libro.addWorksheet('Carreras', { state: 'veryHidden' });
    carreras.forEach((c, i) => (lista.getCell(i + 1, 1).value = c.nombre));

    for (let fila = 2; fila <= MAX_FILAS + 1; fila++) {
      // Texto: así Excel no quita el 0 inicial de la cédula ni del teléfono.
      hoja.getCell(fila, 1).numFmt = '@';
      hoja.getCell(fila, 5).numFmt = '@';
      hoja.getCell(fila, 6).dataValidation = {
        type: 'list',
        allowBlank: false,
        formulae: [`Carreras!$A$1:$A$${Math.max(carreras.length, 1)}`],
        showErrorMessage: true,
        errorTitle: 'Carrera no válida',
        error: 'Elige una carrera de la lista.',
      };
    }

    const ayuda = libro.addWorksheet('Instrucciones');
    ayuda.columns = [
      { key: 'a', width: 14 },
      { key: 'b', width: 13 },
      { key: 'c', width: 80 },
      { key: 'd', width: 32 },
    ];
    ayuda.addRow(['Cómo llenar la hoja «Estudiantes»']).font = {
      bold: true,
      size: 14,
    };
    ayuda.addRow([]);
    const titulos = ayuda.addRow([
      'Columna',
      '¿Obligatoria?',
      'Regla',
      'Ejemplo',
    ]);
    titulos.font = { bold: true };
    for (const c of COLUMNAS) {
      const fila = ayuda.addRow([
        c.titulo,
        c.obligatoria ? 'Sí' : 'No',
        c.regla,
        c.ejemplo,
      ]);
      fila.getCell(3).alignment = { wrapText: true, vertical: 'top' };
    }
    ayuda.addRow([]);
    ayuda.addRow(['Reglas generales']).font = { bold: true };
    const generales = [
      'Una fila por estudiante, desde la fila 2. No cambies ni muevas los encabezados de la fila 1.',
      `Máximo ${MAX_FILAS} estudiantes por archivo y 2 MB. Solo archivos .xlsx (Excel).`,
      'Las filas completamente vacías se ignoran.',
      'Todos quedan con el rol ESTUDIANTE y activos. Su contraseña temporal es su cédula y se les pide cambiarla en el primer ingreso.',
      'Si alguna fila tiene errores no se registra ninguna: el sistema muestra cada error con su número de fila para corregirlo y volver a subir el archivo.',
      'Un estudiante que ya existe con la misma cédula y el mismo correo se omite (así se puede volver a subir el mismo archivo).',
      'Las carreras disponibles son: ' +
        carreras.map((c) => c.nombre).join(', ') +
        '.',
    ];
    for (const texto of generales) {
      const fila = ayuda.addRow(['•', '', texto]);
      fila.getCell(3).alignment = { wrapText: true, vertical: 'top' };
    }

    return Buffer.from(await libro.xlsx.writeBuffer());
  }

  // ------------------------------------------------------------- lectura

  /** Lee la hoja y devuelve las filas como texto, o un error del archivo completo. */
  private async leer(archivo: Buffer) {
    const libro = new ExcelJS.Workbook();
    try {
      await libro.xlsx.load(archivo as unknown as ExcelJS.Buffer);
    } catch {
      throw new BadRequestException(
        'No se pudo leer el archivo: debe ser un Excel .xlsx',
      );
    }
    const hoja =
      libro.getWorksheet(HOJA) ??
      libro.worksheets.find((h) => h.state === 'visible');
    if (!hoja)
      throw new BadRequestException('El archivo no tiene ninguna hoja');

    // Columna de cada campo según el encabezado (el orden puede variar).
    const posicion = new Map<Clave, number>();
    hoja.getRow(1).eachCell((celda, col) => {
      const clave = ALIAS[normalizar(celda.text)];
      if (clave && !posicion.has(clave)) posicion.set(clave, col);
    });
    const faltan = COLUMNAS.filter((c) => !posicion.has(c.clave)).map(
      (c) => c.titulo,
    );
    if (faltan.length) {
      throw new BadRequestException(
        `Faltan columnas en la fila 1 de la hoja «${hoja.name}»: ${faltan.join(', ')}. Usa la plantilla.`,
      );
    }

    const filas: Omit<FilaImportada, 'estado' | 'errores'>[] = [];
    for (let n = 2; n <= hoja.rowCount; n++) {
      const fila = hoja.getRow(n);
      const datos = Object.fromEntries(
        COLUMNAS.map((c) => [
          c.clave,
          textoDe(fila.getCell(posicion.get(c.clave)!), c.clave),
        ]),
      ) as Record<Clave, string>;
      if (Object.values(datos).every((v) => v === '')) continue;
      filas.push({ fila: n, ...datos });
      if (filas.length > MAX_FILAS) {
        throw new BadRequestException(
          `El archivo tiene más de ${MAX_FILAS} estudiantes: divídelo en varios`,
        );
      }
    }
    if (!filas.length)
      throw new BadRequestException(
        'La hoja no tiene estudiantes desde la fila 2',
      );
    return filas;
  }

  // ------------------------------------------------------------- validación

  private asegurarPuedeCrearEstudiantes(actor: Actor) {
    if (actor.rol !== Role.ADMINISTRADOR && actor.rol !== Role.DOCENTE) {
      throw new ForbiddenException(
        'Solo administradores y docentes registran estudiantes',
      );
    }
  }

  /** Valida cada fila con las reglas de CrearEstudianteDto y contra la base. */
  async validar(actor: Actor, archivo: Buffer) {
    this.asegurarPuedeCrearEstudiantes(actor);
    const leidas = await this.leer(archivo);
    const carreras = await this.carrerasActivas();
    const rol = await this.rolRepository.findOne({
      where: { nombre_rol: Role.ESTUDIANTE },
    });
    if (!rol) throw new BadRequestException('No existe el rol ESTUDIANTE');

    const carreraPorTexto = new Map<string, Carrera>();
    for (const c of carreras) {
      carreraPorTexto.set(normalizar(c.nombre), c);
      carreraPorTexto.set(normalizar(c.codigo), c);
    }

    const filas: (FilaImportada & {
      dto?: CrearEstudianteDto;
      carreraId?: number;
    })[] = [];
    // El formato institucional se revisa al final: a quien ya está registrado
    // con la misma cédula y correo (aunque sea un correo antiguo) se le omite.
    const correoNoInstitucional = new Map<number, string>();
    for (const leida of leidas) {
      const errores: string[] = [];
      const carrera = carreraPorTexto.get(normalizar(leida.carrera));
      if (!leida.carrera) errores.push('Falta la carrera');
      else if (!carrera)
        errores.push(
          `Carrera «${leida.carrera}» no existe: elígela de la lista`,
        );

      const dto = plainToInstance(CrearEstudianteDto, {
        cedula: leida.cedula,
        nombres: leida.nombres,
        apellidos: leida.apellidos,
        correo: leida.correo,
        telefono: leida.telefono,
        rol_id: rol.id,
        carrera_id: carrera?.id,
      });
      const fallidos = new Set<string>();
      for (const e of await validate(dto)) {
        fallidos.add(e.property);
        const titulo =
          COLUMNAS.find((c) => c.clave === e.property)?.titulo ?? e.property;
        const vacio = !leida[e.property as Clave];
        errores.push(
          vacio
            ? (FALTA[e.property] ?? `Falta ${titulo}`)
            : Object.values(e.constraints ?? {})[0],
        );
      }
      if (dto.correo && !fallidos.has('correo')) {
        const errorCorreo = errorCorreoInstitucional(
          dto.correo,
          Role.ESTUDIANTE,
          fallidos.has('cedula') ? null : dto.cedula,
        );
        if (errorCorreo) correoNoInstitucional.set(leida.fila, errorCorreo);
      }
      // Los datos ya limpios (correo en minúsculas, espacios recortados).
      filas.push({
        ...leida,
        cedula: dto.cedula ?? leida.cedula,
        nombres: dto.nombres ?? leida.nombres,
        apellidos: dto.apellidos ?? leida.apellidos,
        correo: dto.correo ?? leida.correo,
        telefono: dto.telefono ?? '',
        carrera: carrera?.nombre ?? leida.carrera,
        estado: errores.length ? 'ERROR' : 'NUEVO',
        errores,
        dto,
        carreraId: carrera?.id,
      });
    }

    // Repetidos dentro del mismo archivo.
    for (const campo of ['cedula', 'correo'] as const) {
      const primera = new Map<string, number>();
      for (const f of filas) {
        if (!f[campo]) continue;
        const previa = primera.get(f[campo]);
        if (previa === undefined) primera.set(f[campo], f.fila);
        else {
          f.estado = 'ERROR';
          f.errores.push(
            `${campo === 'cedula' ? 'Cédula repetida' : 'Correo repetido'}: ya está en la fila ${previa}`,
          );
        }
      }
    }

    // Contra los usuarios que ya existen.
    const cedulas = filas.map((f) => f.cedula).filter(Boolean);
    const correos = filas.map((f) => f.correo).filter(Boolean);
    const existentes = await this.usuarioRepository.find({
      where: [{ cedula: In(cedulas) }, { correo: In(correos) }],
    });
    const porCedula = new Map(existentes.map((u) => [u.cedula, u]));
    const porCorreo = new Map(
      existentes.map((u) => [u.correo.toLowerCase(), u]),
    );
    for (const f of filas) {
      const conCedula = porCedula.get(f.cedula);
      const conCorreo = porCorreo.get(f.correo);
      if (!conCedula && !conCorreo) continue;
      if (conCedula && conCedula === conCorreo) {
        if (f.estado === 'ERROR') continue;
        if (conCedula.rol?.nombre_rol !== Role.ESTUDIANTE) {
          f.estado = 'ERROR';
          f.errores.push(
            `Esa cédula es de un usuario ${conCedula.rol?.nombre_rol ?? ''}, no de un estudiante`,
          );
        } else {
          f.estado = 'YA_REGISTRADO';
        }
        continue;
      }
      f.estado = 'ERROR';
      if (conCedula)
        f.errores.push('Ya existe un usuario con esa cédula y otro correo');
      if (conCorreo) f.errores.push('Ese correo ya pertenece a otro usuario');
    }
    for (const f of filas) {
      const error = correoNoInstitucional.get(f.fila);
      if (!error || f.estado === 'YA_REGISTRADO') continue;
      f.estado = 'ERROR';
      f.errores.push(error);
    }

    const contar = (e: EstadoFila) =>
      filas.filter((f) => f.estado === e).length;
    return {
      rolId: rol.id,
      filas,
      resumen: {
        total: filas.length,
        nuevos: contar('NUEVO'),
        yaRegistrados: contar('YA_REGISTRADO'),
        conErrores: contar('ERROR'),
      },
    };
  }

  /** Solo lo que ve el usuario (sin los DTO internos). */
  async previsualizar(
    actor: Actor,
    archivo: Buffer,
  ): Promise<ResultadoValidacion> {
    const { filas, resumen } = await this.validar(actor, archivo);
    return {
      filas: filas.map(({ dto: _dto, carreraId: _c, ...f }) => f),
      resumen,
    };
  }

  // ------------------------------------------------------------- registro

  /**
   * Registra a los estudiantes nuevos. Todo o nada: si una fila tiene
   * errores no se registra ninguno, y la inserción va en una transacción.
   */
  async importar(actor: Actor, archivo: Buffer) {
    const { filas, resumen, rolId } = await this.validar(actor, archivo);
    if (resumen.conErrores) {
      throw new BadRequestException(
        `El archivo tiene ${resumen.conErrores} fila(s) con errores: corrígelas y vuelve a subirlo. No se registró a nadie.`,
      );
    }
    const nuevos = filas.filter((f) => f.estado === 'NUEVO');

    // Contraseña temporal = cédula (igual que al crear uno por uno).
    const hashes = await Promise.all(
      nuevos.map((f) => bcrypt.hash(f.cedula, 10)),
    );

    if (!nuevos.length)
      return { registrados: 0, omitidos: resumen.yaRegistrados };
    await this.dataSource.transaction(async (manager) => {
      await manager.insert(
        Usuario,
        nuevos.map((f, i) => ({
          cedula: f.cedula,
          nombres: f.nombres,
          apellidos: f.apellidos,
          telefono: f.telefono || undefined,
          correo: f.correo,
          password_hash: hashes[i],
          rol: { id: rolId },
          carrera: { id: f.carreraId },
          creadoPor: actor.sub,
          activo: true,
          intentos_fallidos: 0,
          debeCambiarClave: true,
        })),
      );
    });

    return { registrados: nuevos.length, omitidos: resumen.yaRegistrados };
  }
}
