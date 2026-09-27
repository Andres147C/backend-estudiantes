import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.set('trust proxy', true);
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
