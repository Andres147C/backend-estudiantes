import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { SesionGuard } from './guards/sesion.guard';
import { PermisosGuard } from './guards/permisos.guard';

// La autenticación la resuelve backend-login (servicio compartido); aquí solo
// se valida la sesión contra él y se aplican los roles y permisos de este módulo.
@Module({
  controllers: [AuthController],
  providers: [SesionGuard, PermisosGuard],
  exports: [SesionGuard, PermisosGuard],
})
export class AuthModule {}
