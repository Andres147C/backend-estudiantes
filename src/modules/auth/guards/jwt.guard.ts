import {
  Injectable,
  UnauthorizedException,
  ExecutionContext,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TokenSession } from '../entities/token-session.entity';

// Ademas de validar la firma del JWT, verifica que la sesion siga activa
// en `token_session` (misma tabla que usa backend-login). Si el usuario
// cerro sesion desde frontend-login, aqui tambien queda invalidado.
@Injectable()
export class JwtGuard extends AuthGuard('jwt') {
  constructor(
    @InjectRepository(TokenSession)
    private tokenRepository: Repository<TokenSession>,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await super.canActivate(context);
    const request = context.switchToHttp().getRequest();
    const token = request.headers.authorization?.split(' ')[1];
    if (!token) throw new UnauthorizedException('Token inválido o expirado');

    const sesion = await this.tokenRepository.findOne({
      where: { token_string: token },
    });
    if (!sesion) {
      throw new UnauthorizedException('Sesión cerrada, inicia sesión nuevamente');
    }
    if (sesion.fecha_expiracion < new Date()) {
      throw new UnauthorizedException('Sesión expirada, inicia sesión nuevamente');
    }

    return true;
  }

  handleRequest<TUser = unknown>(err: unknown, user: unknown): TUser {
    if (err || !user) throw new UnauthorizedException('Token inválido o expirado');
    return user as TUser;
  }
}
