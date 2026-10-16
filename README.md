# backend-estudiantes

API de **administración del acceso** (usuarios, roles, carreras, catálogo de
permisos y delegación de permisos) y del módulo de **gestión agronómica**,
sobre la **misma base de datos `guanabana3`** que usa `backend-login`.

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

Para el módulo de gestión agronómica, ejecuta una vez en la base (después de
las migraciones del grupo) el script `sql/gestion_agronomica.sql`. Solo agrega
columnas, tablas, vistas y permisos; se puede ejecutar varias veces.

```bash
psql -U postgres -d guanabana3 -f sql/gestion_agronomica.sql
```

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

### Gestión agronómica (`/agronomia`, por permiso)

Los permisos se leen de `GET /auth/me` en cada petición (`PermisosGuard`).

| Método | Ruta | Permiso | Descripción |
|--------|------|---------|-------------|
| GET | `/agronomia/panel` | `AGRO_DASHBOARD` | Indicadores, alertas (`v_alertas_agro`), agenda, lotes y carga de la semana |
| GET | `/agronomia/catalogos` | cualquier `AGRO_*` | Tipos de actividad, lotes, insumos y cursos del usuario |
| GET | `/agronomia/estudiantes` | `AGRO_ACTIVIDADES` o `AGRO_CURSOS` | Estudiantes activos (`?busqueda=&carrera_id=&curso_id=`) |
| GET/POST/PUT | `/agronomia/lotes[/:id]` | `AGRO_LOTES` | Lotes con etapa, árboles y edad (fecha o edad estimada); `GET /:id` trae su resumen |
| GET | `/agronomia/planificaciones?desde=&hasta=` | `AGRO_ACTIVIDADES` | Actividades del calendario con insumos y asignados |
| POST | `/agronomia/planificaciones` | `AGRO_ACTIVIDADES` | Crea la actividad (o la serie si se repite) y una tarea por estudiante |
| PUT | `/agronomia/planificaciones/:id` | `AGRO_ACTIVIDADES` | Cambia fecha, horas, título, indicaciones o insumos (mueve las tareas pendientes) |
| PUT | `/agronomia/planificaciones/:id/asignaciones` | `AGRO_ACTIVIDADES` | Reemplaza los estudiantes (no quita a quien ya empezó) |
| PATCH | `/agronomia/planificaciones/:id/cancelar?serie=` | `AGRO_ACTIVIDADES` | Cancela la actividad (y las siguientes de la serie) |
| GET | `/agronomia/planificaciones/sugerencias?desde=&hasta=` | `AGRO_ACTIVIDADES` | Recomendaciones que aplican a cada lote por edad y mes |
| POST | `/agronomia/planificaciones/sugerencias/descartar` | `AGRO_ACTIVIDADES` | Descarta una sugerencia por ese mes |
| GET/POST/PUT | `/agronomia/insumos[/:id]` | `AGRO_INSUMOS` | Catálogo y stock |
| GET/POST | `/agronomia/insumos/:id/movimientos` | `AGRO_INSUMOS` | Historial; entrada o ajuste por conteo |
| GET/POST/PUT | `/agronomia/cursos[/:id]` | `AGRO_CURSOS` | Cursos del docente (el administrador ve todos) |
| GET/PUT | `/agronomia/cursos/:id/estudiantes` | `AGRO_CURSOS` | Inscritos (solo estudiantes activos de la carrera del curso) |
| GET/POST/PUT | `/agronomia/recomendaciones[/:id]` | `AGRO_RECOMENDACIONES` | Reglas de recomendación |
| GET | `/agronomia/mis-tareas` | sesión | Tareas del usuario (también para la app móvil) |
| PATCH | `/agronomia/tareas/:id/estado` | dueño de la tarea o `AGRO_ACTIVIDADES` | PENDIENTE → EN_PROCESO → FINALIZADA |
| POST | `/agronomia/tareas/:id/insumos` | dueño de la tarea o `AGRO_ACTIVIDADES` | Registra lo gastado y descuenta el stock |
