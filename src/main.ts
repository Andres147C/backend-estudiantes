import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Solo activar si el backend está detrás de un proxy/balanceador (ej. Nginx);
  // si no, un cliente podría falsear X-Forwarded-For y saltarse el rate limit.
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use(helmet());

  const frontendEstudiantesUrl =
    process.env.FRONTEND_ESTUDIANTES_URL ?? 'http://localhost:3002';
  const frontendLoginUrl = process.env.FRONTEND_LOGIN_URL ?? 'http://localhost:3000';

  app.enableCors({
    origin: [frontendEstudiantesUrl, frontendLoginUrl],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: true,
  });

  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true }),
  );

  const port = process.env.PORT ?? 3003;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`🚀 backend-estudiantes escuchando en el puerto ${port}`);
}
bootstrap();
