import {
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
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { EstudiantesService, Actor } from './estudiantes.service';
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
  constructor(private readonly estudiantesService: EstudiantesService) {}

  /** Roles que el usuario puede asignar, carreras, catálogo de permisos y sus propios permisos. */
  @Get('catalogos')
  catalogos(@Req() req: RequestConActor) {
    return this.estudiantesService.catalogos(req.user);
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
