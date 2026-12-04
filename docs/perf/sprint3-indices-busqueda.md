# Índices de búsqueda — Sprint 3

Continúa [sprint3-planes-busqueda.md](sprint3-planes-busqueda.md): revisa qué índices de `listings` usa realmente la aplicación, elimina los que no se usan (migración `V18__drop_unused_listing_indexes.sql`) y mide el efecto con k6. Decisión registrada en [#59](../decisiones-pendientes.md).

## Resumen

- **No falta ningún índice.** Los propuestos como candidatos ya existían: GIN sobre `search_vector` e índice GIN trigram sobre `immutable_unaccent(title)` desde V14, y los compuestos parciales `WHERE status = 'ACTIVA'` desde V16. Cubren todos los accesos de las 8 variantes de `perf/search.js`.
- **V18 elimina 3 índices sin uso:** `ix_listings_status`, `ix_listings_published_at` e `ix_listings_active_recent_id` (864 kB con 10.000 publicaciones).
- **Se mantienen 2 índices que parecían prescindibles**, porque el planificador los usa: `ix_listings_price` y `ix_listings_active_region_condition_recent`.
- **Planes:** con V18 son idénticos a los de V17 en las 8 variantes y en sus conteos de respaldo, tanto con plan personalizado y genérico como con hash join.
- **k6:** sin cambio medible en lectura (mediana de p95: 613,5 ms → 650,7 ms, dentro del ruido entre corridas). El p95 sigue por sobre 500 ms: el cuello dominante es el nested loop por falta de estadísticas en `users` ([planes, punto 1](sprint3-planes-busqueda.md#1-nested-loop-por-estadísticas-ausentes-en-users-todas-las-variantes-dominante-en-texto)), que ningún índice corrige.

## Contexto y método

- **Fecha:** 2026-12-04. Código de `4956108` más la migración V18 (sin commit al medir).
- **Base:** `trato_perf`, PostgreSQL 16.16, con el mismo dataset de la línea base: 10.000 publicaciones `ACTIVA` y 20 vendedores. `users` y `seller_profiles` siguen sin analizar (no se ejecutó `ANALYZE`).
- **EXPLAIN:** el SQL de `PostgresListingSearchAdapter` para las 8 variantes y sus conteos de respaldo, dentro de `BEGIN … ROLLBACK`, con una pasada de calentamiento y otra medida con `EXPLAIN (ANALYZE, BUFFERS)`. Se ejecutó en tres modos:
  - **personalizado:** literales;
  - **genérico:** `PREPARE` con los tipos que envía pgjdbc (`varchar`, `int8`, `int4`) y `plan_cache_mode = force_generic_plan`;
  - **hash join:** `SET LOCAL enable_nestloop = off`, contrafactual del plan con estadísticas correctas.

  Los candidatos se probaron creando y eliminando índices dentro de la misma transacción revertida.
- **Uso real:** delta de `pg_stat_user_indexes.idx_scan` en tres fuentes:
  - las 3 corridas k6 en `trato_perf`;
  - la suite de integración completa (86 IT), con el contenedor de Testcontainers conservado temporalmente para leer los contadores ya publicados;
  - la matriz E2E con `docker compose --profile app` sobre la base `trato` (solo contadores; en `trato` no se midió rendimiento).
- **k6:** `grafana/k6:latest` (`3d8e5c7f1d53`, la misma imagen de la línea base). Backend con `.\mvnw.cmd spring-boot:run`, `API_RATE_LIMIT_PER_MINUTE=100000` y `SEED_LISTINGS=0`. Se hizo un calentamiento de 20 s y luego tres corridas consecutivas de 50 VU durante 1 minuto, antes y después de aplicar V18.

## Uso de cada índice de `listings` (V17)

| Índice | k6 (3 corridas) | IT | E2E | Quién lo usa | Decisión |
| --- | ---: | ---: | ---: | --- | --- |
| `listings_pkey` | 298.622 | 146 | 772 | Detalle, carrito, fase final de la búsqueda | Mantener |
| `ix_listings_seller` | 645.580 | 13 | 212 | Nested loop de la búsqueda, `GET /me/listings`, FK hacia `users` | Mantener |
| `ix_listings_search_vector` | 233.440 | 0 | 34 | Texto completo (Q1, Q2, Q5, Q7; Q3 con hash join) | Mantener |
| `ix_listings_title_trgm` | 233.440 | 0 | 34 | Coincidencia parcial `ILIKE '%…%'` (mismas variantes) | Mantener |
| `ix_listings_active_price_id` | 352.920 | 0 | 0 | Rangos de precio (Q3, Q6 y Q8) | Mantener |
| `ix_listings_region` | 59.220 | 0 | 0 | Región (Q4; Q8 con plan genérico o hash join) | Mantener |
| `ix_listings_category` | 0 | 15 | 0 | FK `ON DELETE RESTRICT` desde `categories` y filtro por categoría | Mantener |
| `ix_listings_price` | 5.965 | 0 | 18 | Sonda del planificador para estimar rangos de `price` (ver abajo) | Mantener |
| `ix_listings_active_region_condition_recent` | 0 | 6 | 0 | El planificador lo elige en tablas pequeñas sin estadísticas (ver abajo) | Mantener |
| `ix_listings_status` | 0 | 0 | 0 | — | **Eliminar** |
| `ix_listings_published_at` | 0 | 0 | 0 | — | **Eliminar** |
| `ix_listings_active_recent_id` | 0 | 0 | 0 | — | **Eliminar** |

Revisión del código: todas las consultas sobre `listings` pasan por `ListingJpaRepository` o por `PostgresListingSearchAdapter`.

- `findById` y `findLockedById` usan la clave primaria.
- `GET /me/listings` y sus conteos filtran por `seller_id` más `status` y ordenan por `id`.
- El seed solo inserta.
- `CategoryListingCount` todavía devuelve 0 sin consultar.

Ninguna consulta filtra solo por `status` ni por rango de `published_at`. El orden por recientes se calcula sobre el CTE materializado, porque `count(*) OVER()` obliga a recorrer el conjunto completo.

En la base `trato`, los contadores acumulados muestran usos de `ix_listings_active_recent_id` hasta el 2026-11-28 a las 20:48 UTC. Esos usos son anteriores al commit `be05a72` (21:35 UTC), que introdujo la forma actual de la consulta, y desde entonces no volvieron a registrarse.

### `ix_listings_price`: sonda del planificador

`ix_listings_price` no aparece como nodo en ningún plan. Aun así, suma `idx_scan` cada vez que se **planifica** una búsqueda con un límite de precio cercano a los extremos del histograma. En ese caso PostgreSQL lee el mínimo o el máximo real de la columna desde un btree no parcial cuya primera columna es `price`, y `ix_listings_active_price_id` no sirve porque es parcial. Reproducción con la búsqueda de `buyer-cart.spec.ts` (texto, `minPrice=10000`, `USADO`, `price_asc`):

```text
idx_scan antes: 13367
Bitmap Index Scan on ix_listings_search_vector (actual ... rows=0 loops=1)
Bitmap Index Scan on ix_listings_title_trgm    (actual ... rows=0 loops=1)
idx_scan después: 13368
```

Los 18 usos durante los E2E corresponden a las 3 búsquedas con `minPrice` de `buyer-cart.spec.ts` en los 6 proyectos. Quitarlo no cambió las estimaciones medidas (53 → 52 filas en `price BETWEEN 10000 AND 500000`; iguales en los demás rangos), pero como el planificador lo usa, se mantiene.

### `ix_listings_active_region_condition_recent`: tablas pequeñas

En la suite de integración la tabla tiene 17 filas y nunca fue analizada. Ante `WHERE status = 'ACTIVA'`, el planificador recorre completo un índice parcial (costo 8,15) y, entre los empatados, elige este:

```text
Index Scan using ix_listings_active_region_condition_recent on listings l  (cost=0.14..8.15 rows=1 width=32)
```

Con 10.000 filas no se usa, porque `ix_listings_region` resulta más barato para Q4. Se mantiene porque registra uso. Eliminar los otros tres índices no cambia este plan. Revisarlo con datos reales queda como deuda en [#60](../decisiones-pendientes.md).

## Evidencia con EXPLAIN (V18)

Índices que aparecen en cada plan, por modo. En las ocho variantes y sus conteos de respaldo coinciden con V17 nodo por nodo. Los extractos completos se pueden regenerar con el SQL del adaptador.

| Id | Personalizado | Genérico (pgjdbc) | Hash join |
| --- | --- | --- | --- |
| Q1, Q2, Q5, Q7 | `ix_listings_seller` ∧ (`ix_listings_search_vector` ∨ `ix_listings_title_trgm`) | igual | `ix_listings_search_vector` ∨ `ix_listings_title_trgm` |
| Q3 | `ix_listings_active_price_id` ∧ `ix_listings_seller` | igual | `ix_listings_active_price_id`, `ix_listings_search_vector`, `ix_listings_title_trgm` |
| Q4 | `ix_listings_region` ∧ `ix_listings_seller` | igual | `ix_listings_region` |
| Q6 | `ix_listings_active_price_id` ∧ `ix_listings_seller` | igual | `ix_listings_active_price_id` |
| Q8 | `ix_listings_active_price_id` ∧ `ix_listings_seller` | `ix_listings_region` ∧ `ix_listings_seller` | `ix_listings_active_price_id` ∧ `ix_listings_region` |

La fase final (20 filas) usa `listings_pkey`, `users_pkey`, `seller_profiles_pkey` y `uq_listing_images_position` en los planes personalizado y genérico.

La FK desde `categories` usa `ix_listings_category`:

```text
SELECT 1 FROM ONLY listings x WHERE category_id = $1 FOR KEY SHARE OF x
  ->  Bitmap Heap Scan on listings x (actual rows=1599 loops=1)
        ->  Bitmap Index Scan on ix_listings_category (actual rows=1599 loops=1)
```

### Candidato descartado

Se probó `(region, condition) WHERE status = 'ACTIVA'` como reemplazo de `ix_listings_region`:

- Q4 lo usa y su conteo con hash join bajó de 2,7 a 1,7 ms.
- En el plan genérico, Q8 lo prefiere a `ix_listings_active_price_id` y empeora (7,7 ms → 14,5 ms).
- En los planes personalizados de Q2 y Q5 se recorre completo solo para filtrar `condition`.

El resultado es mixto y no se incluyó.

No se evaluaron GIN parciales `WHERE status = 'ACTIVA'`: en este dataset todas las publicaciones están activas y no habría diferencia medible. Combinar `seller_id` con el GIN requeriría la extensión `btree_gin`, que no está instalada.

## k6 antes y después

| Esquema | Corrida | Inicio | p50 | p90 | p95 | p99 | Solicitudes/s | Errores HTTP |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V17 | 1 | 12:33:27 | 333,11 ms | 530,90 ms | 613,51 ms | 817,19 ms | 139,14 | 0 % (0/8.415) |
| V17 | 2 | 12:34:30 | 316,51 ms | 504,58 ms | 585,58 ms | 755,49 ms | 146,09 | 0 % (0/8.801) |
| V17 | 3 | 12:35:33 | 432,63 ms | 811,57 ms | 975,04 ms | 1.311,70 ms | 102,05 | 0 % (0/6.174) |
| V18 | 1 | 13:12:21 | 339,18 ms | 569,28 ms | 655,24 ms | 863,52 ms | 135,08 | 0 % (0/8.149) |
| V18 | 2 | 13:13:24 | 330,36 ms | 544,24 ms | 631,83 ms | 838,82 ms | 139,43 | 0 % (0/8.413) |
| V18 | 3 | 13:14:27 | 343,09 ms | 560,48 ms | 650,72 ms | 852,94 ms | 134,48 | 0 % (0/8.099) |

Las horas son locales (UTC-03:00). Medianas de p95: V17 613,51 ms; V18 650,72 ms. La corrida 3 de V17 muestra la magnitud del ruido de esta máquina (p95 66 % sobre la corrida 2). La diferencia entre esquemas es menor que la variación dentro de un mismo esquema, y los planes son idénticos, por lo que **no se atribuye ningún efecto en lectura a V18**. El beneficio esperado está en la escritura y el almacenamiento: tres índices menos que mantener en cada `INSERT` y cada cambio de estado o de fecha de publicación.

Uso durante las corridas con V18: `ix_listings_price` 6.148 (sonda), `ix_listings_active_region_condition_recent` 0; el resto, proporcional a V17.

## Verificación de la migración

- `ListingSearchIndexIT.v18_drops_unused_listing_indexes_and_keeps_the_used_ones` comprueba que V18 se aplicó, que los tres índices eliminados no existen y que siguen los GIN de `search_vector` y de trigramas y los parciales de V16 que se conservan (`ix_listings_active_price_id` e `ix_listings_active_region_condition_recent`). No fija el inventario completo, para que una migración futura no la rompa sin motivo.
- `trato_perf` y `trato` migraron a V18 sin errores (73 ms en `trato`, con 20.411 publicaciones).
- E2E con V18: los contadores no muestran ninguna consulta que necesite los índices eliminados.

## Límites

- Una pasada medida por variante y modo en EXPLAIN: las diferencias de tiempo menores a unos pocos milisegundos son ruido; la comparación se hizo por forma del plan.
- Con 10.000 filas, todas activas y 20 vendedores, un índice que hoy no se usa podría servir con otra distribución (por ejemplo, muchas publicaciones no activas). En ese caso conviene volver a medir con un dataset más representativo, no recrearlos por anticipado.
- Los E2E fallaron igual con V17 y con V18, por causas ajenas:
  - `screenshots.spec.ts` exige `SCREENSHOT_ADMIN_EMAIL` y `SCREENSHOT_ADMIN_PASSWORD`;
  - con V17 falló una prueba por el limitador de peticiones;
  - con V18 falló `buyer-cart` en `chromium-mobile`, que luego pasó 3 de 3 veces.
