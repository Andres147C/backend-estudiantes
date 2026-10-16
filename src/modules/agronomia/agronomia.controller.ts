import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SesionGuard } from '../auth/guards/sesion.guard';
import { PermisosGuard, RequierePermisos } from '../auth/guards/permisos.guard';
import type { RequestConUsuario } from './comun';
import {
  ActualizarCursoDto,
  ActualizarInsumoDto,
  ActualizarLoteDto,
  ActualizarPlanificacionDto,
  AsignarEstudiantesDto,
  ConsumoInsumoDto,
  CrearCursoDto,
  CrearInsumoDto,
  CrearLoteDto,
  CrearPlanificacionDto,
  DescartarSugerenciaDto,
  EstadoTareaDto,
  EstudiantesCursoDto,
  MovimientoInsumoDto,
  RangoFechasDto,
  RecomendacionDto,
} from './dto/agronomia.dto';
import { AgronomiaService } from './agronomia.service';
import { LotesService } from './lotes.service';
import { PlanificacionesService } from './planificaciones.service';
import { InsumosService } from './insumos.service';
import { CursosService } from './cursos.service';
import { RecomendacionesService } from './recomendaciones.service';

const enteroOpcional = new ParseIntPipe({ optional: true });

/** Panel de inicio, catálogos y las tareas del propio usuario. */
@UseGuards(SesionGuard, PermisosGuard)
@Controller('agronomia')
export class AgronomiaController {
  constructor(private readonly servicio: AgronomiaService) {}

  @RequierePermisos('AGRO_DASHBOARD')
  @Get('panel')
  panel() {
    return this.servicio.panel();
  }

  @RequierePermisos('AGRO_ACTIVIDADES', 'AGRO_LOTES', 'AGRO_RECOMENDACIONES', 'AGRO_CURSOS')
  @Get('catalogos')
  catalogos(@Req() req: RequestConUsuario) {
    return this.servicio.catalogos(req.user);
  }

  @RequierePermisos('AGRO_ACTIVIDADES', 'AGRO_CURSOS')
  @Get('estudiantes')
  estudiantes(
    @Query('busqueda') busqueda?: string,
    @Query('carrera_id', enteroOpcional) carreraId?: number,
    @Query('curso_id', enteroOpcional) cursoId?: number,
  ) {
    return this.servicio.estudiantes(busqueda, carreraId, cursoId);
  }

  // Cualquier usuario con sesión: cada uno ve y actualiza sus propias tareas.
  @Get('mis-tareas')
  misTareas(@Req() req: RequestConUsuario) {
    return this.servicio.misTareas(req.user);
  }

  @Patch('tareas/:id/estado')
  estadoTarea(@Req() req: RequestConUsuario, @Param('id', ParseIntPipe) id: number, @Body() dto: EstadoTareaDto) {
    return this.servicio.cambiarEstado(req.user, id, dto.estado);
  }

  @Post('tareas/:id/insumos')
  consumo(@Req() req: RequestConUsuario, @Param('id', ParseIntPipe) id: number, @Body() dto: ConsumoInsumoDto) {
    return this.servicio.registrarConsumo(req.user, id, dto);
  }
}

@UseGuards(SesionGuard, PermisosGuard)
@RequierePermisos('AGRO_LOTES')
@Controller('agronomia/lotes')
export class LotesController {
  constructor(private readonly servicio: LotesService) {}

  @Get()
  listar() {
    return this.servicio.listar();
  }

  @Get(':id')
  detalle(@Param('id', ParseIntPipe) id: number) {
    return this.servicio.detalle(id);
  }

  // El calendario también necesita las plantas del lote elegido.
  @RequierePermisos('AGRO_LOTES', 'AGRO_ACTIVIDADES')
  @Get(':id/plantas')
  plantas(@Param('id', ParseIntPipe) id: number) {
    return this.servicio.plantas(id);
  }

  @Post()
  crear(@Body() dto: CrearLoteDto) {
    return this.servicio.crear(dto);
  }

  @Put(':id')
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarLoteDto) {
    return this.servicio.actualizar(id, dto);
  }
}

@UseGuards(SesionGuard, PermisosGuard)
@RequierePermisos('AGRO_ACTIVIDADES')
@Controller('agronomia/planificaciones')
export class PlanificacionesController {
  constructor(private readonly servicio: PlanificacionesService) {}

