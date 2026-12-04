# Planes de ejecución de búsqueda — Sprint 3

Complementa [sprint3-linea-base.md](sprint3-linea-base.md): explica con `EXPLAIN (ANALYZE, BUFFERS)` de dónde sale el tiempo de base de datos de las variantes de `perf/search.js`. No se modificó código de producción, índices, estadísticas ni datos.

## Contexto

- **Fecha:** 2026-12-04.
- **Commit:** `af9ca8c` (la consulta de búsqueda es la misma de `be05a72`, medido en la línea base).
- **Base:** `trato_perf`, PostgreSQL 16.16 (contenedor `trato-postgres-1`), 10.000 publicaciones `ACTIVA`, 20 usuarios `ACTIVE`, 20 perfiles de vendedor (500 publicaciones por vendedor), 10.000 imágenes.
- **Configuración relevante:** `work_mem=4MB`, `shared_buffers=128MB`, `random_page_cost=4`, `plan_cache_mode=auto`.
- **Método:** el SQL se reconstruyó a partir de `PostgresListingSearchAdapter` con los mismos parámetros que normalizan `SearchListingsController` y `SearchCriteria` (tamaño de página 20, `recent` → `NEWEST`). Se ejecutó dentro de `BEGIN READ ONLY … ROLLBACK`, una pasada de calentamiento y una pasada medida. Todas las lecturas fueron `shared hit` (sin `read`): el trabajo es de CPU, no de disco.
- Los tiempos son de una ejecución aislada, sin concurrencia. Bajo los 50 VU de k6 cada consulta compite por CPU, por lo que sirven para comparar variantes, no para predecir el p95 absoluto.

### Variantes

| Id | Parámetros de `perf/search.js` | Página (`OFFSET`) |
| --- | --- | ---: |
| Q1 | `q=celular`, `relevance` | 0 (0) |
| Q2 | `q=bicicleta`, `condition=USADO`, `price_asc` | 2 (40) |
| Q3 | `q=hogar`, `minPrice=10000`, `maxPrice=500000`, `price_desc` | 4 (80) |
| Q4 | `region=Metropolitana de Santiago`, `condition=NUEVO`, `recent` | 10 (200) |
| Q5 | `q=computacion`, `minPrice=50000`, `condition=NUEVO`, `recent` | 1 (20) |
| Q6 | `minPrice=100000`, `maxPrice=1000000`, `price_asc` | 20 (400) |
| Q7 | `q=ropa`, `relevance` | 3 (60) |
| Q8 | `region=Valparaíso`, `maxPrice=250000`, `price_desc` | 5 (100) |

Q1, Q2, Q5 y Q7 son las variantes de texto completo y coincidencia parcial: el adaptador siempre combina `search_vector @@ websearch_to_tsquery(...)` **OR** `immutable_unaccent(title) ILIKE '%…%'`. Q3 también filtra por texto, pero el planificador entra por el índice de precio.

## Resultados por variante

«Coincidencias» son las filas del CTE `matched`; «CTE» es su tiempo, que incluye todo el filtrado. «Descartadas» suma `Rows Removed by Filter` de todos los ciclos (PostgreSQL informa el promedio por ciclo; aquí se multiplicó por `loops=20`). El conteo total es `count(*) OVER()` sobre el CTE materializado; cuando la página vuelve vacía y `page > 0`, el adaptador ejecuta además `SELECT count(*)` con el mismo `WHERE` («conteo de respaldo»).

| Id | Acceso a `listings` | Seq scan | Coincidencias | Sort | CTE | Conteo total | Conteo de respaldo | Descartadas por filtro | Total |
| --- | --- | --- | ---: | --- | ---: | --- | ---: | ---: | ---: |
| Q1 | Bitmap: `ix_listings_seller` ∧ (`ix_listings_search_vector` ∨ `ix_listings_title_trgm`), ×20 | `users`, `seller_profiles` (20 filas) | 1.656 | top-N heapsort 27 kB, memoria | 29,3 ms | ventana 1,2 ms; obliga a recorrer el CTE completo | no se ejecuta | 0 | 32,6 ms |
| Q2 | Igual que Q1, ×20 | `users` | 782 | top-N heapsort 32 kB, memoria | 25,5 ms | ventana 0,5 ms | no se ejecuta | 820 (`condition`) | 27,0 ms |
| Q3 | Bitmap: `ix_listings_active_price_id` ∧ `ix_listings_seller`, ×20 | `users` | 0 | quicksort 25 kB, memoria | 2,2 ms | ventana ≈0 ms | **sí**: 1,8 ms | 60 (texto) | 2,5 + 1,8 ms |
| Q4 | Bitmap: `ix_listings_seller` ∧ `ix_listings_region`, ×20 | `users` | 772 | top-N heapsort 52 kB (220 filas), memoria | 7,2 ms | ventana 0,5 ms | no se ejecuta | 780 (`condition`) | 8,7 ms |
| Q5 | Igual que Q1, ×20 | `users` | 873 | top-N heapsort 30 kB, memoria | 26,7 ms | ventana 0,6 ms | no se ejecuta | 840 (`price`, `condition`) | 28,2 ms |
| Q6 | Bitmap: `ix_listings_active_price_id` ∧ `ix_listings_seller`, ×20 | `users` | 96 | quicksort 31 kB, memoria | 1,3 ms | ventana 0,1 ms | **sí**: 1,5 ms | 0 | 1,6 + 1,5 ms |
| Q7 | Igual que Q1, ×20 | `users` | 1.676 | top-N heapsort 35 kB, memoria | 16,8 ms | ventana 1,1 ms | no se ejecuta | 0 | 19,2 ms |
| Q8 | Bitmap: `ix_listings_active_price_id` ∧ `ix_listings_seller`, ×20 | `users` | 2 | quicksort 25 kB, memoria | 0,9 ms | ventana ≈0 ms | **sí**: 1,3 ms | 20 (`region`) | 1,2 + 1,3 ms |

