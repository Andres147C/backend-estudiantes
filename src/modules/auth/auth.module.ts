import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { SesionGuard } from './guards/sesion.guard';

// La autenticación la resuelve backend-login (servicio compartido); aquí solo
// se valida la sesión contra él y se aplican los roles de este módulo.
@Module({
  controllers: [AuthController],
  providers: [SesionGuard],
  exports: [SesionGuard],
})
export class AuthModule {}
