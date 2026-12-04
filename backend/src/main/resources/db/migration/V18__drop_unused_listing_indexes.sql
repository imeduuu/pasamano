-- RNF-REN-02: elimina índices de publicaciones sin uso medido (docs/perf/sprint3-indices-busqueda.md).
-- Ninguna consulta los usa: ni k6 en trato_perf, ni la suite de integración ni los E2E.
-- - status: las búsquedas usan los índices parciales WHERE status = 'ACTIVA' y las consultas
--   de "mis publicaciones" entran por seller_id.
-- - published_at: ninguna consulta filtra por rango de fecha; el orden por recientes se calcula
--   sobre el CTE materializado de la búsqueda.
-- - active_recent_id: mismo motivo; el conteo total obliga a ordenar el conjunto completo.
DROP INDEX ix_listings_status;
DROP INDEX ix_listings_published_at;
DROP INDEX ix_listings_active_recent_id;
