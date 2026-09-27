import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EstudiantesController } from './estudiantes.controller';
import { EstudiantesService } from './estudiantes.service';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { Rol } from '../roles/entities/rol.entity';
import { TokenSession } from '../auth/entities/token-session.entity';
import { Carrera } from '../carreras/entities/carrera.entity';
import { Permiso } from '../permisos/entities/permiso.entity';
import { UsuarioPermiso } from '../permisos/entities/usuario-permiso.entity';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Usuario, Rol, Carrera, Permiso, UsuarioPermiso, TokenSession]),
    AuthModule,
  ],
  controllers: [EstudiantesController],
  providers: [EstudiantesService],
})
export class EstudiantesModule {}
