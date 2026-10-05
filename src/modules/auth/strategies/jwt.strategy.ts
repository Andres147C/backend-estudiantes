import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';

export interface JwtPayload {
  sub: number;
  cedula: string;
  correo: string;
  nombres: string;
  apellidos: string;
  rol: string;
}

// Misma estrategia/secreto que backend-login: valida la FIRMA del token
// emitido por backend-login. No emite tokens nuevos (el login vive solo
// en backend-login).
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // Sin secreto configurado el servidor no arranca (nunca un valor por defecto).
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    return {
      sub: payload.sub,
      cedula: payload.cedula,
      correo: payload.correo,
      nombres: payload.nombres,
      apellidos: payload.apellidos,
      rol: payload.rol,
    };
  }
}
