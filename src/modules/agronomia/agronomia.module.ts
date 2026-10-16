import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  AgronomiaController,
  CursosController,
  InsumosController,
  LotesController,
  PlanificacionesController,
  RecomendacionesController,
} from './agronomia.controller';
import { AgronomiaService } from './agronomia.service';
import { LotesService } from './lotes.service';
import { PlanificacionesService } from './planificaciones.service';
import { InsumosService } from './insumos.service';
import { CursosService } from './cursos.service';
import { RecomendacionesService } from './recomendaciones.service';

/**
 * Gestión agronómica (tesis de García): lotes, calendario de actividades,
 * insumos, cursos, recomendaciones y panel de decisiones rápidas.
 * Las tablas las crea sql/gestion_agronomica.sql.
 */
@Module({
  imports: [AuthModule],
  controllers: [
    AgronomiaController,
    LotesController,
    PlanificacionesController,
    InsumosController,
    CursosController,
    RecomendacionesController,
  ],
  providers: [
    AgronomiaService,
    LotesService,
    PlanificacionesService,
    InsumosService,
    CursosService,
    RecomendacionesService,
  ],
})
export class AgronomiaModule {}
