package com.clothshop.catalog.domain;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.DynamicUpdate;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * The thing you actually stock: a style in one colour and one size.
 * Carries the article code, the prices, and (via inventory) the count.
 */
@Entity
@Table(name = "product_variant")
@Getter
@Setter
@DynamicUpdate
public class ProductVariant {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "product_id", nullable = false)
    private Product product;

    /**
     * Generated ONCE from the five lookups and then frozen.
     * Never recomputed — by the time anyone renames a brand, tags are already
     * hanging on garments in the shop.
     */
    @Column(name = "article_code", nullable = false, unique = true, updatable = false, length = 16)
    private String articleCode;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "colour_id", nullable = false)
    private Colour colour;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "size_id", nullable = false)
    private ClothingSize size;

    /** What the most recent lot cost. Informational - shows the trend, not the cost basis. */
    @Column(name = "last_buying_price", nullable = false, precision = 12, scale = 2)
    private BigDecimal lastBuyingPrice;

    /**
     * Weighted average cost of the stock on hand, recomputed on every stock-in.
     * Margin and stock-valuation reports use this, never {@link #lastBuyingPrice}.
     */
    @Column(name = "avg_cost", nullable = false, precision = 12, scale = 4)
    private BigDecimal avgCost;

    @Column(name = "selling_price", nullable = false, precision = 12, scale = 2)
    private BigDecimal sellingPrice;

    @Column(precision = 12, scale = 2)
    private BigDecimal mrp;

    @Column(name = "reorder_level", nullable = false, precision = 12, scale = 3)
    private BigDecimal reorderLevel = BigDecimal.ZERO;

    @Column(nullable = false, length = 16)
    private String status = "ACTIVE";

    @Column(name = "zero_since")
    private Instant zeroSince;

    @Column(name = "awaiting_restock", nullable = false)
    private boolean awaitingRestock;

    @Column(name = "archived_at")
    private Instant archivedAt;

    @Column(name = "archive_reason", length = 255)
    private String archiveReason;

    @Column(name = "archived_by", length = 128)
    private String archivedBy;

    @Version
    private Long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    @PreUpdate
    void touch() {
        this.updatedAt = Instant.now();
    }
}
