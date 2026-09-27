import { Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Request } from 'express';
import { JwtGuard } from './guards/jwt.guard';
import { TokenSession } from './entities/token-session.entity';

interface RequestConUsuario extends Request {
  user?: {
    sub?: number;
    cedula?: string;
    correo?: string;
    nombres?: string;
    apellidos?: string;
    rol?: string;
  };
}

@Controller('auth')
export class AuthController {
  constructor(
    @InjectRepository(TokenSession)
    private tokenRepository: Repository<TokenSession>,
  ) {}

  @UseGuards(JwtGuard)
  @Get('me')
  perfil(@Req() req: RequestConUsuario) {
    // Los datos ya vienen validados en el propio token emitido por
    // backend-login; no hace falta consultar la BD.
    return req.user;
  }

  @UseGuards(JwtGuard)
  @Post('logout')
  async logout(@Req() req: Request) {
    const token = req.headers['authorization']?.split(' ')[1];
    if (token) {
      // Misma tabla `token_session` de guanabana3: cerrar sesión aquí
      // también la cierra en frontend-login.
      await this.tokenRepository.delete({ token_string: token });
    }
    return { success: true };
  }
}
