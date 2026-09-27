# backend-estudiantes

API para registrar y administrar estudiantes (usuarios) sobre la **misma
base de datos `guanabana3`** que usa `backend-login`. No tiene login propio:
valida los tokens que emite `backend-login`.

## Por qué comparte sesión con backend-login

- Usa la **misma tabla `usuarios`** — un estudiante registrado aquí puede
  iniciar sesión normalmente en `frontend-login`.
- Usa la **misma tabla `token_session`** — si el usuario cierra sesión (o
  su sesión expira) en `frontend-login`, este backend también deja de
  aceptar ese token, porque `JwtGuard` la consulta en cada petición.
- Usa el **mismo `JWT_SECRET`** — así puede verificar la firma de los
  tokens que emitió `backend-login`, sin tener que volver a autenticar
  al usuario.

## Instalación

```bash
yarn install   # o npm install
cp .env.example .env
```

En `.env`, completa los mismos datos de conexión a PostgreSQL que usa
`backend-login`, **y copia exactamente el mismo `JWT_SECRET`** que tiene
`backend-login/.env`.

```bash
yarn start:dev
```

Corre por defecto en `http://localhost:3003`.

## Endpoints

### Sesión compartida (solo requieren token válido, sin rol específico)

| Método | Ruta          | Descripción                                             |
|--------|---------------|-----------------------------------------------------------|
| GET    | `/auth/me`    | Perfil codificado en el token (usado por el sidebar anclado) |
| POST   | `/auth/logout`| Cierra la sesión (borra la fila en `token_session`, misma tabla que usa `backend-login`) |

### Estudiantes (requieren rol `ADMINISTRADOR`)

| Método | Ruta                     | Descripción                              |
|--------|--------------------------|-------------------------------------------|
| GET    | `/estudiantes/roles`     | Lista los roles disponibles (tabla `roles`) |
| GET    | `/estudiantes`           | Lista estudiantes (`?busqueda=` opcional) |
| GET    | `/estudiantes/:id`       | Obtiene un estudiante                     |
| POST   | `/estudiantes`           | Registra un estudiante nuevo              |
| PUT    | `/estudiantes/:id`       | Actualiza datos de un estudiante          |
| PATCH  | `/estudiantes/:id/estado`| Activa/desactiva (`{ "activo": true }`)   |

Todas las peticiones deben incluir `Authorization: Bearer <token>` con un
token válido emitido por `backend-login` (el mismo que usa
`frontend-login`).

### Registrar un estudiante

```json
POST /estudiantes
{
  "cedula": "1311111111",
  "nombres": "Ana",
  "apellidos": "Pérez",
  "correo": "ana.perez@ejemplo.com",
  "rol_id": 3
}
```

Si no se envía `"password"`, el sistema genera una contraseña temporal
(se devuelve una sola vez en la respuesta como `passwordTemporal`) y
marca al usuario con `debe_cambiar_clave = true`. La primera vez que ese
estudiante inicie sesión en `frontend-login`, el sistema lo redirige
automáticamente a `/primer-ingreso` para que la cambie (ese flujo ya
existe en `backend-login`/`frontend-login`, no hay que tocar nada ahí).
