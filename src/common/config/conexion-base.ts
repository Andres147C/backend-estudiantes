import { readFileSync } from 'fs';
import { ConfigService } from '@nestjs/config';

/**
 * SSL y tamaño del pool de la base, leídos del .env (acuerdo del grupo para el hosting).
 *
 * - DB_SSL=true activa la conexión cifrada (la base en la nube la exige). En local: false.
 * - DB_SSL_CA (opcional; antes DB_CA_CERT): ruta al certificado CA que da el proveedor. Con él se comprueba
 *   el servidor; sin él la conexión va cifrada pero sin comprobar el certificado.
 * - DB_POOL_MAX: máximo de conexiones abiertas a la vez. En local 10; en el hosting el que
 *   le tocó a este backend (la base acepta pocas en total).
 * - DB_POOL_ESPERA_MS: cuánto espera una consulta por una conexión libre antes de fallar
 *   (sin esto, con el pool lleno la petición quedaría colgada).
 */
export function opcionesConexionBase(config: ConfigService) {
  const conSsl = config.get<string>('DB_SSL')?.trim().toLowerCase() === 'true';
  const ca = (config.get<string>('DB_SSL_CA') || config.get<string>('DB_CA_CERT'))?.trim();
  const max = Number(config.get<string>('DB_POOL_MAX') ?? 10);
  const espera = Number(config.get<string>('DB_POOL_ESPERA_MS') ?? 10000);

  return {
    ssl: conSsl ? (ca ? { ca: readFileSync(ca, 'utf8') } : { rejectUnauthorized: false }) : false,
    extra: {
      max: Number.isInteger(max) && max > 0 ? max : 10,
      connectionTimeoutMillis: Number.isFinite(espera) && espera > 0 ? espera : 10000,
    },
  };
}
