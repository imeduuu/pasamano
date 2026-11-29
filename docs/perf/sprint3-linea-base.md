# Línea base de búsqueda — Sprint 3

## Contexto

- **Fecha:** 2026-11-28 (hora local, UTC-03:00)
- **Commit medido:** `be05a7249fa0f4aacab05cc9af506666f180a7af`
- **Dataset:** 10.000 publicaciones en `trato_perf`, verificado antes y después de las corridas.
- **Limitador:** `API_RATE_LIMIT_PER_MINUTE=100000`
- **Carga:** 50 VU durante 1 minuto por corrida; tres corridas consecutivas.
- **k6:** v2.4.0, imagen `grafana/k6:latest` (`sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e`)
- **Umbrales del script (sin cambios):** `http_req_duration p(95)<500` ms y `http_req_failed rate<0.01` (RNF-REN-02).
- **Backend:** Spring Boot 4.2.0, Java 21.0.13.1; base PostgreSQL 16.16.

## Máquina

- Acer Aspire A314-23P, AMD Ryzen 5 7520U, 4 núcleos / 8 procesadores lógicos.
- 16 GB de RAM; Windows 11 Home Single Language, build 26300.
- Docker Engine 29.8.2, con 8 CPU y 7,385 GiB disponibles para los contenedores.

## Resultados k6

Las horas de inicio son locales. El p95 de cada corrida incumplió el umbral; k6 terminó cada ejecución con código 99 por el umbral de latencia, no por errores HTTP.

| Corrida | Inicio | p50 | p90 | p95 | p99 | Solicitudes/s | Errores HTTP |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 22:21:43 | 460,93 ms | 791,24 ms | 927,81 ms | 1.260 ms | 99,01 | 0,00 % (0/5.975) |
| 2 | 22:22:45 | 372,57 ms | 634,29 ms | 741,70 ms | 984,43 ms | 122,25 | 0,00 % (0/7.364) |
| 3 | 22:23:48 | 348,62 ms | 599,87 ms | 699,00 ms | 904,22 ms | 130,76 | 0,00 % (0/7.878) |

### Variación entre corridas

De la primera a la tercera corrida, p50 bajó 24,37 %, p90 24,19 %, p95 24,66 % y p99 28,24 %; el rendimiento subió 32,08 %. Las métricas mejoraron de forma monotónica, aunque las ejecuciones fueron consecutivas y no hubo pausa de enfriamiento, por lo que la diferencia puede incluir calentamiento de cachés.

**Diagnóstico:** el p50 se mantuvo bajo 500 ms en las tres corridas, mientras que p90, p95 y p99 quedaron por encima. El problema observado es principalmente de cola, no una latencia general alta; aun así, el umbral contractual de p95 < 500 ms sigue incumplido en todas las corridas.

## CPU y memoria durante las corridas

Muestreo cada 2 segundos. En las tablas de contenedores, CPU es el promedio y máximo de `docker stats`; memoria es el promedio y máximo observado, en MiB. El límite mostrado por Docker fue 7,385 GiB. La CPU de Docker puede superar 100 % porque suma el uso de varios núcleos.

| Corrida | Contenedor | CPU prom. / máx. | Memoria prom. / máx. |
| --- | --- | ---: | ---: |
| 1 | PostgreSQL | 566,7 % / 653,4 % | 163,1 / 165,4 MiB |
| 1 | MinIO | 3,1 % / 12,2 % | 98,4 / 104,4 MiB |
| 1 | Mailpit | 4,2 % / 24,2 % | 25,3 / 25,7 MiB |
| 1 | k6 | 26,2 % / 36,3 % | 29,7 / 31,0 MiB |
| 2 | PostgreSQL | 612,1 % / 639,5 % | 164,1 / 165,3 MiB |
| 2 | MinIO | 1,6 % / 9,9 % | 99,2 / 104,6 MiB |
| 2 | Mailpit | 2,4 % / 15,7 % | 25,9 / 32,9 MiB |
| 2 | k6 | 29,0 % / 33,8 % | 29,9 / 31,4 MiB |
| 3 | PostgreSQL | 586,7 % / 643,9 % | 164,3 / 165,5 MiB |
| 3 | MinIO | 3,3 % / 27,7 % | 98,9 / 99,0 MiB |
| 3 | Mailpit | 2,3 % / 12,0 % | 25,5 / 25,5 MiB |
| 3 | k6 | 29,8 % / 37,4 % | 30,5 / 33,0 MiB |

CPU del proceso Java calculada como porcentaje del total de 8 procesadores lógicos; memoria de proceso en MiB. «Working set» es memoria residente; «privada» es memoria privada del proceso.

| Corrida | CPU prom. / máx. | Working set prom. / máx. | Memoria privada máx. |
| --- | ---: | ---: | ---: |
| 1 | 4,7 % / 7,6 % | 357,6 / 358,4 MiB | 398,5 MiB |
| 2 | 5,4 % / 7,6 % | 357,8 / 358,6 MiB | 398,5 MiB |
| 3 | 5,7 % / 7,0 % | 358,1 / 358,2 MiB | 398,1 MiB |

PostgreSQL mostró el mayor uso de CPU en `docker stats`, mientras que el proceso Java se mantuvo por debajo de 8 % normalizado. Esto coincide con una cola de latencia, pero estas mediciones por sí solas no prueban causalidad.

## Ejecución y alcance

Se usaron `SEED_LISTINGS=10000`, `API_RATE_LIMIT_PER_MINUTE=100000` y el comando documentado para ejecutar `perf/search.js` con k6 en Docker, agregando `--summary-trend-stats 'avg,min,med,max,p(90),p(95),p(99)'` para registrar los percentiles solicitados. No se modificaron código ni umbrales.

La base local preexistente `trato` ya contenía publicaciones. El primer arranque con el seed agregó 10.000 filas y dejó esa base con 20.411; no se borraron datos. Para asegurar el tamaño exacto solicitado, las tres mediciones se hicieron después contra la base aislada `trato_perf`, que quedó con exactamente 10.000 publicaciones.
