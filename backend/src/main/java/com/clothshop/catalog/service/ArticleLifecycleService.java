package com.clothshop.catalog.service;

import com.clothshop.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.Map;

@Service
public class ArticleLifecycleService {
    private final JdbcTemplate jdbc;

    public ArticleLifecycleService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional
    public void archive(Long variantId, String reason) {
        if (reason == null || reason.isBlank() || reason.trim().length() > 255)
            throw ApiException.badRequest("ARCHIVE_REASON", "Enter a reason of up to 255 characters.");
        lockVariant(variantId);
        BigDecimal onHand = jdbc.queryForObject(
                "select coalesce(sum(qty_on_hand),0) from inventory_stock where variant_id=?", BigDecimal.class, variantId);
        if (onHand != null && onHand.signum() > 0)
            throw ApiException.conflict("ARTICLE_HAS_STOCK", "Adjust the physical stock to zero before archiving.",
                    Map.of("qtyOnHand", onHand));
        jdbc.update("update product_variant set status='ARCHIVED', awaiting_restock=false, archived_at=now(), "
                        + "archive_reason=?, archived_by=? where id=?",
                reason.trim(), actor(), variantId);
    }

    @Transactional
    public void setAwaitingRestock(Long variantId, boolean awaiting) {
        lockVariant(variantId);
        jdbc.update("update product_variant set awaiting_restock=?, "
                        + "status=case when ? then 'ACTIVE' else status end, "
                        + "archived_at=case when ? then null else archived_at end, "
                        + "archive_reason=case when ? then null else archive_reason end, "
                        + "archived_by=case when ? then null else archived_by end where id=?",
                awaiting, awaiting, awaiting, awaiting, awaiting, variantId);
    }

    @Transactional
    public void restore(Long variantId) {
        lockVariant(variantId);
        jdbc.update("update product_variant set status='ACTIVE', archived_at=null, archive_reason=null, "
                + "archived_by=null, awaiting_restock=true where id=?", variantId);
    }

    @Scheduled(initialDelay = 60000, fixedDelay = 3600000)
    @Transactional
    public void archiveSoldOut() {
        jdbc.update("update product_variant v set status='ARCHIVED', archived_at=now(), "
                + "archive_reason='Sold out for 15 days', archived_by='AUTO' "
                + "where v.status='ACTIVE' and v.awaiting_restock=false "
                + "and v.zero_since <= now() - interval '15 days' "
                + "and not exists (select 1 from inventory_stock s where s.variant_id=v.id and s.qty_on_hand > 0)");
    }

    private void lockVariant(Long id) {
        var rows = jdbc.query("select id from product_variant where id=? for update", (rs, n) -> rs.getLong(1), id);
        if (rows.isEmpty()) throw ApiException.notFound("Article");
    }

    private String actor() {
        return ((Jwt) SecurityContextHolder.getContext().getAuthentication().getPrincipal()).getSubject();
    }
}
