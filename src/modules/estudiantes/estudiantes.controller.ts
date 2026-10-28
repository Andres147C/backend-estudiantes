import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { EstudiantesService, Actor } from './estudiantes.service';
import { ImportacionService, MAX_BYTES } from './importacion.service';
import {
  CrearEstudianteDto,
  ActualizarEstudianteDto,
  CambiarEstadoDto,
  AsignarPermisosDto,
} from './dto/estudiante.dto';
import { SesionGuard } from '../auth/guards/sesion.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/guards/roles.decorator';
import { Role } from '../../common/enums/roles.enum';

type RequestConActor = Request & { user: Actor };

// Administradores y docentes. Lo que cada uno puede hacer (qué roles crea,
// qué permisos delega) lo decide EstudiantesService.
@UseGuards(SesionGuard, RolesGuard)
@Roles(Role.ADMINISTRADOR, Role.DOCENTE)
@Controller('estudiantes')
export class EstudiantesController {
  constructor(
    private readonly estudiantesService: EstudiantesService,
    private readonly importacionService: ImportacionService,
  ) {}

  /** Roles que el usuario puede asignar, carreras, catálogo de permisos y sus propios permisos. */
  @Get('catalogos')
  catalogos(@Req() req: RequestConActor) {
    return this.estudiantesService.catalogos(req.user);
  }

  // --- Importación masiva desde Excel (antes de las rutas con :id) ---

  /** Plantilla .xlsx con la hoja para llenar y las instrucciones (la rúbrica). */
  @Get('importar/plantilla')
  async plantilla(@Res() res: Response) {
    const archivo = await this.importacionService.plantilla();
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':
        'attachment; filename="plantilla-estudiantes.xlsx"',
    });
    res.send(archivo);
  }

  /** Revisa el archivo fila por fila sin registrar a nadie. */
  @Post('importar/validar')
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES } }),
  )
  validarImportacion(
    @Req() req: RequestConActor,
    @UploadedFile() archivo?: Express.Multer.File,
  ) {
    return this.importacionService.previsualizar(
      req.user,
      this.contenido(archivo),
    );
  }

  /** Registra a los estudiantes nuevos del archivo (todo o nada). */
  @Post('importar')
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES } }),
  )
  importar(
    @Req() req: RequestConActor,
    @UploadedFile() archivo?: Express.Multer.File,
  ) {
    return this.importacionService.importar(req.user, this.contenido(archivo));
  }

  private contenido(archivo?: Express.Multer.File) {
    if (!archivo) throw new BadRequestException('Adjunta el archivo de Excel');
    if (!/\.xlsx$/i.test(archivo.originalname)) {
      throw new BadRequestException(
        'El archivo debe ser un Excel .xlsx (usa la plantilla)',
      );
    }
    return archivo.buffer;
  }

  @Get()
  listar(@Req() req: RequestConActor, @Query('busqueda') busqueda?: string) {
    return this.estudiantesService.listar(req.user, busqueda);
  }

  @Get(':id')
  obtener(@Req() req: RequestConActor, @Param('id', ParseIntPipe) id: number) {
    return this.estudiantesService.obtener(req.user, id);
  }

  @Post()
  crear(@Req() req: RequestConActor, @Body() dto: CrearEstudianteDto) {
    return this.estudiantesService.crear(req.user, dto);
  }

  @Put(':id')
  actualizar(
    @Req() req: RequestConActor,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarEstudianteDto,
  ) {
    return this.estudiantesService.actualizar(req.user, id, dto);
  }

  @Patch(':id/estado')
  cambiarEstado(
    @Req() req: RequestConActor,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoDto,
  ) {
    return this.estudiantesService.cambiarEstado(req.user, id, dto.activo);
  }

  /** Permisos del usuario: base (rol/carrera), delegados y los que el actor puede delegar. */
  @Get(':id/permisos')
  permisos(@Req() req: RequestConActor, @Param('id', ParseIntPipe) id: number) {
    return this.estudiantesService.permisosDe(req.user, id);
  }

  /** Reemplaza el conjunto de permisos delegados del usuario. */
  @Put(':id/permisos')
  asignarPermisos(
    @Req() req: RequestConActor,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AsignarPermisosDto,
  ) {
    return this.estudiantesService.asignarPermisos(req.user, id, dto.permisos);
  }
}
