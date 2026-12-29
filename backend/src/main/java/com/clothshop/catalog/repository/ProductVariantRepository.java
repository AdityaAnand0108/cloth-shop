package com.clothshop.catalog.repository;

import com.clothshop.catalog.domain.ProductVariant;
import com.clothshop.catalog.dto.ArticleDtos.ArticleSummaryRow;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ProductVariantRepository extends JpaRepository<ProductVariant, Long> {

    Optional<ProductVariant> findByArticleCode(String articleCode);
    Optional<ProductVariant> findByProductIdAndColourIdAndSizeId(Long productId, Long colourId, Long sizeId);

    @Query("""
            select v from ProductVariant v join fetch v.product p
              join fetch p.articleType join fetch p.brand join fetch p.material
              join fetch v.colour join fetch v.size
            where v.articleCode in :codes or (p.articleType.id = :typeId and p.brand.id = :brandId
              and p.material.id = :materialId and v.colour.id in :colours and v.size.id in :sizes)
            """)
    List<ProductVariant> findPreviewCandidates(@Param("codes") Collection<String> codes,
            @Param("typeId") Long typeId, @Param("brandId") Long brandId, @Param("materialId") Long materialId,
            @Param("colours") Collection<Long> colours, @Param("sizes") Collection<Long> sizes);

    /** The detail screen, with every lookup it displays pulled in one round trip. */
    @Query("""
            select v from ProductVariant v
              join fetch v.product p
              join fetch p.articleType
              join fetch p.brand
              join fetch p.material
              join fetch v.colour
              join fetch v.size
            where v.id = :id
            """)
    Optional<ProductVariant> findDetailById(@Param("id") Long id);

    /**
     * Every other colour and size of the same style. This is what you offer when the
     * customer wants this shirt but not in this size — so it is ordered the way a rack
     * is, by size then colour, not alphabetically.
     */
    @Query("""
            select v from ProductVariant v
              join fetch v.colour
              join fetch v.size
            where v.product.id = :productId and v.id <> :excludeVariantId
            order by v.size.sortOrder, v.colour.sortOrder
            """)
    List<ProductVariant> findSiblings(@Param("productId") Long productId,
                                      @Param("excludeVariantId") Long excludeVariantId);

    /**
     * The articles behind a cart, with everything a bill line has to print. One query
     * for the whole cart: the counter should not pay a round trip per garment while a
     * customer stands there.
     */
    @Query("""
            select v from ProductVariant v
              join fetch v.product p
              join fetch v.colour
              join fetch v.size
            where v.id in :ids
            """)
    List<ProductVariant> findAllForSale(@Param("ids") Collection<Long> ids);

}
