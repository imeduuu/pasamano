package cl.trato.search.infrastructure.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import cl.trato.search.domain.SearchCriteria;
import cl.trato.search.domain.SearchOrder;
import java.sql.ResultSet;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.ArgumentMatchers;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;

class PostgresListingSearchAdapterTest {
  @Test
  void returns_count_with_non_empty_results_without_a_second_query() throws Exception {
    NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    ResultSet row = mock(ResultSet.class);
    UUID id = UUID.randomUUID();
    when(row.getObject("id", UUID.class)).thenReturn(id);
    when(row.getString("title")).thenReturn("Cámara");
    when(row.getLong("price")).thenReturn(25990L);
    when(row.getString("region")).thenReturn("13");
    when(row.getString("commune")).thenReturn("13101");
    when(row.getString("store_name")).thenReturn("Tienda Sur");
    when(row.getString("reputation")).thenReturn("Vendedor nuevo");
    when(row.getLong("total")).thenReturn(7L);
    when(jdbc.<Object>query(
            anyString(), any(SqlParameterSource.class), ArgumentMatchers.<RowMapper<Object>>any()))
        .thenAnswer(invocation -> {
          RowMapper<Object> mapper = invocation.getArgument(2);
          return List.of(mapper.mapRow(row, 0));
        });
    when(jdbc.queryForObject(anyString(), any(SqlParameterSource.class), eq(Long.class)))
        .thenReturn(7L);

    var page =
        new PostgresListingSearchAdapter(jdbc)
            .search(
                SearchCriteria.of(
                    "camara", null, null, null, null, null, null, SearchOrder.RELEVANCE, 0, 20));

    assertThat(page.total()).isEqualTo(7);
    assertThat(page.results()).hasSize(1);
    assertThat(page.results().getFirst().id()).isEqualTo(id);
    ArgumentCaptor<String> query = ArgumentCaptor.forClass(String.class);
    verify(jdbc)
        .query(
            query.capture(),
            any(SqlParameterSource.class),
            ArgumentMatchers.<RowMapper<Object>>any());
    assertThat(query.getValue()).contains("WITH matched AS MATERIALIZED", "page AS");
    assertThat(query.getValue().indexOf("page AS"))
        .isLessThan(query.getValue().indexOf("LEFT JOIN listing_images"));
    assertThat(query.getValue())
        .contains("CASE WHEN l.search_vector @@ websearch_to_tsquery")
        .doesNotContain("similarity(");
    verify(jdbc, never())
        .queryForObject(anyString(), any(SqlParameterSource.class), eq(Long.class));
  }

  @Test
  void counts_matches_when_a_non_initial_page_is_empty() {
    NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    when(jdbc.<Object>query(
            anyString(), any(SqlParameterSource.class), ArgumentMatchers.<RowMapper<Object>>any()))
        .thenReturn(List.of());
    when(jdbc.queryForObject(anyString(), any(SqlParameterSource.class), eq(Long.class)))
        .thenReturn(41L);

    var page =
        new PostgresListingSearchAdapter(jdbc)
            .search(
                SearchCriteria.of(
                    "camara", null, null, null, null, null, null, SearchOrder.RELEVANCE, 3, 20));

    assertThat(page.results()).isEmpty();
    assertThat(page.total()).isEqualTo(41);
    verify(jdbc).queryForObject(anyString(), any(SqlParameterSource.class), eq(Long.class));
  }

  @Test
  void skips_relevance_scoring_when_search_uses_another_order() {
    NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    when(jdbc.<Object>query(
            anyString(), any(SqlParameterSource.class), ArgumentMatchers.<RowMapper<Object>>any()))
        .thenReturn(List.of());

    new PostgresListingSearchAdapter(jdbc)
        .search(
            SearchCriteria.of(
                "camara", null, null, null, null, null, null, SearchOrder.NEWEST, 0, 20));

    ArgumentCaptor<String> query = ArgumentCaptor.forClass(String.class);
    verify(jdbc)
        .query(
            query.capture(),
            any(SqlParameterSource.class),
            ArgumentMatchers.<RowMapper<Object>>any());
    assertThat(query.getValue()).doesNotContain("ts_rank(", "similarity(");
  }
}
