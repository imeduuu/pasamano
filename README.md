# Trato.

[![CI](https://github.com/imeduuu/pasamano/actions/workflows/ci.yml/badge.svg)](https://github.com/imeduuu/pasamano/actions/workflows/ci.yml)

Marketplace web de compra-venta entre personas: publicar productos con stock, buscarlos, comprar
a varios vendedores en una sola compra, pagar con **Webpay Plus** (ambiente de integración de
Transbank) y calificar al vendedor.

> **Proyecto de demostración y portafolio.** Los pagos usan exclusivamente el ambiente de pruebas
> de Transbank: no se mueve dinero real.

## Estado

| Sprint | Contenido | Estado |
| --- | --- | --- |
| 0 | Fundaciones: monorepo, CI, docker compose, ADR, layout | ✅ |
| 1 | Identidad: registro, verificación, login, refresh, recuperación, perfil (HU-01 a HU-06) | ✅ |
| 2 | Perfil vendedor, publicaciones, imágenes y administración de categorías (HU-07 a HU-10) | Implementado |
| 3 | Búsqueda, perfil público de vendedor y carrito (HU-12 a HU-15) | Implementado; RNF-REN-02 pendiente |
| 4+ | Checkout, Webpay y postventa | Pendiente |

### Entregado en Sprint 2

- **HU-07:** activar el perfil vendedor y aceptar los términos de venta.
- **HU-08:** crear publicaciones con categoría, precio, stock, condición y ubicación; guardar borradores y publicar.
- **HU-09:** cargar, procesar, ordenar y eliminar imágenes en MinIO; seleccionar imagen principal y generar miniaturas.
- **HU-10:** consultar, editar, pausar y eliminar publicaciones propias con control de concurrencia; exponer el detalle activo y el perfil del vendedor.
- Administración de categorías con auditoría y catálogo oficial de regiones y comunas de Chile.

### Entregado en Sprint 3

- **HU-12:** búsqueda de publicaciones con texto completo en PostgreSQL, coincidencias parciales,
  filtros, orden y paginación.
- **HU-13:** refinamiento de resultados desde la URL mediante filtros de categoría, precio,
  condición, región y reputación, más orden y paginación.
- **HU-14:** perfil público de vendedor con antigüedad y publicaciones activas.
- **HU-15:** carrito agrupado por vendedor, con validación de disponibilidad, precio y advertencias.
- **Calidad:** `.\mvnw.cmd verify` aprobó 267 pruebas unitarias, 86 de integración y ArchUnit;
  JaCoCo reportó 94,51 % global y todos los paquetes `domain`/`application` superaron 85 %.
  El frontend pasó formato, lint, 71 pruebas y build. Playwright terminó con 70 aprobadas y 14
  omitidas.
- **Rendimiento pendiente:** k6, con 10.000 publicaciones y 50 usuarios durante un minuto, obtuvo
  p95 **639,36 ms** y 0 % de errores HTTP; no cumple el umbral **< 500 ms** de RNF-REN-02. El
  cierre funcional no equivale a la aceptación de rendimiento; ver decisión abierta
  [#57](docs/decisiones-pendientes.md).

### Capturas de pantalla

Genera la galería de forma reproducible con el stack local levantado y una cuenta local verificada
con rol administrador. El seed no crea administradores: registra y verifica la cuenta en la
aplicación y, si aún no tiene el rol, asígnalo solo en la base local. Con la configuración
predeterminada de Docker Compose, desde `frontend/`:

```powershell
docker compose -f ..\docker-compose.yml exec -T postgres psql -U trato -d trato -c "INSERT INTO user_roles (user_id, role) SELECT id, 'ADMIN' FROM users WHERE email = lower('admin@ejemplo.cl') ON CONFLICT DO NOTHING;"
$env:SCREENSHOT_ADMIN_EMAIL = "admin@ejemplo.cl"
$env:SCREENSHOT_ADMIN_PASSWORD = "contraseña-local"
npx playwright install chromium
npm run screenshots
```

El escenario crea una cuenta de vendedor y otra de comprador, verifica sus correos en Mailpit y
prepara una publicación con imagen. La semilla local del backend aporta categorías y ubicaciones.
Las credenciales de administrador no se guardan en el repositorio. Playwright produce capturas
JPEG de página completa (calidad 82) en escritorio (1440 × 1000) y móvil (360 × 780), en
[`docs/screenshots`](docs/screenshots).

| Vista | Escritorio | Móvil |
| --- | --- | --- |
| Inicio | ![Inicio en escritorio](docs/screenshots/inicio-desktop.jpg) | ![Inicio en móvil](docs/screenshots/inicio-mobile.jpg) |
| Búsqueda con filtros | ![Búsqueda con filtros en escritorio](docs/screenshots/busqueda-filtros-desktop.jpg) | ![Búsqueda con filtros en móvil](docs/screenshots/busqueda-filtros-mobile.jpg) |
| Detalle | ![Detalle en escritorio](docs/screenshots/detalle-desktop.jpg) | ![Detalle en móvil](docs/screenshots/detalle-mobile.jpg) |
| Perfil del vendedor | ![Perfil del vendedor en escritorio](docs/screenshots/perfil-vendedor-desktop.jpg) | ![Perfil del vendedor en móvil](docs/screenshots/perfil-vendedor-mobile.jpg) |
| Carrito | ![Carrito en escritorio](docs/screenshots/carrito-desktop.jpg) | ![Carrito en móvil](docs/screenshots/carrito-mobile.jpg) |
| Publicar producto | ![Publicar producto en escritorio](docs/screenshots/publicar-producto-desktop.jpg) | ![Publicar producto en móvil](docs/screenshots/publicar-producto-mobile.jpg) |
| Mis publicaciones | ![Mis publicaciones en escritorio](docs/screenshots/mis-publicaciones-desktop.jpg) | ![Mis publicaciones en móvil](docs/screenshots/mis-publicaciones-mobile.jpg) |
| Administración de categorías | ![Administración de categorías en escritorio](docs/screenshots/administracion-categorias-desktop.jpg) | ![Administración de categorías en móvil](docs/screenshots/administracion-categorias-mobile.jpg) |

## Stack

| Capa | Tecnología |
| --- | --- |
| Backend | Java 21, Spring Boot 4.2 (Spring 7.1, Security 7.2), Spring Data JPA / Hibernate 7, Flyway |
| Base de datos | PostgreSQL 16 |
| Seguridad | JWT HS256 (Nimbus) de 15 min + token de refresco opaco rotativo en cookie HttpOnly, BCrypt(12), Bucket4j |
| API | REST `/api/v1`, OpenAPI 3 (springdoc), errores RFC 9457 (Problem Details) con `code` estable |
| Frontend | Angular 22, TypeScript 6, componentes standalone y signals |
| Pruebas | JUnit 6, AssertJ, Mockito, Testcontainers, ArchUnit, MockMvc, JaCoCo · Vitest · Playwright |
| Calidad | Spotless (google-java-format), Checkstyle, ESLint (angular-eslint), Prettier |
| Infra local | Docker Compose: PostgreSQL, MinIO, Mailpit, backend y frontend (nginx) |

## Arquitectura

Monolito modular con **arquitectura hexagonal** ([ADR-001](docs/adr/ADR-001-monolito-modular-hexagonal.md)).
Cada módulo (`identity`, `notifications`, `catalog`, …) bajo `cl.trato` tiene:

```text
<modulo>/
  domain/                 Java puro: entidades, value objects, reglas RN-xx, eventos
  application/            casos de uso y puertos (interfaces)
  infrastructure/in/      adaptadores de entrada (REST, eventos)
  infrastructure/out/     adaptadores de salida (JPA, SMTP, seguridad)
  infrastructure/config/  cableado de beans
```

Las reglas se verifican con ArchUnit en cada build: el dominio no depende de Spring, JPA ni
Jakarta; la aplicación no depende de la infraestructura; un módulo no usa la infraestructura de
otro. Los módulos se comunican por eventos de dominio después del commit
([ADR-008](docs/adr/ADR-008-eventos-de-dominio-after-commit.md)).

- Especificación: `SRS_Trato_Sprint0.pdf` (documento interno, fuera del control de versiones).
- Decisiones: [docs/adr](docs/adr) (ADR-001 a ADR-009), incluida
  [ADR-009: rate limiting en memoria](docs/adr/ADR-009-rate-limiting-en-memoria.md), y
  [docs/decisiones-pendientes.md](docs/decisiones-pendientes.md).

## Problemas resueltos

- **BCrypt y contraseñas largas:** BCrypt solo considera 72 bytes; aceptar más podía hacer que
  contraseñas con el mismo prefijo coincidieran. `PasswordPolicy` rechaza más de 72 bytes UTF-8 y
  `BCryptPasswordHasher.matches` no acepta contraseñas que exceden ese límite.
- **Suplantación de IP y rate limit:** el login calcula el límite con `getRemoteAddr()`, que recibe
  la IP reenviada por nginx. nginx ahora sobrescribe `X-Forwarded-For` con `$remote_addr`, así que
  un valor enviado por el cliente no permite cambiar la IP usada para el límite.
- **Spotless en Windows:** las diferencias CRLF/LF hacían fallar el formato; `.gitattributes`
  normaliza los archivos del repositorio a LF y Spotless está configurado con `lineEndings` UNIX.

```text
backend/    Spring Boot (Maven Wrapper)      frontend/   Angular + nginx
docs/adr/   decisiones de arquitectura       .github/    CI y plantillas
docker-compose.yml                           .env.example
```

## Levantar todo con Docker

Requisitos: Docker Desktop (o Docker Engine con Compose v2).

```bash
cp .env.example .env            # opcional: sin .env se usan valores de desarrollo
docker compose --profile app up --build
```

| Servicio | URL |
| --- | --- |
| Aplicación | http://localhost:4200 |
| API y salud | http://localhost:8080/actuator/health |
| Swagger UI | http://localhost:8080/swagger-ui |
| Mailpit (correos) | http://localhost:8025 |
| Consola MinIO | http://localhost:9001 |

Flujo para probar: crea una cuenta en `/registro`, abre el correo en Mailpit, sigue el enlace de
verificación e ingresa. Solo la infraestructura (para desarrollar con el IDE):
`docker compose up -d`.

## Desarrollo local

```bash
# Backend (JDK 21; el wrapper descarga Maven)
cd backend
./mvnw spring-boot:run          # perfil local: usa postgres y mailpit de docker compose

# Frontend (Node 24 LTS o superior)
cd frontend
npm ci
npm start                       # http://localhost:4200, con proxy /api -> localhost:8080
```

Perfiles del backend: `local` (desarrollo), `test` (pruebas, con Testcontainers) y `demo`
(logs JSON). Toda la configuración sensible llega por variables de entorno (ver `.env.example`).

En el perfil `demo` configura obligatoriamente estas variables antes de iniciar el backend:

| Variable | Requisito |
| --- | --- |
| `DB_URL` | URL JDBC de PostgreSQL |
| `DB_USERNAME`, `DB_PASSWORD` | Credenciales de PostgreSQL |
| `JWT_SECRET` | Clave aleatoria propia de al menos 32 bytes; no uses el valor de desarrollo de Docker Compose. |
| `REFRESH_COOKIE_SECURE` | `true`; el backend rechaza `false` fuera de `local` y `test`. |
| `S3_ENDPOINT` | Endpoint HTTPS del almacenamiento compatible con S3 |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Credenciales del almacenamiento S3 |
| `FRONTEND_BASE_URL`, `CORS_ALLOWED_ORIGINS` | URL pública del frontend; configura los orígenes reales del despliegue. |

Genera un secreto, por ejemplo, con `openssl rand -base64 48`. Las validaciones de inicio
protegen JWT y la cookie de refresco según las decisiones [#27](docs/decisiones-pendientes.md)
y [#51](docs/decisiones-pendientes.md).

### Datos semilla locales

Al iniciar con el perfil `local` se crean de forma idempotente categorías iniciales de dos niveles
(Tecnología, Hogar, Deportes y Moda, con sus subcategorías). No se generan publicaciones salvo que
se configure una cantidad. Para preparar 10.000 publicaciones falsas para las pruebas de búsqueda
del Sprint 3, levanta primero la infraestructura local y ejecuta desde `backend/`:

```powershell
docker compose -f ..\docker-compose.yml up -d
$env:SEED_LISTINGS = "10000"
.\mvnw.cmd spring-boot:run
Remove-Item Env:SEED_LISTINGS
```

También puedes pasar `--trato.seed.listings=10000` a la aplicación. Datafaker crea títulos,
descripciones, vendedores, precios y ubicaciones; cada publicación queda `ACTIVA` y se asocia a una
categoría hoja. Las imágenes son marcadores SVG generados en el backend y guardados en MinIO local;
no se descarga contenido externo. El valor predeterminado es `0`, y los datos semilla solo se
habilitan con el perfil `local`.

### Prueba de carga de búsqueda

Requiere Docker Compose, Docker y el backend local con las 10.000 publicaciones del seed de la
decisión [#43](docs/decisiones-pendientes.md). Con los servicios de infraestructura levantados,
inicia el backend desde `backend/`:

```powershell
docker compose up -d
$env:SEED_LISTINGS = "10000"
$env:API_RATE_LIMIT_PER_MINUTE = "100000"
.\mvnw.cmd spring-boot:run
```

En otra terminal PowerShell, desde la raíz del repositorio, ejecuta k6 en Docker (sin instalarlo):

```powershell
docker run --rm -i -e BASE_URL=http://host.docker.internal:8080 -v "${PWD}/perf:/scripts:ro" grafana/k6 run /scripts/search.js
```

El escenario simula 50 usuarios durante un minuto con consultas variadas por texto, precio,
condición, región, orden y página. El umbral de aceptación para `http_req_duration` es
**p95 < 500 ms** (RNF-REN-02); k6 devuelve un código distinto de cero si se incumple. La métrica
incluye el tiempo HTTP observado por el generador, incluido el transporte de red local.
El límite de peticiones local se eleva durante la prueba para que 50 usuarios desde una sola IP
no midan el limitador global en lugar de la búsqueda.

La corrida local realizada con 10.000 publicaciones y 50 usuarios obtuvo **p95 = 683 ms**;
no alcanzó el umbral. La re-medición tras optimizar la búsqueda obtuvo **p95 = 639,36 ms** con
10.659 solicitudes, 50 usuarios y 0 % de errores HTTP; sigue sin cumplir RNF-REN-02. El plan
`EXPLAIN ANALYZE` mostró que las imágenes se escaneaban antes de paginar; ahora la consulta limita
primero los resultados y carga las imágenes solo para la página solicitada. El pool de conexiones
es configurable con `DB_POOL_SIZE` (predeterminado: 10); aumentarlo a 20 o 40 no hizo que el p95
cumpliera el umbral. La optimización redujo la latencia, pero la aceptación queda abierta en
[#57](docs/decisiones-pendientes.md).

## Pruebas

```bash
# Backend: formato, Checkstyle, unitarias, integración (Testcontainers), ArchUnit y JaCoCo
cd backend && ./mvnw verify

# Frontend
cd frontend
npm run format:check && npm run lint && npm run test:ci && npm run build

# E2E (con el stack levantado: docker compose --profile app up)
npx playwright install chromium
npm run e2e
```

Umbrales de cobertura (RNF-MAN-02): **85 %** de líneas en `domain` y `application`, **70 %**
global. El build falla si bajan. Las pruebas de integración necesitan Docker en ejecución.

## Licencia

[MIT](LICENSE)
