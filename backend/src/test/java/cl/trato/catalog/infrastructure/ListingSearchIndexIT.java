package cl.trato.catalog.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import cl.trato.catalog.application.port.CategoryRepository;
import cl.trato.catalog.domain.Category;
import cl.trato.identity.application.port.UserRepository;
import cl.trato.identity.domain.DisplayName;
import cl.trato.identity.domain.Email;
import cl.trato.identity.domain.PasswordHash;
import cl.trato.identity.domain.User;
import cl.trato.identity.domain.UserId;
import cl.trato.search.application.port.ListingSearch;
import cl.trato.search.domain.SearchCriteria;
import cl.trato.search.domain.SearchOrder;
import cl.trato.support.IntegrationTest;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** Verifica búsqueda textual y sus índices PostgreSQL (HU-12, ADR-004). */
@IntegrationTest
class ListingSearchIndexIT {
  @Autowired JdbcTemplate jdbc;
  @Autowired CategoryRepository categories;
  @Autowired UserRepository users;
  @Autowired ListingSearch listingSearch;

  @Test
  void finds_unaccented_text_and_uses_search_indexes() {
    UUID id = UUID.randomUUID();
    String suffix = id.toString().substring(0, 8);
    Category category = categories.save(Category.create("Categoría " + suffix, 1, true, null));
    User seller =
        users.save(
            User.register(
                UserId.newId(),
                new Email("seller-" + suffix + "@ejemplo.cl"),
                new PasswordHash("$2a$12$hash"),
                new DisplayName("Vendedor"),
                Instant.now()));
    jdbc.update(
        "INSERT INTO listings (id, title, description, price, stock_total, stock_reserved, "
            + "condition, category_id, region, commune, seller_id, status) "
            + "VALUES (?, 'Cámara', 'Equipo fotográfico', 15000, 1, 0, 'NUEVO', ?, "
            + "'Metropolitana', 'Santiago', ?, 'ACTIVA')",
        id,
        category.id(),
        seller.id().value());

    List<UUID> matches =
        jdbc.query(
            "SELECT id FROM listings WHERE search_vector @@ plainto_tsquery('spanish', ?)",
            (rs, row) -> UUID.fromString(rs.getString("id")),
            "camara");
    assertThat(matches).contains(id);

    jdbc.execute("SET enable_seqscan = off");
    List<String> plan =
        jdbc.query(
            "EXPLAIN SELECT id FROM listings WHERE search_vector @@ "
                + "plainto_tsquery('spanish', 'camara')",
            (rs, row) -> rs.getString(1));
    jdbc.execute("SET enable_seqscan = on");

    assertThat(String.join(" ", plan)).contains("ix_listings_search_vector");
  }

  @Test
  void v18_drops_unused_listing_indexes_and_keeps_the_used_ones() {
    Boolean applied =
        jdbc.queryForObject(
            "SELECT success FROM flyway_schema_history WHERE version = '18'", Boolean.class);
    List<String> indexes =
        jdbc.queryForList(
            "SELECT indexname FROM pg_indexes "
                + "WHERE schemaname = current_schema() AND tablename = 'listings'",
            String.class);

    assertThat(applied).isTrue();
    assertThat(indexes)
        .doesNotContain(
            "ix_listings_status", "ix_listings_published_at", "ix_listings_active_recent_id")
        .contains(
            "ix_listings_search_vector",
            "ix_listings_title_trgm",
            "ix_listings_active_price_id",
            "ix_listings_active_region_condition_recent");
  }

  @Test
  void finds_partial_words_in_listing_titles() {
    UUID id = UUID.randomUUID();
    String suffix = id.toString().replace("-", "");
    Category category = categories.save(Category.create("Categoría " + suffix, 1, true, null));
    User seller =
        users.save(
            User.register(
                UserId.newId(),
                new Email("seller-" + suffix + "@ejemplo.cl"),
                new PasswordHash("$2a$12$hash"),
                new DisplayName("Vendedor"),
                Instant.now()));
    jdbc.update("UPDATE users SET status = 'ACTIVE' WHERE id = ?", seller.id().value());
    jdbc.update(
        "INSERT INTO listings (id, title, description, price, stock_total, stock_reserved, "
            + "condition, category_id, region, commune, seller_id, status) "
            + "VALUES (?, ?, 'Equipo de prueba', 15000, 1, 0, 'NUEVO', ?, "
            + "'Metropolitana', 'Santiago', ?, 'ACTIVA')",
        id,
        "zzqwe" + suffix + "abcdefghijk",
        category.id(),
        seller.id().value());

    var page =
        listingSearch.search(
            SearchCriteria.of(
                "qwe", null, null, null, null, null, null, SearchOrder.RELEVANCE, 0, 20));

    assertThat(page.results()).extracting("id").contains(id);
  }
}
