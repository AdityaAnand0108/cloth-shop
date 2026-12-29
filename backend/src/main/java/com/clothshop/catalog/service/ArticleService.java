package com.clothshop.catalog.service;

import com.clothshop.catalog.domain.*;
import com.clothshop.catalog.dto.ArticleDtos.*;
import com.clothshop.catalog.repository.*;
import com.clothshop.common.ApiException;
import com.clothshop.inventory.domain.Location;
import com.clothshop.inventory.domain.MovementType;
import com.clothshop.inventory.domain.StockLedger;
import com.clothshop.inventory.repository.StockLedgerRepository;
import com.clothshop.inventory.service.InventoryService;
import com.clothshop.platform.domain.Wholesaler;
import com.clothshop.platform.repository.StaffRepository;
import com.clothshop.platform.repository.WholesalerRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.HashSet;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class ArticleService {

    private final ArticleTypeRepository articleTypes;
    private final BrandRepository brands;
    private final MaterialRepository materials;
    private final ColourRepository colours;
    private final ClothingSizeRepository sizes;
    private final ProductRepository products;
    private final ProductVariantRepository variants;
    private final ArticleCodeGenerator codeGenerator;
    private final InventoryService inventory;
    private final StockLedgerRepository ledger;
    private final WholesalerRepository wholesalers;
    private final StaffRepository staff;
    private final JdbcTemplate jdbc;
    private final ArticlePhotoService photos;

    public ArticleService(ArticleTypeRepository articleTypes, BrandRepository brands,
                          MaterialRepository materials, ColourRepository colours,
                          ClothingSizeRepository sizes, ProductRepository products,
                          ProductVariantRepository variants, ArticleCodeGenerator codeGenerator,
                          InventoryService inventory, StockLedgerRepository ledger,
                          WholesalerRepository wholesalers, StaffRepository staff, JdbcTemplate jdbc,
                          ArticlePhotoService photos) {
        this.articleTypes = articleTypes;
        this.brands = brands;
        this.materials = materials;
        this.colours = colours;
        this.sizes = sizes;
        this.products = products;
        this.variants = variants;
        this.codeGenerator = codeGenerator;
        this.inventory = inventory;
        this.ledger = ledger;
        this.wholesalers = wholesalers;
        this.staff = staff;
        this.jdbc = jdbc;
        this.photos = photos;
    }

    // ------------------------------------------------------------------
    // Preview - what the form calls as each dropdown is picked
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public PreviewResponse preview(PreviewRequest request) {
        Selection sel = resolve(request.articleTypeId(), request.brandId(), request.materialId(),
                request.colourId(), request.sizeId());
        String code = codeGenerator.generate(sel.type(), sel.brand(), sel.material(), sel.colour(), sel.size());

        return existingVariant(sel, code)
                .map(v -> new PreviewResponse(v.getArticleCode(), true, describe(v)))
                .orElseGet(() -> new PreviewResponse(code, false, null));
    }

    @Transactional(readOnly = true)
    public List<PreviewResponse> previewBatch(List<PreviewRequest> requests) {
        PreviewRequest first = requests.getFirst();
        if (requests.stream().anyMatch(row -> !row.articleTypeId().equals(first.articleTypeId())
                || !row.brandId().equals(first.brandId()) || !row.materialId().equals(first.materialId()))) {
            throw ApiException.badRequest("MIXED_PREVIEW_GROUP", "Choose a single product type, brand and material for each preview batch.");
        }
        List<Selection> selections = requests.stream().map(row -> resolve(row.articleTypeId(), row.brandId(),
                row.materialId(), row.colourId(), row.sizeId())).toList();
        List<String> codes = selections.stream().map(sel -> {
            requireSizeMatchesArticle(sel);
            return codeGenerator.generate(sel.type(), sel.brand(), sel.material(), sel.colour(), sel.size());
        }).toList();
        List<ProductVariant> candidates = variants.findPreviewCandidates(codes, first.articleTypeId(), first.brandId(),
                first.materialId(), requests.stream().map(PreviewRequest::colourId).distinct().toList(),
                requests.stream().map(PreviewRequest::sizeId).distinct().toList());
        Map<String, ProductVariant> byCode = candidates.stream().collect(Collectors.toMap(ProductVariant::getArticleCode, v -> v));
        Map<String, ProductVariant> byCombination = candidates.stream().filter(v ->
                v.getProduct().getArticleType().getId().equals(first.articleTypeId()) && v.getProduct().getBrand().getId().equals(first.brandId())
                && v.getProduct().getMaterial().getId().equals(first.materialId())).collect(Collectors.toMap(
                        v -> v.getColour().getId() + ":" + v.getSize().getId(), v -> v));
        Map<Long, BigDecimal> stock = inventory.onHandByVariantAtLocation(candidates.stream().map(ProductVariant::getId).toList(), inventory.defaultLocation().getId());
        List<PreviewResponse> result = new java.util.ArrayList<>();
        for (int i = 0; i < requests.size(); i++) {
            PreviewRequest row = requests.get(i);
            String code = codes.get(i);
            ProductVariant variant = byCombination.get(row.colourId() + ":" + row.sizeId());
            if (variant == null && byCode.containsKey(code)) {
                throw ApiException.conflict("ARTICLE_CODE_RESERVED", "This code belongs to an existing article with corrected details. Use its existing code or choose a different combination.", Map.of("articleCode", code));
            }
            result.add(variant == null ? new PreviewResponse(code, false, null) : new PreviewResponse(variant.getArticleCode(), true,
                    describe(variant, stock.getOrDefault(variant.getId(), BigDecimal.ZERO))));
        }
        return result;
    }

    // ------------------------------------------------------------------
    // Add - the whole point of the module
    // ------------------------------------------------------------------

    /**
     * Create the article, or add stock to the one that already exists. Never both,
     * and never a duplicate.
     *
     * <p>The client tells us which case it expects in {@code mode}, based on the preview
     * it already ran. If reality disagrees - someone else added the same article in the
     * meantime, or the form was left open for an hour - we refuse with 409 and hand back
     * the current state, so the UI can ask the user instead of guessing.
     */
    @Transactional
    public AddArticleResponse add(AddArticleRequest request) {
        Selection sel = resolve(request.articleTypeId(), request.brandId(), request.materialId(),
                request.colourId(), request.sizeId());

        requireSizeMatchesArticle(sel);

        // Both are checked before anything is written: a stock movement that cannot say
        // where it came from or who entered it is worth less than no movement at all.
        Wholesaler wholesaler = wholesalers.findById(request.wholesalerId())
                .orElseThrow(() -> ApiException.notFound("Wholesaler"));
        String user = staff.findById(request.staffId())
                .orElseThrow(() -> ApiException.notFound("Staff member"))
                .getName();

        String code = codeGenerator.generate(sel.type(), sel.brand(), sel.material(), sel.colour(), sel.size());
        Optional<ProductVariant> existing = existingVariant(sel, code);
        Location location = inventory.defaultLocation();

        if (existing.isPresent() && request.mode() == AddMode.CREATE) {
            throw ApiException.conflict("ARTICLE_EXISTS",
                    "Article " + code + " already exists. Add stock to it instead of creating a duplicate.",
                    Map.of("articleCode", code, "existing", describe(existing.get())));
        }
        if (existing.isEmpty() && request.mode() == AddMode.ADD_STOCK) {
            throw ApiException.conflict("ARTICLE_MISSING",
                    "Article " + code + " no longer exists. Reload the form and try again.",
                    Map.of("articleCode", code));
        }

        return existing.isPresent()
                ? addStock(existing.get(), request, location, wholesaler, user)
                : createArticle(sel, code, request, location, wholesaler, user);
    }

    /** Add several size variants from one purchase, atomically. */
    @Transactional
    public AddArticleBatchResponse addBatch(AddArticleBatchRequest request) {
        Set<String> seenVariants = new HashSet<>();
        List<Selection> selections = request.sizes().stream().map(line -> {
            String variantKey = line.colourId() + ":" + line.sizeId();
            if (!seenVariants.add(variantKey)) {
                throw ApiException.badRequest("DUPLICATE_VARIANT", "Each colour and size combination can be entered only once");
            }
            Selection selection = resolve(request.articleTypeId(), request.brandId(),
                    request.materialId(), line.colourId(), line.sizeId());
            requireSizeMatchesArticle(selection);
            return selection;
        }).toList();

        // Check every selected size before writing any stock, so a stale duplicate preview
        // cannot leave only part of a size run added.
        for (int i = 0; i < request.sizes().size(); i++) {
            AddArticleBatchLine line = request.sizes().get(i);
            Selection selection = selections.get(i);
            String code = codeGenerator.generate(selection.type(), selection.brand(),
                    selection.material(), selection.colour(), selection.size());
            Optional<ProductVariant> existing = existingVariant(selection, code);
            if (existing.isPresent() && line.mode() == AddMode.CREATE) {
                throw ApiException.conflict("ARTICLE_EXISTS",
                        "Article " + code + " already exists. Review the selected sizes and try again.",
                        Map.of("articleCode", code, "existing", describe(existing.get())));
            }
            if (existing.isEmpty() && line.mode() == AddMode.ADD_STOCK) {
                throw ApiException.conflict("ARTICLE_MISSING",
                        "Article " + code + " no longer exists. Review the selected sizes and try again.",
                        Map.of("articleCode", code));
            }
        }

        List<AddArticleResponse> added = new java.util.ArrayList<>();
        for (AddArticleBatchLine line : request.sizes()) {
            added.add(add(new AddArticleRequest(
                    request.articleTypeId(), request.brandId(), request.materialId(), line.colourId(),
                    line.sizeId(), request.buyingPrice(), request.sellingPrice(), line.quantity(),
                    request.wholesalerId(), request.staffId(), line.mode(),
                    line.updateSellingPrice(), request.note(), request.purchaseReference(), request.reorderLevel())));
        }
        return new AddArticleBatchResponse(added);
    }

    /** Receive a mixed supplier delivery as one atomic inventory transaction. */
    @Transactional
    public InventoryReceiptResponse receive(InventoryReceiptRequest request) {
        String reference = request.reference() == null || request.reference().isBlank()
                ? null : request.reference().trim();
        List<AddArticleResponse> added = new java.util.ArrayList<>();
        Set<String> seenCodes = new HashSet<>();
        for (InventoryReceiptLine line : request.items()) {
            Selection sel;
            if (line.variantId() != null) {
                ProductVariant existing = variants.findDetailById(line.variantId())
                        .orElseThrow(() -> ApiException.notFound("Article " + line.variantId()));
                sel = new Selection(existing.getProduct().getArticleType(), existing.getProduct().getBrand(),
                        existing.getProduct().getMaterial(), existing.getColour(), existing.getSize());
            } else {
                if (line.articleTypeId() == null || line.brandId() == null || line.materialId() == null
                        || line.colourId() == null || line.sizeId() == null) {
                    throw ApiException.badRequest("MISSING_ARTICLE", "Choose an existing article or complete all article attributes.");
                }
                sel = resolve(line.articleTypeId(), line.brandId(), line.materialId(), line.colourId(), line.sizeId());
                requireSizeMatchesArticle(sel);
            }
            String code = codeGenerator.generate(sel.type(), sel.brand(), sel.material(), sel.colour(), sel.size());
            if (!seenCodes.add(code)) {
                throw ApiException.badRequest("DUPLICATE_VARIANT", "The receipt contains the same article more than once: " + code);
            }
            AddMode mode = existingVariant(sel, code).isPresent() ? AddMode.ADD_STOCK : AddMode.CREATE;
            String purchaseReference = line.purchaseReference() == null || line.purchaseReference().isBlank()
                    ? reference : line.purchaseReference().trim();
            added.add(add(new AddArticleRequest(sel.type().getId(), sel.brand().getId(), sel.material().getId(),
                    sel.colour().getId(), sel.size().getId(), line.buyingPrice(), line.sellingPrice(),
                    line.quantity(), line.wholesalerId() == null ? request.wholesalerId() : line.wholesalerId(),
                    line.staffId() == null ? request.staffId() : line.staffId(), mode,
                    line.updateSellingPrice(), line.note() == null ? request.note() : line.note(),
                    purchaseReference, line.reorderLevel())));
        }
        return new InventoryReceiptResponse(reference, added);
    }

    @Transactional
    public BigDecimal setReorderLevel(Long variantId, BigDecimal reorderLevel) {
        ProductVariant variant = variants.findById(variantId)
                .orElseThrow(() -> ApiException.notFound("Article"));
        variant.setReorderLevel(reorderLevel);
        variants.save(variant);
        return variant.getReorderLevel();
    }

    @Transactional(readOnly = true)
    public ArticleGroup editGroup(Long variantId) {
        ProductVariant current = variants.findDetailById(variantId)
                .orElseThrow(() -> ApiException.notFound("Article"));
        List<ProductVariant> group = new java.util.ArrayList<>();
        group.add(current);
        group.addAll(variants.findSiblings(current.getProduct().getId(), current.getId()));
        Map<Long, BigDecimal> stock = inventory.onHandByVariant(group.stream().map(ProductVariant::getId).toList());
        List<EditableVariant> rows = group.stream().map(v -> new EditableVariant(v.getId(), v.getArticleCode(),
                v.getColour().getId(), v.getColour().getName(), v.getColour().getHex(),
                v.getSize().getId(), v.getSize().getName(), v.getAvgCost(),
                v.getSellingPrice(), v.getReorderLevel(), stock.getOrDefault(v.getId(), BigDecimal.ZERO))).toList();
        Product p = current.getProduct();
        boolean hasSales = jdbc.queryForObject("select exists(select 1 from sale_line sl join product_variant pv on pv.id=sl.variant_id where pv.product_id=?)", Boolean.class, p.getId());
        List<ArticleChange> history = jdbc.query("select ac.id, ac.variant_id, ac.field_name, ac.old_value, ac.new_value, ac.reason, " +
                        "coalesce(s.name, ac.auth_subject) as changed_by, ac.changed_at from article_change ac " +
                        "left join staff s on s.auth_subject=ac.auth_subject where ac.product_id=? order by ac.changed_at desc, ac.id desc limit 100",
                (rs, n) -> new ArticleChange(rs.getLong("id"), rs.getObject("variant_id", Long.class),
                        rs.getString("field_name"), rs.getString("old_value"), rs.getString("new_value"),
                        rs.getString("reason"), rs.getString("changed_by"), rs.getTimestamp("changed_at").toInstant()), p.getId());
        return new ArticleGroup(p.getId(), p.getDisplayName(), p.getArticleType().getId(), p.getArticleType().getName(),
                p.getBrand().getId(), p.getBrand().getName(), p.getMaterial().getId(), p.getMaterial().getName(),
                hasSales, rows, history);
    }

    @Transactional
    public void updateGroup(Long variantId, UpdateArticleGroupRequest request) {
        ProductVariant selected = variants.findDetailById(variantId).orElseThrow(() -> ApiException.notFound("Article"));
        Product product = selected.getProduct();
        List<ProductVariant> group = new java.util.ArrayList<>(variants.findSiblings(product.getId(), selected.getId()));
        group.add(selected);
        Map<Long, ProductVariant> byId = group.stream().collect(Collectors.toMap(ProductVariant::getId, v -> v));
        Set<Long> expected = byId.keySet();
        Set<Long> seen = new HashSet<>();
        Set<String> combinations = new HashSet<>();
        Map<String, Long> currentCombinations = group.stream().collect(Collectors.toMap(
                v -> v.getColour().getId() + ":" + v.getSize().getId(), ProductVariant::getId));
        ArticleType type = articleTypes.findById(request.articleTypeId()).orElseThrow(() -> ApiException.notFound("Article type"));
        Brand brand = brands.findById(request.brandId()).orElseThrow(() -> ApiException.notFound("Brand"));
        Material material = materials.findById(request.materialId()).orElseThrow(() -> ApiException.notFound("Material"));
        products.findByArticleTypeIdAndBrandIdAndMaterialId(type.getId(), brand.getId(), material.getId())
                .filter(other -> !other.getId().equals(product.getId())).ifPresent(other -> {
                    throw ApiException.conflict("ARTICLE_GROUP_EXISTS", "An article with this type, brand and material already exists.", Map.of("productId", other.getId()));
                });
        String name = request.displayName().trim();
        if (name.isBlank()) throw ApiException.badRequest("ARTICLE_NAME_REQUIRED", "Enter an article name.");
        boolean identityChanged = !product.getArticleType().getId().equals(type.getId())
                || !product.getBrand().getId().equals(brand.getId()) || !product.getMaterial().getId().equals(material.getId());
        for (EditableVariantUpdate row : request.variants()) {
            ProductVariant variant = byId.get(row.variantId());
            if (variant == null) throw ApiException.badRequest("WRONG_PRODUCT", "All variants must belong to the selected article group.");
            ClothingSize size = sizes.findById(row.sizeId()).orElseThrow(() -> ApiException.notFound("Size"));
            if (!size.getSizeGroup().getId().equals(type.getSizeGroup().getId()))
                throw ApiException.badRequest("SIZE_GROUP_MISMATCH", "Size " + size.getName() + " is not valid for " + type.getName());
            if (!colours.existsById(row.colourId())) throw ApiException.notFound("Colour");
            String combination = row.colourId() + ":" + row.sizeId();
            if (!combinations.add(combination))
                throw ApiException.badRequest("DUPLICATE_VARIANT", "Two variants cannot have the same colour and size.");
            Long occupiedBy = currentCombinations.get(combination);
            if (occupiedBy != null && !occupiedBy.equals(row.variantId()))
                throw ApiException.conflict("VARIANT_COMBINATION_OCCUPIED", "That colour and size already belongs to another article code. Choose a free combination.", Map.of("variantId", occupiedBy));
            if (!variant.getColour().getId().equals(row.colourId()) || !variant.getSize().getId().equals(row.sizeId())) identityChanged = true;
            if (!seen.add(row.variantId())) throw ApiException.badRequest("DUPLICATE_VARIANT", "A variant appears more than once.");
        }
        if (!seen.equals(expected)) throw ApiException.badRequest("INCOMPLETE_PRODUCT_GROUP", "Submit every size and colour in this article group.");
        String reason = request.reason() == null ? "" : request.reason().trim();
        if (identityChanged && reason.isBlank()) throw ApiException.badRequest("REASON_REQUIRED", "Enter a reason for the identity correction.");
        String actor = ((Jwt) SecurityContextHolder.getContext().getAuthentication().getPrincipal()).getSubject();
        recordChange(product.getId(), null, "displayName", product.getDisplayName(), name, reason, actor);
        recordChange(product.getId(), null, "articleType", product.getArticleType().getName(), type.getName(), reason, actor);
        recordChange(product.getId(), null, "brand", product.getBrand().getName(), brand.getName(), reason, actor);
        recordChange(product.getId(), null, "material", product.getMaterial().getName(), material.getName(), reason, actor);
        product.setDisplayName(name);
        product.setArticleType(type);
        product.setBrand(brand);
        product.setMaterial(material);
        products.save(product);
        for (EditableVariantUpdate row : request.variants()) {
            ProductVariant variant = byId.get(row.variantId());
            Colour colour = colours.findById(row.colourId()).orElseThrow(() -> ApiException.notFound("Colour"));
            ClothingSize size = sizes.findById(row.sizeId()).orElseThrow(() -> ApiException.notFound("Size"));
            recordChange(product.getId(), variant.getId(), "colour", variant.getColour().getName(), colour.getName(), reason, actor);
            recordChange(product.getId(), variant.getId(), "size", variant.getSize().getName(), size.getName(), reason, actor);
            if (variant.getSellingPrice().compareTo(row.sellingPrice()) != 0)
                recordChange(product.getId(), variant.getId(), "sellingPrice", variant.getSellingPrice().toPlainString(), row.sellingPrice().toPlainString(), reason, actor);
            if (variant.getReorderLevel().compareTo(row.reorderLevel()) != 0)
                recordChange(product.getId(), variant.getId(), "reorderLevel", variant.getReorderLevel().toPlainString(), row.reorderLevel().toPlainString(), reason, actor);
            variant.setColour(colour);
            variant.setSize(size);
            variant.setSellingPrice(row.sellingPrice());
            variant.setReorderLevel(row.reorderLevel());
            variants.save(variant);
        }
    }

    private void recordChange(Long productId, Long variantId, String field, String before, String after, String reason, String actor) {
        if (!Objects.equals(before, after)) jdbc.update("insert into article_change(product_id,variant_id,field_name,old_value,new_value,reason,auth_subject) values (?,?,?,?,?,?,?)",
                productId, variantId, field, before, after, reason.isBlank() ? null : reason, actor);
    }

    @Transactional
    public BigDecimal adjustStock(Long variantId, StockAdjustmentRequest request) {
        ProductVariant variant = variants.findById(variantId).orElseThrow(() -> ApiException.notFound("Article"));
        Location location = inventory.defaultLocation();
        BigDecimal before = inventory.onHand(variantId, location.getId());
        BigDecimal delta = request.quantityOnHand().subtract(before);
        if (delta.signum() != 0) inventory.post(variantId, location.getId(), MovementType.ADJUSTMENT,
                delta, null, null, "ADJUSTMENT", null, request.reason().trim(), null);
        return request.quantityOnHand();
    }

    @Transactional
    public OwnerUseResponse recordOwnerUse(Long variantId, OwnerUseRequest request) {
        ProductVariant variant = variants.findById(variantId).orElseThrow(() -> ApiException.notFound("Article"));
        Location location = inventory.defaultLocation();
        BigDecimal unitCost = variant.getLastBuyingPrice();
        BigDecimal balance = inventory.post(variantId, location.getId(), MovementType.OWNER_USE_OUT,
                request.quantity().negate(), unitCost, null, "OWNER_USE", null,
                request.note() == null || request.note().isBlank() ? "Taken for shop owner use by " + request.owner() : request.note().trim(), request.owner());
        return new OwnerUseResponse(balance, unitCost, unitCost.multiply(request.quantity()));
    }

    private AddArticleResponse createArticle(Selection sel, String code, AddArticleRequest request,
                                             Location location, Wholesaler wholesaler, String user) {
        // The form never mentions "product" - find or create it behind the scenes, so
        // reports can group every colour and size of the same style together.
        Product product = products
                .findByArticleTypeIdAndBrandIdAndMaterialId(
                        sel.type().getId(), sel.brand().getId(), sel.material().getId())
                .orElseGet(() -> {
                    Product fresh = new Product();
                    fresh.setArticleType(sel.type());
                    fresh.setBrand(sel.brand());
                    fresh.setMaterial(sel.material());
                    fresh.setDisplayName(sel.brand().getName() + " " + sel.material().getName()
                            + " " + sel.type().getName());
                    return products.save(fresh);
                });

        ProductVariant variant = new ProductVariant();
        variant.setProduct(product);
        variant.setArticleCode(code);          // generated once, frozen from here on
        variant.setColour(sel.colour());
        variant.setSize(sel.size());
        variant.setLastBuyingPrice(request.buyingPrice());
        variant.setAvgCost(request.buyingPrice());   // first lot sets the average
        variant.setSellingPrice(request.sellingPrice());
        if (request.reorderLevel() != null) variant.setReorderLevel(request.reorderLevel());
        variants.saveAndFlush(variant);

        BigDecimal balance = inventory.post(variant.getId(), location.getId(),
                MovementType.OPENING_STOCK, request.quantity(), request.buyingPrice(),
                wholesaler.getId(), request.purchaseReference() == null ? "ARTICLE" : "PURCHASE",
                request.purchaseReference() == null ? code : request.purchaseReference(), request.note(), user);

        return new AddArticleResponse("CREATED", variant.getId(), code, product.getDisplayName(),
                balance, variant.getAvgCost(), variant.getLastBuyingPrice(),
                variant.getSellingPrice(), false);
    }

    private AddArticleResponse addStock(ProductVariant variant, AddArticleRequest request,
                                        Location location, Wholesaler wholesaler, String user) {

        BigDecimal onHandBefore = inventory.onHand(variant.getId(), location.getId());

        // The cost is not a choice - you paid what you paid. Blend the new lot into the
        // average so the margin report stays honest, instead of pretending every piece
        // on the shelf cost whatever the last one did.
        variant.setAvgCost(Costing.weightedAverage(
                onHandBefore, variant.getAvgCost(), request.quantity(), request.buyingPrice()));
        variant.setLastBuyingPrice(request.buyingPrice());
        if (request.reorderLevel() != null) variant.setReorderLevel(request.reorderLevel());

        // The shelf price IS a choice, and the only one here.
        boolean sellingPriceChanged = false;
        if (request.updateSellingPrice()
                && request.sellingPrice().compareTo(variant.getSellingPrice()) != 0) {
            variant.setSellingPrice(request.sellingPrice());
            sellingPriceChanged = true;
        }
        variants.saveAndFlush(variant);

        // unit_cost records what THIS lot actually cost, so the averaging stays reversible.
        BigDecimal balance = inventory.post(variant.getId(), location.getId(),
                MovementType.PURCHASE_IN, request.quantity(), request.buyingPrice(),
                wholesaler.getId(), request.purchaseReference() == null ? "ARTICLE" : "PURCHASE",
                request.purchaseReference() == null ? variant.getArticleCode() : request.purchaseReference(),
                request.note(), user);

        return new AddArticleResponse("STOCK_ADDED", variant.getId(), variant.getArticleCode(),
                variant.getProduct().getDisplayName(), balance,
                variant.getAvgCost(), variant.getLastBuyingPrice(),
                variant.getSellingPrice(), sellingPriceChanged);
    }

    // ------------------------------------------------------------------
    // List
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public Page<ArticleListItem> list(ArticleFilter filter, Pageable pageable, String sort, boolean includePhotos) {
        return new ArticleSearchRepository(jdbc).list(filter, pageable, sort, includePhotos ? photos::searchUrl : key -> null);
    }

    @Transactional(readOnly = true)
    public ArticleSearchSummary summarize(ArticleFilter filter) {
        List<ArticleSummaryRow> rows = new ArticleSearchRepository(jdbc).summarize(filter);
        long matching = 0;
        long inStock = 0;
        BigDecimal units = BigDecimal.ZERO;
        for (ArticleSummaryRow row : rows) {
            matching += row.matching();
            inStock += row.inStock();
            units = units.add(row.units());
        }
        Map<String, ArticleColourSummary> coloursById = new java.util.LinkedHashMap<>();
        java.util.Set<String> sizes = new java.util.LinkedHashSet<>();
        for (ArticleSummaryRow row : rows) {
            sizes.add(row.size());
            coloursById.putIfAbsent(String.valueOf(row.colourId()),
                    new ArticleColourSummary(row.colourId(), row.colour(), row.colourHex()));
        }
        return new ArticleSearchSummary(matching, inStock, units,
                List.copyOf(sizes), List.copyOf(coloursById.values()));
    }

    // ------------------------------------------------------------------
    // Detail
    // ------------------------------------------------------------------

    /**
     * One article, told completely: what it cost, what it sells for, what is left, and
     * every movement that got it there — plus its other colours and sizes, because
     * "not in your size" is a sale you can still save.
     *
     * <p>The whole ledger for one article is read rather than aggregated in SQL. A
     * garment accumulates a few dozen movements in a year, the screen shows them anyway,
     * and one small query beats two plus a hand-written aggregate.
     */
    @Transactional(readOnly = true)
    public ArticleDetail detail(Long variantId) {
        ProductVariant v = variants.findDetailById(variantId)
                .orElseThrow(() -> ApiException.notFound("Article"));
        Product product = v.getProduct();
        Location location = inventory.defaultLocation();

        List<StockLedger> history = ledger.findByVariantIdOrderByCreatedAtDesc(variantId);

        BigDecimal totalIn = BigDecimal.ZERO;
        BigDecimal totalOut = BigDecimal.ZERO;
        Instant lastSaleAt = null;
        for (StockLedger row : history) {
            if (row.getQtyDelta().signum() > 0) {
                totalIn = totalIn.add(row.getQtyDelta());
            } else {
                totalOut = totalOut.add(row.getQtyDelta().negate());
            }
            // history is newest first, so the first sale seen is the latest one
            if (lastSaleAt == null && row.getMovementType() == MovementType.SALE_OUT) {
                lastSaleAt = row.getCreatedAt();
            }
        }

        return new ArticleDetail(
                v.getId(),
                v.getArticleCode(),
                product.getDisplayName(),
                product.getArticleType().getName(),
                product.getBrand().getName(),
                product.getMaterial().getName(),
                v.getColour().getName(),
                v.getColour().getHex(),
                v.getSize().getName(),
                product.getHsnCode(),
                v.getStatus(),
                v.getCreatedAt(),
                v.getZeroSince(),
                v.isAwaitingRestock(),
                v.getArchivedAt(),
                v.getArchiveReason(),
                photos.urlFor(v),
                v.getAvgCost(),
                v.getLastBuyingPrice(),
                v.getSellingPrice(),
                v.getMrp(),
                inventory.onHand(v.getId(), location.getId()),
                v.getReorderLevel(),
                totalIn,
                totalOut,
                history.isEmpty() ? null : history.get(history.size() - 1).getCreatedAt(),
                history.isEmpty() ? null : history.get(0).getCreatedAt(),
                lastSaleAt,
                toLedgerEntries(history),
                siblingsOf(v, location));
    }

    @Transactional(readOnly = true)
    public ArticleDetail detailByCode(String articleCode) {
        ProductVariant variant = variants.findByArticleCode(articleCode == null ? "" : articleCode.trim())
                .orElseThrow(() -> ApiException.notFound("Article code " + articleCode));
        return detail(variant.getId());
    }

    /** Supplier names are resolved in one lookup for the whole history, not one per row. */
    private List<LedgerEntry> toLedgerEntries(List<StockLedger> history) {
        List<Long> supplierIds = history.stream()
                .map(StockLedger::getWholesalerId)
                .filter(Objects::nonNull)
                .distinct()
                .toList();

        Map<Long, String> names = supplierIds.isEmpty()
                ? Map.of()
                : wholesalers.findAllById(supplierIds).stream()
                        .collect(Collectors.toMap(Wholesaler::getId, Wholesaler::getName));

        return history.stream()
                .map(row -> new LedgerEntry(
                        row.getId(),
                        row.getMovementType().name(),
                        row.getQtyDelta(),
                        row.getBalanceAfter(),
                        row.getUnitCost(),
                        row.getUnitPrice(),
                        row.getWholesalerId() == null ? null : names.get(row.getWholesalerId()),
                        "SALE".equals(row.getRefDocType()) ? row.getRefDocId() : null,
                        row.getNote(),
                        row.getCreatedBy(),
                        row.getCreatedAt()))
                .toList();
    }

    private List<SiblingVariant> siblingsOf(ProductVariant variant, Location location) {
        List<ProductVariant> others = variants.findSiblings(variant.getProduct().getId(), variant.getId());
        Map<Long, BigDecimal> stock = inventory.onHandByVariant(
                others.stream().map(ProductVariant::getId).toList());

        return others.stream()
                .map(s -> new SiblingVariant(
                        s.getId(),
                        s.getArticleCode(),
                        s.getColour().getName(),
                        s.getColour().getHex(),
                        s.getSize().getName(),
                        s.getSellingPrice(),
                        stock.getOrDefault(s.getId(), BigDecimal.ZERO)))
                .toList();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private record Selection(ArticleType type, Brand brand, Material material,
                             Colour colour, ClothingSize size) {
    }

    private Selection resolve(Long typeId, Long brandId, Long materialId, Long colourId, Long sizeId) {
        return new Selection(
                articleTypes.findById(typeId).orElseThrow(() -> ApiException.notFound("Article type")),
                brands.findById(brandId).orElseThrow(() -> ApiException.notFound("Brand")),
                materials.findById(materialId).orElseThrow(() -> ApiException.notFound("Material")),
                colours.findById(colourId).orElseThrow(() -> ApiException.notFound("Colour")),
                sizes.findById(sizeId).orElseThrow(() -> ApiException.notFound("Size")));
    }

    private Optional<ProductVariant> existingVariant(Selection sel, String generatedCode) {
        Optional<ProductVariant> byCombination = products.findByArticleTypeIdAndBrandIdAndMaterialId(
                sel.type().getId(), sel.brand().getId(), sel.material().getId())
                .flatMap(product -> variants.findByProductIdAndColourIdAndSizeId(
                        product.getId(), sel.colour().getId(), sel.size().getId()));
        if (byCombination.isPresent()) return byCombination;
        Optional<ProductVariant> byCode = variants.findByArticleCode(generatedCode);
        byCode.ifPresent(v -> {
            Product p = v.getProduct();
            if (!p.getArticleType().getId().equals(sel.type().getId())
                    || !p.getBrand().getId().equals(sel.brand().getId())
                    || !p.getMaterial().getId().equals(sel.material().getId())
                    || !v.getColour().getId().equals(sel.colour().getId())
                    || !v.getSize().getId().equals(sel.size().getId()))
                throw ApiException.conflict("ARTICLE_CODE_RESERVED", "This code belongs to an existing article with corrected details. Use its existing code or choose a different combination.", Map.of("articleCode", generatedCode));
        });
        return byCode;
    }

    /** A jean has no size M. Stops a mismatched pair reaching the code generator. */
    private void requireSizeMatchesArticle(Selection sel) {
        Long expected = sel.type().getSizeGroup().getId();
        Long actual = sel.size().getSizeGroup().getId();
        if (!expected.equals(actual)) {
            throw ApiException.badRequest("SIZE_GROUP_MISMATCH",
                    "Size " + sel.size().getName() + " is not valid for " + sel.type().getName());
        }
    }

    private ExistingArticle describe(ProductVariant v) {
        return describe(v, inventory.onHand(v.getId(), inventory.defaultLocation().getId()));
    }

    private ExistingArticle describe(ProductVariant v, BigDecimal quantity) {
        return new ExistingArticle(
                v.getId(),
                v.getArticleCode(),
                v.getProduct().getDisplayName(),
                v.getColour().getName(),
                v.getSize().getName(),
                v.getAvgCost(),
                v.getLastBuyingPrice(),
                v.getSellingPrice(),
                quantity);
    }
}
