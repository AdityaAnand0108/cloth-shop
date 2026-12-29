package com.clothshop.catalog.repository;

import com.clothshop.catalog.dto.ArticleDtos.ArticleFilter;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.assertThat;

/** Read-only checks using the configured database. */
@EnabledIfEnvironmentVariable(named = "VERIFY_ARTICLE_SEARCH_DB", matches = "true")
class ArticleSearchRepositoryTest {
    @Test
    void listAndSummaryRespectStockFiltersAndPagination() {
        var dataSource = new DriverManagerDataSource(System.getenv("DB_URL"), System.getenv("DB_USER"), System.getenv("DB_PASSWORD"));
        var repository = new ArticleSearchRepository(new JdbcTemplate(dataSource));
        for (String view : new String[]{"ACTIVE", "ARCHIVED"}) {
            for (String stock : new String[]{"ALL", "IN_STOCK", "OUT_OF_STOCK", "LOW_STOCK", "AWAITING_RESTOCK"}) {
                var filter = new ArticleFilter("", null, null, null, null, null, view, stock, "ALL");
                var page = repository.list(filter, PageRequest.of(0, 25), "STOCK_ASC", key -> null);
                long matching = repository.summarize(filter).stream().mapToLong(row -> row.matching()).sum();
                assertThat(page.getTotalElements()).isEqualTo(matching);
                assertThat(page.getContent()).hasSizeLessThanOrEqualTo(25).allSatisfy(item -> {
                    assertThat(item.status()).isEqualTo(view);
                    if (stock.equals("IN_STOCK")) assertThat(item.qtyOnHand()).isPositive();
                    if (stock.equals("OUT_OF_STOCK")) assertThat(item.qtyOnHand()).isNotPositive();
                    if (stock.equals("LOW_STOCK")) assertThat(item.qtyOnHand()).isPositive().isLessThanOrEqualTo(item.reorderLevel());
                    if (stock.equals("AWAITING_RESTOCK")) assertThat(item.awaitingRestock()).isTrue();
                });
            }
        }
        var all = new ArticleFilter("",null,null,null,null,null,"ACTIVE","ALL","ALL");
        var page = repository.list(all, PageRequest.of(0, 25), "RELEVANCE", key -> null);
        if (!page.isEmpty()) {
            String code = page.getContent().getFirst().articleCode();
            var exact = new ArticleFilter(code.toLowerCase(),null,null,null,null,null,"ACTIVE","ALL","ALL");
            assertThat(repository.list(exact, PageRequest.of(0,25), "RELEVANCE", key -> null).getContent().getFirst().articleCode()).isEqualTo(code);
        }
        var missing = new ArticleFilter("",null,null,null,null,null,"ACTIVE","ALL","MISSING");
        assertThat(repository.list(missing,PageRequest.of(0,25),"LAST_SOLD",key -> { throw new AssertionError("Missing photo has a key"); }).getContent()).hasSizeLessThanOrEqualTo(25);
    }
}
