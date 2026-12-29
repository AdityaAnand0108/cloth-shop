package com.clothshop.catalog.service;

import com.clothshop.catalog.domain.*;
import com.clothshop.catalog.dto.ArticleDtos.*;
import com.clothshop.catalog.repository.*;
import com.clothshop.common.ApiException;
import com.clothshop.inventory.repository.StockLedgerRepository;
import com.clothshop.inventory.service.InventoryService;
import com.clothshop.platform.repository.StaffRepository;
import com.clothshop.platform.repository.WholesalerRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class ArticleEditTest {
    @Mock ArticleTypeRepository articleTypes;
    @Mock BrandRepository brands;
    @Mock MaterialRepository materials;
    @Mock ColourRepository colours;
    @Mock ClothingSizeRepository sizes;
    @Mock ProductRepository products;
    @Mock ProductVariantRepository variants;
    @Mock ArticleCodeGenerator codeGenerator;
    @Mock InventoryService inventory;
    @Mock StockLedgerRepository ledger;
    @Mock WholesalerRepository wholesalers;
    @Mock StaffRepository staff;
    @Mock JdbcTemplate jdbc;
    @InjectMocks ArticleService service;

    @AfterEach void clearSecurity() { SecurityContextHolder.clearContext(); }

    @Test void identityCorrectionKeepsPrintedCodeAndRecordsChanges() {
        Fixture f = fixture();
        var jwt = Jwt.withTokenValue("test").header("alg", "none").subject("owner-1").build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt));

        service.updateGroup(50L, new UpdateArticleGroupRequest("Correct shirt", 2L, 3L, 4L,
                "Entered wrong type", List.of(new EditableVariantUpdate(50L, 5L, 6L,
                        new BigDecimal("350.00"), BigDecimal.ZERO))));

        assertThat(f.product.getDisplayName()).isEqualTo("Correct shirt");
        assertThat(f.product.getArticleType().getId()).isEqualTo(2L);
        assertThat(f.variant.getArticleCode()).isEqualTo("OLDTAG");
        verify(jdbc, atLeastOnce()).update(startsWith("insert into article_change"), any(Object[].class));
    }

    @Test void identityCorrectionRequiresReasonBeforeWriting() {
        Fixture f = fixture();
        assertThatThrownBy(() -> service.updateGroup(50L, new UpdateArticleGroupRequest("Correct shirt", 2L, 3L, 4L,
                "", List.of(new EditableVariantUpdate(50L, 5L, 6L, new BigDecimal("300.00"), BigDecimal.ZERO)))))
                .isInstanceOf(ApiException.class).hasMessageContaining("reason");
        assertThat(f.product.getDisplayName()).isEqualTo("Original shirt");
        verifyNoInteractions(jdbc);
    }

    @Test void identityCorrectionCannotMergeIntoAnotherArticleGroup() {
        Fixture f = fixture();
        Product existing = new Product(); existing.setId(99L);
        when(products.findByArticleTypeIdAndBrandIdAndMaterialId(2L, 3L, 4L)).thenReturn(Optional.of(existing));
        assertThatThrownBy(() -> service.updateGroup(50L, new UpdateArticleGroupRequest("Correct shirt", 2L, 3L, 4L,
                "Wrong type", List.of(new EditableVariantUpdate(50L, 5L, 6L, new BigDecimal("300.00"), BigDecimal.ZERO)))))
                .isInstanceOf(ApiException.class).hasMessageContaining("already exists");
        assertThat(f.variant.getArticleCode()).isEqualTo("OLDTAG");
        verifyNoInteractions(jdbc);
    }

    @Test void batchPreviewUsesExistingCorrectedCodeAndOneStockLookup() {
        Fixture f = fixture();
        f.product.setArticleType(articleTypes.findById(2L).orElseThrow());
        when(codeGenerator.generate(any(), any(), any(), any(), any())).thenReturn("NEWCODE");
        when(variants.findPreviewCandidates(any(), eq(2L), eq(3L), eq(4L), any(), any())).thenReturn(List.of(f.variant));
        var location = new com.clothshop.inventory.domain.Location(); location.setId(1L);
        when(inventory.defaultLocation()).thenReturn(location);
        when(inventory.onHandByVariantAtLocation(List.of(50L), 1L)).thenReturn(java.util.Map.of(50L, BigDecimal.TEN));
        var result = service.previewBatch(List.of(new PreviewRequest(2L, 3L, 4L, 5L, 6L)));
        assertThat(result).hasSize(1);
        assertThat(result.getFirst().articleCode()).isEqualTo("OLDTAG");
        assertThat(result.getFirst().existing().qtyOnHand()).isEqualByComparingTo(BigDecimal.TEN);
        verify(inventory).onHandByVariantAtLocation(List.of(50L), 1L);
    }

    private Fixture fixture() {
        SizeGroup sizeGroup = new SizeGroup(); sizeGroup.setId(1L);
        ArticleType oldType = new ArticleType(); oldType.setId(1L); oldType.setName("Shirt"); oldType.setSizeGroup(sizeGroup);
        ArticleType newType = new ArticleType(); newType.setId(2L); newType.setName("T-shirt"); newType.setSizeGroup(sizeGroup);
        Brand brand = new Brand(); brand.setId(3L); brand.setName("Brand");
        Material material = new Material(); material.setId(4L); material.setName("Cotton");
        Colour colour = new Colour(); colour.setId(5L); colour.setName("Black");
        ClothingSize size = new ClothingSize(); size.setId(6L); size.setName("M"); size.setSizeGroup(sizeGroup);
        Product product = new Product(); product.setId(10L); product.setArticleType(oldType);
        product.setBrand(brand); product.setMaterial(material); product.setDisplayName("Original shirt");
        ProductVariant variant = new ProductVariant(); variant.setId(50L); variant.setProduct(product);
        variant.setArticleCode("OLDTAG"); variant.setColour(colour); variant.setSize(size);
        variant.setSellingPrice(new BigDecimal("300.00")); variant.setReorderLevel(BigDecimal.ZERO);
        when(variants.findDetailById(50L)).thenReturn(Optional.of(variant));
        when(variants.findSiblings(10L, 50L)).thenReturn(List.of());
        when(articleTypes.findById(2L)).thenReturn(Optional.of(newType));
        when(brands.findById(3L)).thenReturn(Optional.of(brand));
        when(materials.findById(4L)).thenReturn(Optional.of(material));
        when(sizes.findById(6L)).thenReturn(Optional.of(size));
        when(colours.existsById(5L)).thenReturn(true);
        when(products.findByArticleTypeIdAndBrandIdAndMaterialId(2L, 3L, 4L)).thenReturn(Optional.empty());
        when(colours.findById(5L)).thenReturn(Optional.of(colour));
        return new Fixture(product, variant);
    }

    private record Fixture(Product product, ProductVariant variant) {}
}
