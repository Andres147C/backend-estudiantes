-- =============================================================================
-- Gestión agronómica (García Palma Jandry Jenner): cambios a guanabana3, versión 2
-- Solo AGREGA columnas, tablas, vistas, restricciones y datos. No borra nada del grupo.
-- Todo va en una transacción: si algo falla, no se aplica nada.
-- Se puede ejecutar varias veces (es idempotente).
--
-- Modelo del calendario:
--   planificaciones = el "evento" del calendario (qué, dónde, cuándo, insumos totales).
--   tareas          = la asignación de ese evento a UN estudiante (lo que ve Jordan
--                     en "Mis tareas"). Una planificación sin tareas = "sin asignar".
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Tipos enumerados nuevos
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.lotes_etapa_enum AS ENUM ('PREPARACION_TERRENO', 'PLANTADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE public.planificaciones_estado_enum AS ENUM ('ACTIVA', 'CANCELADA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE public.prioridad_enum AS ENUM ('ALTA', 'MEDIA', 'BAJA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE public.insumos_categoria_enum AS ENUM
    ('FERTILIZANTE', 'ABONO', 'PLAGUICIDA', 'AGUA', 'SEMILLA', 'HERRAMIENTA', 'OTRO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE public.insumos_estado_enum AS ENUM ('ACTIVO', 'INACTIVO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE public.movimientos_insumo_tipo_enum AS ENUM ('ENTRADA', 'SALIDA', 'AJUSTE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 1. Lote / plantación: etapa, número de árboles y edad
--    Si el lote ya está plantado y no se conoce la fecha exacta, el docente
--    ingresa la edad (años y meses) y el sistema guarda la fecha estimada.
-- -----------------------------------------------------------------------------
ALTER TABLE public.lotes
  ADD COLUMN IF NOT EXISTS etapa                  public.lotes_etapa_enum NOT NULL DEFAULT 'PLANTADO',
  ADD COLUMN IF NOT EXISTS cantidad_arboles       integer CHECK (cantidad_arboles >= 0),
  ADD COLUMN IF NOT EXISTS fecha_siembra          date,
  ADD COLUMN IF NOT EXISTS fecha_siembra_estimada boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fecha_inicio_registro  date NOT NULL DEFAULT current_date,
  ADD COLUMN IF NOT EXISTS variedad               varchar(60);
COMMENT ON COLUMN public.lotes.fecha_siembra          IS 'Fecha de siembra o trasplante; de ella sale la edad de la plantación.';
COMMENT ON COLUMN public.lotes.fecha_siembra_estimada IS 'true si se calculó a partir de la edad que ingresó el docente.';
COMMENT ON COLUMN public.lotes.fecha_inicio_registro  IS 'Desde cuándo el sistema lleva el historial del lote.';

-- Datos actuales: se toman de las plantas ya registradas en cada lote
UPDATE public.lotes l SET fecha_siembra = p.minima
  FROM (SELECT lote_id, min(fecha_siembra) AS minima FROM public.plantas GROUP BY lote_id) p
 WHERE p.lote_id = l.id AND l.fecha_siembra IS NULL;
UPDATE public.lotes l SET cantidad_arboles = p.total
  FROM (SELECT lote_id, count(*) AS total FROM public.plantas GROUP BY lote_id) p
 WHERE p.lote_id = l.id AND l.cantidad_arboles IS NULL;

-- Un lote plantado debe tener fecha de siembra (NOT VALID: no bloquea los lotes viejos)
ALTER TABLE public.lotes DROP CONSTRAINT IF EXISTS chk_lotes_plantado_con_fecha;
ALTER TABLE public.lotes ADD CONSTRAINT chk_lotes_plantado_con_fecha
  CHECK (etapa <> 'PLANTADO' OR fecha_siembra IS NOT NULL) NOT VALID;
ALTER TABLE public.lotes DROP CONSTRAINT IF EXISTS chk_lotes_area;
ALTER TABLE public.lotes ADD CONSTRAINT chk_lotes_area
  CHECK (area_hectareas IS NULL OR area_hectareas > 0);

-- Edad de cada lote en meses (la usan el calendario y las recomendaciones)
CREATE OR REPLACE VIEW public.v_lotes_edad AS
SELECT l.id AS lote_id, l.codigo_lote, l.nombre_lote, l.etapa, l.cantidad_arboles,
       l.fecha_siembra, l.fecha_siembra_estimada,
       CASE WHEN l.etapa = 'PLANTADO' AND l.fecha_siembra IS NOT NULL THEN
         (extract(year FROM age(current_date, l.fecha_siembra)) * 12
        + extract(month FROM age(current_date, l.fecha_siembra)))::int
       END AS edad_meses
  FROM public.lotes l
 WHERE l.estado = 'ACTIVO';

-- -----------------------------------------------------------------------------
-- 2. Cursos: grupo de clase de un docente (carrera + periodo + semestre + paralelo)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cursos (
  id         serial PRIMARY KEY,
  nombre     varchar(100) NOT NULL,                       -- p. ej. «Fruticultura 5.º A»
  carrera_id integer NOT NULL REFERENCES public.carreras(id),
  periodo    varchar(20)  NOT NULL,                       -- p. ej. «2026-2»
  semestre   smallint CHECK (semestre BETWEEN 1 AND 12),
  paralelo   varchar(5),
  docente_id integer NOT NULL REFERENCES public.usuarios(id),
  activo     boolean NOT NULL DEFAULT true,
  creado_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cursos UNIQUE (carrera_id, periodo, semestre, paralelo, nombre)
);
CREATE TABLE IF NOT EXISTS public.curso_estudiantes (
  curso_id      integer NOT NULL REFERENCES public.cursos(id) ON DELETE CASCADE,
  estudiante_id integer NOT NULL REFERENCES public.usuarios(id) ON DELETE CASCADE,
  PRIMARY KEY (curso_id, estudiante_id)
);
CREATE INDEX IF NOT EXISTS idx_curso_estudiantes_est ON public.curso_estudiantes (estudiante_id);

-- -----------------------------------------------------------------------------
-- 3. Tipos de actividad que faltan y cuáles consumen insumos
-- -----------------------------------------------------------------------------
ALTER TABLE public.tipos_tarea
  ADD COLUMN IF NOT EXISTS consume_insumos boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS color varchar(7);              -- color del evento en el calendario
INSERT INTO public.tipos_tarea (nombre_tarea, descripcion, estado) VALUES
  ('Poda',                  'Corte de ramas para formacion y sanidad de la planta', 'ACTIVO'),
  ('Control Fitosanitario', 'Prevencion y control de plagas y enfermedades',        'ACTIVO'),
  ('Control de Malezas',    'Limpieza de malezas alrededor de la planta',           'ACTIVO'),
  ('Polinizacion',          'Polinizacion manual de flores',                        'ACTIVO'),
  ('Embolsado de Frutos',   'Proteccion del fruto en desarrollo',                   'ACTIVO'),
  ('Floracion',             'Seguimiento de la etapa de floracion',                 'ACTIVO'),
  ('Fructificacion',        'Seguimiento de la formacion y desarrollo del fruto',   'ACTIVO')
ON CONFLICT (nombre_tarea) DO NOTHING;
UPDATE public.tipos_tarea SET consume_insumos = true
 WHERE nombre_tarea IN ('Siembra', 'Riego', 'Fertilizacion', 'Control Fitosanitario', 'Embolsado de Frutos');
UPDATE public.tipos_tarea t SET color = c.color
  FROM (VALUES ('Preparacion del Suelo', '#8D6E63'), ('Siembra', '#43A047'), ('Riego', '#1E88E5'),
               ('Fertilizacion', '#FB8C00'), ('Cosecha', '#FDD835'), ('Poda', '#6D4C41'),
               ('Control Fitosanitario', '#E53935'), ('Control de Malezas', '#7CB342'),
               ('Polinizacion', '#EC407A'), ('Embolsado de Frutos', '#8E24AA'),
               ('Floracion', '#F06292'), ('Fructificacion', '#26A69A')) AS c(nombre, color)
 WHERE t.nombre_tarea = c.nombre AND t.color IS NULL;

-- -----------------------------------------------------------------------------
-- 4. Recomendaciones del calendario (reglas por edad de la plantación y por mes)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recomendaciones (
  id              serial PRIMARY KEY,
  titulo          varchar(150) NOT NULL UNIQUE,
  descripcion     text NOT NULL,
  tipo_tarea_id   integer NOT NULL REFERENCES public.tipos_tarea(id),
  etapa_lote      public.lotes_etapa_enum NOT NULL DEFAULT 'PLANTADO',
  edad_min_meses  integer NOT NULL DEFAULT 0 CHECK (edad_min_meses >= 0),
  edad_max_meses  integer CHECK (edad_max_meses IS NULL OR edad_max_meses >= edad_min_meses), -- NULL = sin tope
  mes_inicio      smallint NOT NULL DEFAULT 1  CHECK (mes_inicio BETWEEN 1 AND 12),
  mes_fin         smallint NOT NULL DEFAULT 12 CHECK (mes_fin BETWEEN 1 AND 12),          -- puede cruzar el año (11 → 2)
  frecuencia_dias integer CHECK (frecuencia_dias IS NULL OR frecuencia_dias > 0),          -- NULL = una vez por ventana
  prioridad       public.prioridad_enum NOT NULL DEFAULT 'MEDIA',
  fuente          varchar(200),
  activo          boolean NOT NULL DEFAULT true
);
COMMENT ON TABLE public.recomendaciones IS
  'Reglas: si el lote está en la etapa y la edad indicadas y el mes cae en [mes_inicio, mes_fin], se sugiere la actividad.';

-- Sugerencias que el docente descartó (para no volver a mostrarlas en ese mes)
CREATE TABLE IF NOT EXISTS public.recomendaciones_descartadas (
  lote_id          integer NOT NULL REFERENCES public.lotes(id) ON DELETE CASCADE,
  recomendacion_id integer NOT NULL REFERENCES public.recomendaciones(id) ON DELETE CASCADE,
  mes              date    NOT NULL CHECK (extract(day FROM mes) = 1),   -- primer día del mes
  descartado_por   integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  motivo           text,
  fecha            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lote_id, recomendacion_id, mes)
);

-- Reglas iniciales de EJEMPLO (El Carmen, Manabí: lluvias ≈ diciembre–mayo, seca ≈ junio–noviembre).
-- IMPORTANTE: validar edades, meses y frecuencias con el tutor o un ingeniero agrónomo antes de la defensa.
INSERT INTO public.recomendaciones
  (titulo, descripcion, tipo_tarea_id, etapa_lote, edad_min_meses, edad_max_meses, mes_inicio, mes_fin, frecuencia_dias, prioridad, fuente)
SELECT r.titulo, r.descripcion, t.id, r.etapa::public.lotes_etapa_enum, r.emin, r.emax, r.mi, r.mf, r.frec, r.prio::public.prioridad_enum,
       'Ejemplo inicial: pendiente de validación técnica'
  FROM (VALUES
    ('Preparar el terreno antes de las lluvias', 'Limpieza, hoyado y enmienda del suelo antes del inicio de la época lluviosa.',
       'Preparacion del Suelo', 'PREPARACION_TERRENO', 0, NULL, 9, 11, NULL, 'ALTA'),
    ('Trasplante al inicio de las lluvias', 'Sembrar al inicio de la época lluviosa para aprovechar la humedad del suelo.',
       'Siembra', 'PREPARACION_TERRENO', 0, NULL, 12, 2, NULL, 'ALTA'),
    ('Riego de plantas jóvenes en época seca', 'Las plantas menores de 3 años necesitan riego frecuente en la época seca.',
       'Riego', 'PLANTADO', 0, 36, 6, 11, 7, 'ALTA'),
    ('Riego de plantas en producción en época seca', 'Mantener la humedad del suelo durante floración y llenado del fruto.',
       'Riego', 'PLANTADO', 37, NULL, 6, 11, 10, 'MEDIA'),
    ('Fertilización de crecimiento', 'Fertilización fraccionada durante las lluvias en plantas en crecimiento.',
       'Fertilizacion', 'PLANTADO', 0, 36, 1, 5, 60, 'MEDIA'),
    ('Fertilización de producción', 'Fertilización fraccionada en plantas en producción.',
       'Fertilizacion', 'PLANTADO', 37, NULL, 1, 5, 60, 'MEDIA'),
    ('Control de malezas', 'Mantener limpia la zona de goteo de la planta.',
       'Control de Malezas', 'PLANTADO', 0, NULL, 1, 12, 30, 'BAJA'),
    ('Poda de formación', 'Formar la copa de la planta joven eliminando chupones y ramas mal ubicadas.',
       'Poda', 'PLANTADO', 6, 30, 6, 8, NULL, 'MEDIA'),
    ('Poda sanitaria y de mantenimiento', 'Eliminar ramas secas, enfermas o improductivas.',
       'Poda', 'PLANTADO', 31, NULL, 6, 8, NULL, 'MEDIA'),
    ('Prevención de antracnosis en lluvias', 'La humedad favorece la antracnosis: inspeccionar y aplicar control preventivo.',
       'Control Fitosanitario', 'PLANTADO', 0, NULL, 1, 5, 30, 'ALTA'),
    ('Monitoreo del perforador del fruto', 'Revisar frutos en desarrollo para detectar perforadores.',
       'Control Fitosanitario', 'PLANTADO', 31, NULL, 1, 12, 15, 'ALTA'),
    ('Registro de floración', 'Registrar el porcentaje de floración del lote.',
       'Floracion', 'PLANTADO', 31, NULL, 1, 12, 30, 'BAJA'),
    ('Polinización manual', 'Polinizar manualmente las flores para mejorar el cuajado del fruto.',
       'Polinizacion', 'PLANTADO', 31, NULL, 1, 12, 7, 'MEDIA'),
    ('Embolsado de frutos', 'Embolsar los frutos pequeños para protegerlos de plagas.',
       'Embolsado de Frutos', 'PLANTADO', 31, NULL, 1, 12, 15, 'MEDIA')
  ) AS r(titulo, descripcion, tipo, etapa, emin, emax, mi, mf, frec, prio)
  JOIN public.tipos_tarea t ON t.nombre_tarea = r.tipo
ON CONFLICT (titulo) DO NOTHING;

-- Recomendaciones que aplican HOY a cada lote (el backend las expande a fechas en el calendario)
CREATE OR REPLACE VIEW public.v_recomendaciones_lote AS
SELECT e.lote_id, e.nombre_lote, e.etapa, e.edad_meses, r.id AS recomendacion_id, r.titulo,
       r.descripcion, r.tipo_tarea_id, r.frecuencia_dias, r.prioridad, r.mes_inicio, r.mes_fin
  FROM public.v_lotes_edad e
  JOIN public.recomendaciones r
    ON r.activo AND r.etapa_lote = e.etapa
   AND (e.etapa = 'PREPARACION_TERRENO'
        OR (e.edad_meses >= r.edad_min_meses AND (r.edad_max_meses IS NULL OR e.edad_meses <= r.edad_max_meses)))
   AND CASE WHEN r.mes_inicio <= r.mes_fin
            THEN extract(month FROM current_date) BETWEEN r.mes_inicio AND r.mes_fin
            ELSE extract(month FROM current_date) >= r.mes_inicio OR extract(month FROM current_date) <= r.mes_fin
       END
 WHERE NOT EXISTS (SELECT 1 FROM public.recomendaciones_descartadas d
                    WHERE d.lote_id = e.lote_id AND d.recomendacion_id = r.id
                      AND d.mes = date_trunc('month', current_date)::date);

-- -----------------------------------------------------------------------------
-- 5. Planificaciones (eventos del calendario)
-- -----------------------------------------------------------------------------
-- Permite exigir que la planta elegida pertenezca al lote elegido
DO $$ BEGIN
  ALTER TABLE public.plantas ADD CONSTRAINT uq_plantas_id_lote UNIQUE (id, lote_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.planificaciones (
  id               serial PRIMARY KEY,
  titulo           varchar(150) NOT NULL,
  tipo_tarea_id    integer NOT NULL REFERENCES public.tipos_tarea(id),
  lote_id          integer NOT NULL REFERENCES public.lotes(id),
  planta_id        integer,
  curso_id         integer REFERENCES public.cursos(id) ON DELETE SET NULL,
  fecha            date NOT NULL,
  fecha_fin        date,                                  -- si dura varios días
  hora_inicio      time,                                  -- NULL = todo el día
  hora_fin         time,
  serie_id         uuid,                                  -- eventos repetidos comparten serie
  recomendacion_id integer REFERENCES public.recomendaciones(id) ON DELETE SET NULL,
  estado           public.planificaciones_estado_enum NOT NULL DEFAULT 'ACTIVA',
  observacion      text,
  creado_por       integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  creado_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_planif_fechas CHECK (fecha_fin IS NULL OR fecha_fin >= fecha),
  CONSTRAINT chk_planif_horas  CHECK (hora_fin IS NULL OR hora_inicio IS NULL OR hora_fin > hora_inicio),
  CONSTRAINT fk_planif_planta_del_lote FOREIGN KEY (planta_id, lote_id) REFERENCES public.plantas (id, lote_id)
);
CREATE INDEX IF NOT EXISTS idx_planif_fecha ON public.planificaciones (fecha);
CREATE INDEX IF NOT EXISTS idx_planif_lote  ON public.planificaciones (lote_id);
CREATE INDEX IF NOT EXISTS idx_planif_serie ON public.planificaciones (serie_id);

-- -----------------------------------------------------------------------------
-- 6. tareas = asignación de una planificación a un estudiante
-- -----------------------------------------------------------------------------
ALTER TABLE public.tareas
  ADD COLUMN IF NOT EXISTS planificacion_id integer REFERENCES public.planificaciones(id),
  ADD COLUMN IF NOT EXISTS asignado_por integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS creado_at timestamptz NOT NULL DEFAULT now();
COMMENT ON COLUMN public.tareas.usuario_id       IS 'Estudiante responsable de ejecutar la actividad.';
COMMENT ON COLUMN public.tareas.asignado_por     IS 'Docente o administrador que asignó la actividad.';
COMMENT ON COLUMN public.tareas.planificacion_id IS 'Evento del calendario del que sale esta asignación (NULL en tareas antiguas).';
CREATE UNIQUE INDEX IF NOT EXISTS uq_tareas_planif_usuario
  ON public.tareas (planificacion_id, usuario_id) WHERE planificacion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tareas_fecha_inicio ON public.tareas (fecha_inicio);
CREATE INDEX IF NOT EXISTS idx_tareas_estado       ON public.tareas (estado);
CREATE INDEX IF NOT EXISTS idx_tareas_usuario      ON public.tareas (usuario_id);

ALTER TABLE public.tareas DROP CONSTRAINT IF EXISTS chk_tareas_fechas;
ALTER TABLE public.tareas ADD CONSTRAINT chk_tareas_fechas
  CHECK (fecha_fin IS NULL OR fecha_inicio IS NULL OR fecha_fin >= fecha_inicio);
ALTER TABLE public.tareas DROP CONSTRAINT IF EXISTS fk_tareas_planta_del_lote;
ALTER TABLE public.tareas ADD CONSTRAINT fk_tareas_planta_del_lote
  FOREIGN KEY (planta_id, lote_id) REFERENCES public.plantas (id, lote_id);

-- registros: quién registró la ejecución y cuándo (las columnas genéricas no se tocan)
ALTER TABLE public.registros
  ADD COLUMN IF NOT EXISTS registrado_por integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fecha_registro timestamptz NOT NULL DEFAULT now();

-- Qué significa entero_1, decimal_1, texto_1… para cada tipo de actividad
CREATE TABLE IF NOT EXISTS public.etiquetas_registro (
  tipo_tarea_id integer     NOT NULL REFERENCES public.tipos_tarea(id) ON DELETE CASCADE,
  columna       varchar(20) NOT NULL CHECK (columna IN
    ('entero_1','entero_2','entero_3','decimal_1','decimal_2','texto_1','texto_2','fecha_1','fecha_2')),
  etiqueta      varchar(100) NOT NULL,
  unidad        varchar(20),
  PRIMARY KEY (tipo_tarea_id, columna)
);

-- -----------------------------------------------------------------------------
-- 7. Insumos: lo planificado va en la planificación y lo gastado, en cada tarea
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.insumos (
  id           serial PRIMARY KEY,
  nombre       varchar(100) NOT NULL UNIQUE,
  categoria    public.insumos_categoria_enum NOT NULL,
  unidad       varchar(20)  NOT NULL,                     -- kg, L, unidad, saco…
  stock_actual numeric(12,2) NOT NULL DEFAULT 0 CHECK (stock_actual >= 0),
  stock_minimo numeric(12,2) NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  estado       public.insumos_estado_enum NOT NULL DEFAULT 'ACTIVO',
  creado_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.planificacion_insumos (
  planificacion_id     integer NOT NULL REFERENCES public.planificaciones(id) ON DELETE CASCADE,
  insumo_id            integer NOT NULL REFERENCES public.insumos(id),
  cantidad_planificada numeric(12,2) NOT NULL CHECK (cantidad_planificada > 0),
  PRIMARY KEY (planificacion_id, insumo_id)
);

CREATE TABLE IF NOT EXISTS public.tarea_insumos (
  id             serial PRIMARY KEY,
  tarea_id       integer NOT NULL REFERENCES public.tareas(id) ON DELETE CASCADE,
  insumo_id      integer NOT NULL REFERENCES public.insumos(id),
  cantidad_usada numeric(12,2) CHECK (cantidad_usada >= 0),
  registrado_por integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  fecha_uso      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tarea_insumo UNIQUE (tarea_id, insumo_id)
);
-- Compatibilidad con la versión 1 de este script (lo planificado pasó a planificacion_insumos)
ALTER TABLE public.tarea_insumos DROP COLUMN IF EXISTS cantidad_planificada;

CREATE TABLE IF NOT EXISTS public.movimientos_insumo (
  id              serial PRIMARY KEY,
  insumo_id       integer NOT NULL REFERENCES public.insumos(id),
  tipo            public.movimientos_insumo_tipo_enum NOT NULL,
  cantidad        numeric(12,2) NOT NULL CHECK (cantidad > 0),
  tarea_insumo_id integer REFERENCES public.tarea_insumos(id) ON DELETE SET NULL,
  usuario_id      integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  observacion     text,
  fecha           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tarea_insumos_insumo      ON public.tarea_insumos (insumo_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_insumo_insumo ON public.movimientos_insumo (insumo_id);

-- -----------------------------------------------------------------------------
-- 8. Alertas del panel de decisiones rápidas (se calculan al momento, no se guardan)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_alertas_agro AS
-- Actividades vencidas sin terminar (una alerta por actividad, no por estudiante)
SELECT 'TAREA_VENCIDA'::text AS tipo, 'ALTA'::text AS nivel,
       tt.nombre_tarea || ' vencida en ' || l.nombre_lote AS titulo,
       CASE WHEN count(*) = 1 THEN min(u.nombres || ' ' || u.apellidos)
            ELSE count(*) || ' estudiantes' END
         || ' sin terminar · venció el ' || to_char(max(t.fecha_fin), 'DD/MM/YYYY') AS detalle,
       min(t.id) AS referencia_id, t.lote_id, max(t.fecha_fin) AS fecha
  FROM public.tareas t
  JOIN public.tipos_tarea tt ON tt.id = t.tipo_tarea_id
  JOIN public.lotes l ON l.id = t.lote_id
  JOIN public.usuarios u ON u.id = t.usuario_id
 WHERE t.fecha_fin < current_date AND t.estado::text NOT IN ('FINALIZADA', 'CANCELADA')
 GROUP BY coalesce(t.planificacion_id, -t.id), t.lote_id, l.nombre_lote, tt.nombre_tarea
UNION ALL
-- Insumos por debajo del stock mínimo
SELECT 'STOCK_BAJO', 'ALTA', i.nombre || ' bajo el mínimo',
       'Quedan ' || i.stock_actual || ' ' || i.unidad || ' (mínimo ' || i.stock_minimo || ')',
       i.id, NULL, current_date
  FROM public.insumos i
 WHERE i.estado = 'ACTIVO' AND i.stock_actual <= i.stock_minimo AND i.stock_minimo > 0
UNION ALL
-- Lo planificado para los próximos 7 días no alcanza con el stock actual
SELECT 'STOCK_INSUFICIENTE', 'ALTA', i.nombre || ' no alcanza para esta semana',
       'Se necesitan ' || sum(pi.cantidad_planificada) || ' ' || i.unidad || ' y hay ' || i.stock_actual,
       i.id, NULL, min(p.fecha)
  FROM public.planificacion_insumos pi
  JOIN public.planificaciones p ON p.id = pi.planificacion_id
  JOIN public.insumos i ON i.id = pi.insumo_id
 WHERE p.estado = 'ACTIVA' AND p.fecha BETWEEN current_date AND current_date + 7
 GROUP BY i.id, i.nombre, i.unidad, i.stock_actual
HAVING sum(pi.cantidad_planificada) > i.stock_actual
UNION ALL
-- Actividades de los próximos 7 días que aún no tienen estudiantes
SELECT 'SIN_ASIGNAR', 'MEDIA', p.titulo || ' sin estudiantes asignados',
       l.nombre_lote || ' · ' || to_char(p.fecha, 'DD/MM/YYYY'), p.id, p.lote_id, p.fecha
  FROM public.planificaciones p
  JOIN public.lotes l ON l.id = p.lote_id
 WHERE p.estado = 'ACTIVA' AND p.fecha BETWEEN current_date AND current_date + 7
   AND NOT EXISTS (SELECT 1 FROM public.tareas t WHERE t.planificacion_id = p.id)
UNION ALL
-- Lotes activos sin ninguna actividad terminada en los últimos 15 días
-- (los registrados hace menos de 15 días todavía no cuentan)
SELECT 'LOTE_SIN_ACTIVIDAD', 'MEDIA', l.nombre_lote || ' sin actividad reciente',
       coalesce('Última actividad: ' || to_char(max(t.fecha_fin), 'DD/MM/YYYY'), 'Sin actividades registradas'),
       l.id, l.id, max(t.fecha_fin)
  FROM public.lotes l
  LEFT JOIN public.tareas t ON t.lote_id = l.id AND t.estado::text = 'FINALIZADA'
 WHERE l.estado = 'ACTIVO' AND l.fecha_inicio_registro < current_date - 15
 GROUP BY l.id, l.nombre_lote
HAVING max(t.fecha_fin) IS NULL OR max(t.fecha_fin) < current_date - 15
UNION ALL
-- Recomendaciones de prioridad alta de este mes que aún no se han planificado
-- (una alerta por recomendación, con los lotes a los que aplica)
SELECT 'RECOMENDACION', 'MEDIA',
       r.titulo || CASE WHEN count(*) = 1 THEN ' en ' || min(r.nombre_lote) ELSE ' en ' || count(*) || ' lotes' END,
       CASE WHEN count(*) = 1 THEN min(r.descripcion)
            ELSE string_agg(r.nombre_lote, ', ' ORDER BY r.nombre_lote) END,
       r.recomendacion_id, CASE WHEN count(*) = 1 THEN min(r.lote_id) END, current_date
  FROM public.v_recomendaciones_lote r
 WHERE r.prioridad = 'ALTA'
   AND NOT EXISTS (SELECT 1 FROM public.planificaciones p
                    WHERE p.lote_id = r.lote_id AND p.recomendacion_id = r.recomendacion_id
                      AND p.estado = 'ACTIVA'
                      AND p.fecha >= date_trunc('month', current_date))
 GROUP BY r.recomendacion_id, r.titulo;

-- -----------------------------------------------------------------------------
-- 9. Permisos nuevos del módulo (rol DOCENTE; ADMINISTRADOR ya tiene todos)
-- -----------------------------------------------------------------------------
INSERT INTO public.permisos (codigo, modulo, nombre, descripcion) VALUES
  ('AGRO_INSUMOS', 'Gestión agronómica', 'Gestionar insumos',
   'Registrar insumos agrícolas, sus entradas de stock y consultar su consumo por actividad.'),
  ('AGRO_CURSOS', 'Gestión agronómica', 'Gestionar cursos',
   'Crear cursos e inscribir estudiantes para asignarles actividades en grupo.'),
  ('AGRO_RECOMENDACIONES', 'Gestión agronómica', 'Gestionar recomendaciones',
   'Configurar las reglas de recomendaciones del calendario según la edad del cultivo y el mes.'),
  ('AGRO_DASHBOARD', 'Gestión agronómica', 'Panel de decisiones',
   'Ver el panel de inicio con alertas e indicadores del cultivo.')
ON CONFLICT (codigo) DO NOTHING;
INSERT INTO public.rol_permisos (rol_id, permiso_id)
SELECT r.id, p.id FROM public.roles r, public.permisos p
 WHERE r.nombre_rol = 'DOCENTE'
   AND p.codigo IN ('AGRO_INSUMOS', 'AGRO_CURSOS', 'AGRO_RECOMENDACIONES', 'AGRO_DASHBOARD')
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- 10. Sesiones: el token puede superar 512 caracteres con correos o nombres largos
-- -----------------------------------------------------------------------------
ALTER TABLE public.token_session ALTER COLUMN token_string TYPE text;

COMMIT;
