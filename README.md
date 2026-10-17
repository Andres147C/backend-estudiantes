# backend-estudiantes

API de **administración del acceso**: usuarios, roles, carreras, catálogo de
permisos y delegación de permisos, sobre la **misma base de datos
`guanabana3`** que usa `backend-login`.

## Reparto con backend-login

- **backend-login** (servicio de autenticación compartido) se encarga de todo
  lo relacionado con la sesión: inicio de sesión, tokens JWT, sesiones web y
  móvil, recuperación y cambio de contraseña y cierre de sesión.
- **backend-estudiantes** (este proyecto) no verifica tokens por su cuenta:
  `SesionGuard` reenvía el token de cada petición a `GET /auth/me` de
  backend-login y usa el perfil que devuelve (rol, estado y si debe cambiar
  la contraseña, siempre leídos de la base). Por eso **no necesita el
  `JWT_SECRET`**, solo la URL de backend-login (`AUTH_URL`).
- Usa la **misma tabla `usuarios`**: un usuario registrado aquí puede iniciar
  sesión normalmente en `frontend-login`.
- Al desactivar a un usuario o cambiar su rol, cierra sus sesiones en
  `token_session` para que el cambio aplique de inmediato en todo el sistema.

## Instalación

```bash
yarn install   # o npm install
cp .env.example .env
```

En `.env`, completa los mismos datos de conexión a PostgreSQL que usa
`backend-login` y la URL de backend-login en `AUTH_URL`
(por defecto `http://localhost:3001`). backend-login debe estar corriendo.

```bash
yarn start:dev
```

Corre por defecto en `http://localhost:3003`.

## Endpoints

### Sesión (solo requiere token válido, sin rol específico)

| Método | Ruta          | Descripción                                             |
|--------|---------------|-----------------------------------------------------------|
| GET    | `/auth/me`    | Perfil del usuario de la sesión, validado con backend-login |

El cierre de sesión lo hace backend-login (`POST /auth/logout`).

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
