package com.clothshop.catalog.repository;

import com.clothshop.catalog.dto.ArticleDtos.*;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.support.PageableExecutionUtils;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;

/** Shared catalogue predicates for the paginated projection and aggregate summary. */
public class ArticleSearchRepository {
    private static final String FROM = """
            from product_variant v
            join product p on p.id=v.product_id
            join article_type t on t.id=p.article_type_id
            join brand b on b.id=p.brand_id
            join material m on m.id=p.material_id
            join colour c on c.id=v.colour_id
            join clothing_size z on z.id=v.size_id
            left join article_photo ap on ap.product_id=v.product_id and ap.colour_id=v.colour_id
            left join lateral (select sum(qty_on_hand) as qty from inventory_stock where variant_id=v.id) st on true
            """;
    private static final String QTY = "coalesce(st.qty,0)";
    private static final String LAST_SALE = "(select max(l.created_at) from stock_ledger l where l.variant_id=v.id and l.movement_type='SALE_OUT')";
    private final NamedParameterJdbcTemplate jdbc;

    public ArticleSearchRepository(JdbcTemplate jdbc) { this.jdbc = new NamedParameterJdbcTemplate(jdbc); }
    private record Scope(String sql, MapSqlParameterSource params) {}

    private Scope scope(ArticleFilter f) {
        StringBuilder sql = new StringBuilder(FROM).append(" where v.status=:view");
        MapSqlParameterSource params = new MapSqlParameterSource("view", f.view());
        addFilter(sql, params, "p.article_type_id", "type", f.articleTypeId());
        addFilter(sql, params, "p.brand_id", "brand", f.brandId());
        addFilter(sql, params, "p.material_id", "material", f.materialId());
        addFilter(sql, params, "v.colour_id", "colour", f.colourId());
        addFilter(sql, params, "v.size_id", "size", f.sizeId());
        if (!f.q().isBlank()) {
            String[] tokens = f.q().split("\\s+");
            for (int i = 0; i < tokens.length; i++) {
                String parameter = "term" + i;
                String term = tokens[i].toUpperCase(Locale.ROOT);
                params.addValue(parameter, "%" + escape(term) + "%");
                params.addValue(parameter + "Prefix", escape(term) + "%");
                params.addValue(parameter + "Exact", term);
                sql.append(" and (v.article_code like :").append(parameter).append("Prefix escape '!' or upper(z.code)=:").append(parameter).append("Exact or upper(concat_ws(' ',p.display_name,t.name,b.name,m.name,c.name,z.name)) like :").append(parameter).append(" escape '!')");
            }
        }
        switch (f.stock()) {
            case "IN_STOCK" -> sql.append(" and ").append(QTY).append(" > 0");
            case "OUT_OF_STOCK" -> sql.append(" and ").append(QTY).append(" <= 0");
            case "LOW_STOCK" -> sql.append(" and ").append(QTY).append(" > 0 and v.reorder_level > 0 and ").append(QTY).append(" <= v.reorder_level");
            case "AWAITING_RESTOCK" -> sql.append(" and v.awaiting_restock and ").append(QTY).append(" <= 0");
            default -> { }
        }
        if ("MISSING".equals(f.photo())) sql.append(" and ap.object_key is null");
        return new Scope(sql.toString(), params);
    }
    private static void addFilter(StringBuilder sql, MapSqlParameterSource params, String column, String name, Long value) {
        if (value == null) return;
        sql.append(" and ").append(column).append("=:").append(name);
        params.addValue(name, value);
    }
    private static String escape(String value) { return value.replace("!", "!!").replace("%", "!%").replace("_", "!_"); }

    public Page<ArticleListItem> list(ArticleFilter filter, Pageable page, String sort, Function<String, String> signPhoto) {
        Scope scope = scope(filter);
        MapSqlParameterSource params = scope.params();
        params.addValue("limit", page.getPageSize()).addValue("offset", page.getOffset());
        params.addValue("exact", filter.q().toUpperCase(Locale.ROOT));
        params.addValue("prefix", escape(filter.q().toUpperCase(Locale.ROOT)) + "%");
        String order = switch (sort == null ? "" : sort) {
            case "STOCK_ASC" -> QTY + " asc";
            case "STOCK_DESC" -> QTY + " desc";
            case "PRICE_ASC" -> "v.selling_price asc";
            case "PRICE_DESC" -> "v.selling_price desc";
            case "OLDEST" -> "v.created_at asc";
            case "LAST_SOLD" -> "last_sale_at asc nulls first";
            case "CODE" -> "v.article_code asc";
            case "NEWEST" -> "v.id desc";
            default -> "case when v.article_code=:exact then 0 when v.article_code like :prefix escape '!' then 1 else 2 end";
        };
        Map<String, String> urls = new HashMap<>();
        List<ArticleListItem> rows = jdbc.query("""
                select v.id,v.article_code,p.display_name,t.name as article_type,b.name as brand,m.name as material,
                       c.name as colour,c.hex,z.name as size,v.avg_cost,v.last_buying_price,v.selling_price,
                       v.status,v.reorder_level,v.awaiting_restock,v.zero_since,v.archived_at,v.created_at,ap.object_key,
                """ + QTY + " as qty," + LAST_SALE + " as last_sale_at " + scope.sql() + " order by " + order + ",v.id desc limit :limit offset :offset", params,
                (rs, n) -> {
                    String key = rs.getString("object_key");
                    String url = key == null ? null : urls.computeIfAbsent(key, signPhoto);
                    return new ArticleListItem(rs.getLong("id"), rs.getString("article_code"), rs.getString("display_name"),
                            rs.getString("article_type"), rs.getString("brand"), rs.getString("material"), rs.getString("colour"),
                            rs.getString("hex"), rs.getString("size"), rs.getBigDecimal("avg_cost"), rs.getBigDecimal("last_buying_price"),
                            rs.getBigDecimal("selling_price"), rs.getBigDecimal("qty"), rs.getString("status"), url,
                            rs.getBigDecimal("reorder_level"), rs.getBoolean("awaiting_restock"), instant(rs,"zero_since"),
                            instant(rs,"archived_at"), instant(rs,"last_sale_at"), instant(rs,"created_at"));
                });
        return PageableExecutionUtils.getPage(rows, page, () -> jdbc.queryForObject("select count(*) " + scope.sql(), params, Long.class));
    }
    public List<ArticleSummaryRow> summarize(ArticleFilter filter) {
        Scope scope = scope(filter);
        return jdbc.query("select z.name as size,c.id,c.name as colour,c.hex,count(*) as matching, count(*) filter (where " + QTY
                        + " > 0) as in_stock,coalesce(sum(st.qty),0) as units " + scope.sql()
                        + " group by z.name,z.sort_order,c.id,c.name,c.hex,c.sort_order order by z.sort_order,c.sort_order", scope.params(),
                (rs,n) -> new ArticleSummaryRow(rs.getString("size"),rs.getLong("id"),rs.getString("colour"),rs.getString("hex"),
                        rs.getLong("matching"),rs.getLong("in_stock"),rs.getBigDecimal("units")));
    }
    private static Instant instant(ResultSet rs, String name) throws SQLException {
        var timestamp = rs.getTimestamp(name);
        return timestamp == null ? null : timestamp.toInstant();
    }
}
