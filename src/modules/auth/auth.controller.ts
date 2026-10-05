import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { SesionGuard, UsuarioSesion } from './guards/sesion.guard';

@Controller('auth')
export class AuthController {
  /** Perfil del usuario de la sesión (lo usa frontend-estudiantes al cargar). */
  @UseGuards(SesionGuard)
  @Get('me')
  perfil(@Req() req: Request & { user: UsuarioSesion }) {
    return req.user;
  }
}