Observaciones comunes:

- **Ningún sort va a disco.** Todos usan quicksort o top-N heapsort en memoria (máximo 52 kB con `work_mem=4MB`). La página profunda (Q4 con `OFFSET 200`, Q6 con `OFFSET 400`) solo agranda el heap de top-N; su costo es despreciable a este tamaño.
- **Las búsquedas sin coincidencias en la página (Q3, Q6 y Q8) ejecutan dos veces el filtrado** por el conteo de respaldo. En el dataset actual cuesta poco (1,3–1,8 ms), pero son 3 de 8 variantes del script.
- **La fase final** (unir 20 filas con `listings`, `users`, `seller_profiles` y `listing_images`) usa índices por clave primaria o únicos y suma menos de 0,4 ms en todas las variantes.
- **Los índices ordenados de V16 no se usan para el orden.** `ix_listings_active_recent_id`, `ix_listings_active_price_id` y `ix_listings_active_region_condition_recent` no aportan su orden: el `count(*) OVER()` y el CTE `MATERIALIZED` obligan a calcular todo el conjunto antes de ordenar. `ix_listings_active_price_id` solo actúa como filtro de rango.
- **Plan genérico.** pgjdbc pasa a sentencias preparadas en el servidor tras varias ejecuciones. Con `plan_cache_mode=force_generic_plan`, Q1, Q4 y Q6 conservaron la misma forma de plan (Q1: 47,1 ms; Q4: 10,3 ms; Q6: 2,9 ms); no se observó un cambio de plan.
- **Tiempo de planificación:** 1–2 ms por consulta. La primera de cada sesión `psql` tardó 10,8 ms porque cargó la caché del catálogo, algo que el pool de conexiones amortiza.

### Extractos de planes

Q2, representativa de las variantes de texto (CTE `matched`):

```text
CTE matched
  ->  Nested Loop  (actual time=1.164..25.040 rows=782 loops=1)
        ->  Seq Scan on users u_1  (cost=0.00..10.62 rows=1 ...) (actual ... rows=20 loops=1)
              Filter: ((status)::text = 'ACTIVE'::text)
        ->  Bitmap Heap Scan on listings l_1  (actual time=1.107..1.228 rows=39 loops=20)
              Recheck Cond: ((u_1.id = seller_id) AND ((search_vector @@ '''biciclet'''::tsquery)
                             OR (immutable_unaccent((title)::text) ~~* '%bicicleta%'::text)))
              Filter: (((status)::text = 'ACTIVA'::text) AND ((condition)::text = 'USADO'::text))
              Rows Removed by Filter: 41
              Heap Blocks: exact=1509
              ->  BitmapAnd  (loops=20)
                    ->  Bitmap Index Scan on ix_listings_seller  (rows=500 loops=20)
                    ->  BitmapOr  (loops=20)
                          ->  Bitmap Index Scan on ix_listings_search_vector  (actual time=0.302..0.302 rows=1599 loops=20)
                          ->  Bitmap Index Scan on ix_listings_title_trgm     (actual time=0.612..0.612 rows=1599 loops=20)
```

Q4, filtros sin texto y página profunda:

```text
->  Bitmap Heap Scan on listings l_1  (actual time=0.225..0.320 rows=39 loops=20)
      Recheck Cond: ((u_1.id = seller_id) AND ((region)::text = 'Metropolitana de Santiago'::text))
      Filter: (((status)::text = 'ACTIVA'::text) AND ((condition)::text = 'NUEVO'::text))
      Rows Removed by Filter: 39
      ->  BitmapAnd
            ->  Bitmap Index Scan on ix_listings_seller  (rows=500 loops=20)
            ->  Bitmap Index Scan on ix_listings_region  (rows=1548 loops=20)
...
->  Limit  (actual time=8.080..8.086 rows=20 loops=1)
      ->  Sort  (actual time=8.058..8.071 rows=220 loops=1)
            Sort Method: top-N heapsort  Memory: 52kB
            ->  WindowAgg  (actual time=7.514..7.725 rows=772 loops=1)
                  ->  CTE Scan on matched m  (actual time=0.324..7.201 rows=772 loops=1)
```