  @Get()
  listar(@Query() rango: RangoFechasDto) {
    return this.servicio.listar(rango.desde, rango.hasta, rango.lote_id);
  }

  @Get('sugerencias')
  sugerencias(@Query() rango: RangoFechasDto) {
    return this.servicio.sugerencias(rango.desde, rango.hasta, rango.lote_id);
  }

  @Post('sugerencias/descartar')
  descartar(@Req() req: RequestConUsuario, @Body() dto: DescartarSugerenciaDto) {
    return this.servicio.descartar(req.user, dto);
  }

  @Get(':id')
  obtener(@Param('id', ParseIntPipe) id: number) {
    return this.servicio.obtener(id);
  }

  @Post()
  crear(@Req() req: RequestConUsuario, @Body() dto: CrearPlanificacionDto) {
    return this.servicio.crear(req.user, dto);
  }

  @Put(':id')
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarPlanificacionDto) {
    return this.servicio.actualizar(id, dto);
  }

  @Put(':id/asignaciones')
  asignar(
    @Req() req: RequestConUsuario,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AsignarEstudiantesDto,
  ) {
    return this.servicio.asignar(req.user, id, dto);
  }

  /** ?serie=true cancela también las siguientes actividades de la misma repetición. */
  @Patch(':id/cancelar')
  cancelar(
    @Param('id', ParseIntPipe) id: number,
    @Query('serie', new DefaultValuePipe(false), ParseBoolPipe) serie: boolean,
  ) {
    return this.servicio.cancelar(id, serie);
  }
}

@UseGuards(SesionGuard, PermisosGuard)
@RequierePermisos('AGRO_INSUMOS')
@Controller('agronomia/insumos')
export class InsumosController {
  constructor(private readonly servicio: InsumosService) {}

  @Get()
  listar() {
    return this.servicio.listar();
  }

  @Post()
  crear(@Req() req: RequestConUsuario, @Body() dto: CrearInsumoDto) {
    return this.servicio.crear(req.user, dto);
  }

  @Put(':id')
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarInsumoDto) {
    return this.servicio.actualizar(id, dto);
  }

  @Get(':id/movimientos')
  movimientos(@Param('id', ParseIntPipe) id: number) {
    return this.servicio.movimientos(id);
  }

  @Post(':id/movimientos')
  movimiento(
    @Req() req: RequestConUsuario,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MovimientoInsumoDto,
  ) {
    return this.servicio.movimiento(req.user, id, dto);
  }
}

@UseGuards(SesionGuard, PermisosGuard)
@RequierePermisos('AGRO_CURSOS')
@Controller('agronomia/cursos')
export class CursosController {
  constructor(private readonly servicio: CursosService) {}

  @Get()
  listar(@Req() req: RequestConUsuario) {
    return this.servicio.listar(req.user);
  }

  @Get('carreras')
  carreras() {
    return this.servicio.carreras();
  }

  @Post()
  crear(@Req() req: RequestConUsuario, @Body() dto: CrearCursoDto) {
    return this.servicio.crear(req.user, dto);
  }

  @Put(':id')
  actualizar(@Req() req: RequestConUsuario, @Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarCursoDto) {
    return this.servicio.actualizar(req.user, id, dto);
  }

  @Get(':id/estudiantes')
  estudiantes(@Req() req: RequestConUsuario, @Param('id', ParseIntPipe) id: number) {
    return this.servicio.estudiantes(req.user, id);
  }

  @Put(':id/estudiantes')
  inscribir(
    @Req() req: RequestConUsuario,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EstudiantesCursoDto,
  ) {
    return this.servicio.inscribir(req.user, id, dto.estudiantes);
  }
}

@UseGuards(SesionGuard, PermisosGuard)
@RequierePermisos('AGRO_RECOMENDACIONES')
@Controller('agronomia/recomendaciones')
export class RecomendacionesController {
  constructor(private readonly servicio: RecomendacionesService) {}

  @Get()
  listar() {
    return this.servicio.listar();
  }

  @Post()
  crear(@Body() dto: RecomendacionDto) {
    return this.servicio.crear(dto);
  }

  @Put(':id')
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: RecomendacionDto) {
    return this.servicio.actualizar(id, dto);
  }
}
