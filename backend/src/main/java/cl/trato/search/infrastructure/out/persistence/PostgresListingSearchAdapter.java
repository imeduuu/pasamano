package cl.trato.search.infrastructure.out.persistence;

import cl.trato.search.application.port.ListingSearch;
import cl.trato.search.domain.SearchCriteria;
import cl.trato.search.domain.SearchListing;
import cl.trato.search.domain.SearchOrder;
import cl.trato.search.domain.SearchPage;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** PostgreSQL implementation of listing search (RF-BUS-01 a RF-BUS-04, CU-04). */
@Repository
public class PostgresListingSearchAdapter implements ListingSearch {
  private static final String FROM =
      " FROM listings l JOIN users u ON u.id = l.seller_id "
          + "LEFT JOIN seller_profiles sp ON sp.user_id = u.id ";
  private final NamedParameterJdbcTemplate jdbc;

  public PostgresListingSearchAdapter(NamedParameterJdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  @Override
  public SearchPage search(SearchCriteria criteria) {
    Map<String, Object> values = new HashMap<>();
    StringBuilder where = new StringBuilder(" WHERE l.status = 'ACTIVA' AND u.status = 'ACTIVE'");
    if (criteria.text() != null) {
      values.put("text", criteria.text());
      where
          .append(" AND (l.search_vector @@ websearch_to_tsquery('spanish', :text) ")
          .append("OR immutable_unaccent(l.title) ILIKE '%' || immutable_unaccent(:text) || '%')");
    }
    if (criteria.categoryId() != null) {
      values.put("categoryId", criteria.categoryId());
      where
          .append(" AND l.category_id IN (SELECT id FROM categories WHERE id = :categoryId ")
          .append("UNION SELECT id FROM categories WHERE parent_id = :categoryId)");
    }
    if (criteria.minimumPrice() != null) {
      values.put("minimumPrice", criteria.minimumPrice());
      where.append(" AND l.price >= :minimumPrice");
    }
    if (criteria.maximumPrice() != null) {
      values.put("maximumPrice", criteria.maximumPrice());
      where.append(" AND l.price <= :maximumPrice");
    }
    if (criteria.condition() != null) {
      values.put("condition", criteria.condition());
      where.append(" AND l.condition = :condition");
    }
    if (criteria.region() != null) {
      values.put("region", criteria.region());
      where.append(" AND l.region = :region");
    }
    if (criteria.sellerId() != null) {
      values.put("sellerId", criteria.sellerId());
      where.append(" AND l.seller_id = :sellerId");
    }
    // Until reviews exist, the only known reputation is “Vendedor nuevo”.
    if (criteria.minimumReputation() != null) {
      where.append(" AND sp.user_id IS NOT NULL AND false");
    }

    values.put("limit", criteria.size());
    values.put("offset", (long) criteria.page() * criteria.size());
    boolean relevanceSearch = criteria.order() == SearchOrder.RELEVANCE && criteria.text() != null;
    String score =
        relevanceSearch
            ? "CASE WHEN l.search_vector @@ websearch_to_tsquery('spanish', :text) "
                + "THEN ts_rank(l.search_vector, websearch_to_tsquery('spanish', :text)) "
                + "ELSE 0::real END"
            : "0::real";
    List<SearchResult> rows =
        jdbc.query(
            "WITH matched AS MATERIALIZED ("
                + "SELECT l.id, l.price, l.published_at, "
                + score
                + " AS score"
                + FROM
                + where
                + "), page AS ("
                + "SELECT m.id, m.price, m.published_at, m.score, count(*) OVER() AS total "
                + "FROM matched m ORDER BY "
                + orderBy("m", criteria.order(), criteria.text() != null)
                + " LIMIT :limit OFFSET :offset) "
                + "SELECT l.id, l.title, l.price, li.thumbnail_reference, l.region, l.commune, "
                + "coalesce(sp.store_name, 'Vendedor nuevo') AS store_name, "
                + "'Vendedor nuevo' AS reputation, p.total"
                + " FROM page p JOIN listings l ON l.id = p.id "
                + "JOIN users u ON u.id = l.seller_id "
                + "LEFT JOIN seller_profiles sp ON sp.user_id = u.id "
                + "LEFT JOIN listing_images li ON li.listing_id = l.id AND li.position = 0"
                + " ORDER BY "
                + orderBy("p", criteria.order(), criteria.text() != null),
            new MapSqlParameterSource(values),
            (rs, row) ->
                new SearchResult(
                    new SearchListing(
                        rs.getObject("id", java.util.UUID.class),
                        rs.getString("title"),
                        rs.getLong("price"),
                        rs.getString("thumbnail_reference"),
                        rs.getString("region"),
                        rs.getString("commune"),
                        rs.getString("store_name"),
                        rs.getString("reputation")),
                    rs.getLong("total")));
    long total;
    if (rows.isEmpty()) {
      total = criteria.page() == 0 ? 0 : count(where, values);
    } else {
      total = rows.getFirst().total();
    }
    List<SearchListing> results = rows.stream().map(SearchResult::listing).toList();
    return new SearchPage(results, total);
  }

  private long count(StringBuilder where, Map<String, Object> values) {
    return jdbc.queryForObject(
        "SELECT count(*)" + FROM + where, new MapSqlParameterSource(values), Long.class);
  }

  @Override
  public boolean isActiveSeller(java.util.UUID sellerId) {
    Integer count =
        jdbc.queryForObject(
            "SELECT count(*) FROM users u JOIN seller_profiles sp ON sp.user_id = u.id "
                + "WHERE u.id = :sellerId AND u.status = 'ACTIVE'",
            new MapSqlParameterSource("sellerId", sellerId),
            Integer.class);
    return count != null && count > 0;
  }

  private static String orderBy(String alias, SearchOrder order, boolean hasText) {
    return switch (order) {
      case PRICE_ASC -> alias + ".price ASC, " + alias + ".id ASC";
      case PRICE_DESC -> alias + ".price DESC, " + alias + ".id ASC";
      case RELEVANCE ->
          hasText
              ? alias
                  + ".score DESC, "
                  + alias
                  + ".published_at DESC NULLS LAST, "
                  + alias
                  + ".id ASC"
              : alias + ".published_at DESC NULLS LAST, " + alias + ".id ASC";
      case NEWEST -> alias + ".published_at DESC NULLS LAST, " + alias + ".id ASC";
    };
  }

  private record SearchResult(SearchListing listing, long total) {}
}