## Cuellos de botella, ordenados por impacto en el p95

El orden es una inferencia: combina el tiempo de base de datos por variante con su peso en la mezcla uniforme de `perf/search.js`. La línea base mostró a PostgreSQL saturando CPU (≈600 %) con Java por debajo de 8 %. Las cuatro variantes de texto (Q1, Q2, Q5 y Q7) son la mitad de las solicitudes y concentran ≈85 % del tiempo de base de datos de una pasada (107 de ≈126 ms), por lo que forman la cola del p95.

### 1. Nested loop por estadísticas ausentes en `users` (todas las variantes; dominante en texto)

`users` y `seller_profiles` nunca fueron analizadas (`reltuples = -1`, sin `last_analyze` ni `last_autoanalyze`): con 20 filas no alcanzan el umbral de autoanálisis (`autovacuum_analyze_threshold = 50`). El planificador estima `rows=1` usuarios activos y elige un nested loop que, por cada uno de los 20 vendedores reales, repite el `BitmapAnd` con `ix_listings_seller` y **vuelve a recorrer completos los índices GIN de texto** (20 veces cada uno). También revisita páginas del heap: Q1 toca 1.566 bloques en una tabla de 722.

Comparación con `SET LOCAL enable_nestloop = off`, solo para medir el efecto (no es una corrección propuesta): el CTE pasa a un hash join con un único bitmap scan.

| Id | CTE actual | CTE con hash join | Reducción |
| --- | ---: | ---: | ---: |
| Q1 | 29,3 ms | 11,8 ms | 2,5× |
| Q2 | 25,5 ms | 3,3 ms | 7,8× |
| Q5 | 26,7 ms | 3,9 ms | 6,9× |
| Q7 | 16,8 ms | 4,2 ms | 4,0× |
| Q4 | 7,2 ms | 2,4 ms | 3,1× |

Advertencia: en parte es un artefacto del dataset (solo 20 vendedores con 500 publicaciones cada uno). Con más usuarios, el autoanálisis llegaría a ejecutarse, aunque el riesgo de estimación persiste en tablas pequeñas o recién sembradas.

### 2. Filtro de texto `FTS OR ILIKE '%…%'` (Q1, Q2, Q5 y Q7)

Cada búsqueda con `q` combina dos índices GIN en un `BitmapOr`. El escaneo trigram (`ix_listings_title_trgm`) cuesta 0,24–0,74 ms por ciclo, frente a 0,006–0,30 ms del índice de texto completo, y en este dataset aporta las mismas filas que el FTS (Q2: 1.599 y 1.599; Q7: 1.676 y 1.676). Además, el `OR` impide que el planificador use cualquiera de los dos índices solo y deja `ts_rank` evaluado sobre todo el conjunto en `relevance`. Multiplicado por el punto 1, explica la mayor parte de los 19–33 ms de estas variantes.

Observación lateral: para `celular`, `websearch_to_tsquery` produce `'celul'`, mientras que el `search_vector` de los títulos sembrados contiene `'celular'`. Por eso el FTS devuelve 0 filas: Q1 depende solo del trigram y todas sus filas tienen `score = 0`. No afecta la latencia, pero sí el orden por relevancia; conviene revisarlo aparte.

### 3. Conteo total sobre el conjunto completo (`count(*) OVER()` + CTE materializado + conteo de respaldo)

Para devolver `total`, cada consulta materializa todas las coincidencias (hasta 1.676 filas) y luego aplica top-N. La ventana suma poco (0,5–1,2 ms), pero elimina cualquier salida temprana por `LIMIT`. Así, los índices ordenados de V16 no pueden servir el orden, y el costo de cada página escala con el total de coincidencias, no con `OFFSET + LIMIT`. Cuando la página está fuera de rango (Q3, Q6 y Q8), el conteo de respaldo repite el filtrado completo. A este tamaño el impacto directo es menor que el de los puntos 1 y 2, pero es el que crecerá con el volumen de datos.

## Alcance y límites

- Solo lectura: no se ejecutó `ANALYZE` ni se cambiaron índices, configuración o código. Las cifras con hash join son contrafactuales, obtenidas con `enable_nestloop = off` dentro de una transacción revertida.
- Una pasada medida por variante y sin concurrencia; las diferencias menores a ≈1 ms están dentro del ruido.
- Se omitieron los nodos repetidos de la fase final; los planes completos se pueden regenerar con el mismo SQL del adaptador.
- No se evaluaron `category` ni `minRating`, porque `perf/search.js` no los usa.
