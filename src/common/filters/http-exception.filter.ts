import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { QueryFailedError } from 'typeorm';

/** Código de PostgreSQL para violación de restricción UNIQUE. */
const PG_UNIQUE_VIOLATION = '23505';

@Catch(HttpException, QueryFailedError)
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException | QueryFailedError, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof QueryFailedError) {
      // Dos registros simultáneos con la misma cédula/correo pasan la
      // validación previa pero los frena el índice único de la base.
      const duplicado =
        (exception.driverError as { code?: string } | undefined)?.code ===
        PG_UNIQUE_VIOLATION;
      const status = duplicado
        ? HttpStatus.CONFLICT
        : HttpStatus.INTERNAL_SERVER_ERROR;
      response.status(status).json({
        success: false,
        statusCode: status,
        message: duplicado
          ? 'Ya existe un usuario con esa cédula o correo'
          : 'Ocurrió un error en el servidor',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const status = exception.getStatus
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse = exception.getResponse();
    const message =
      typeof exceptionResponse === 'string'
        ? exceptionResponse
        : (exceptionResponse as { message?: string | string[] }).message ||
          exception.message;

    response.status(status).json({
      success: false,
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
    });
  }
}
