package com.clothshop.catalog.web;

import com.clothshop.catalog.dto.ArticleDtos.AddArticleRequest;
import com.clothshop.catalog.dto.ArticleDtos.AddArticleResponse;
import com.clothshop.catalog.dto.ArticleDtos.AddArticleBatchRequest;
import com.clothshop.catalog.dto.ArticleDtos.AddArticleBatchResponse;
import com.clothshop.catalog.dto.ArticleDtos.ArticleDetail;
import com.clothshop.catalog.dto.ArticleDtos.ArticleFilter;
import com.clothshop.catalog.dto.ArticleDtos.ArticleListItem;
import com.clothshop.catalog.dto.ArticleDtos.ArticleSearchSummary;
import com.clothshop.catalog.dto.ArticleDtos.PreviewRequest;
import com.clothshop.catalog.dto.ArticleDtos.PreviewResponse;
import com.clothshop.catalog.dto.ArticleDtos.InventoryReceiptRequest;
import com.clothshop.catalog.dto.ArticleDtos.InventoryReceiptResponse;
import com.clothshop.catalog.dto.ArticleDtos.ReorderLevelRequest;
import com.clothshop.catalog.dto.ArticleDtos.ArticleGroup;
import com.clothshop.catalog.dto.ArticleDtos.UpdateArticleGroupRequest;
import com.clothshop.catalog.dto.ArticleDtos.StockAdjustmentRequest;
import com.clothshop.catalog.dto.ArticleDtos.StockAdjustmentResponse;
import com.clothshop.catalog.dto.ArticleDtos.OwnerUseRequest;
import com.clothshop.catalog.dto.ArticleDtos.OwnerUseResponse;
import com.clothshop.catalog.service.ArticleService;
import com.clothshop.catalog.service.ArticlePhotoService;
import com.clothshop.catalog.service.ArticleLifecycleService;
import com.clothshop.platform.service.IdempotencyService;
import jakarta.validation.Valid;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/articles")
@Tag(name = "Articles", description = "Inventory articles, search, and stock intake")
public class ArticleController {

    private final ArticleService articles;
    private final IdempotencyService idempotency;
    private final ArticlePhotoService photos;
    private final ArticleLifecycleService lifecycle;

    public ArticleController(ArticleService articles, IdempotencyService idempotency, ArticlePhotoService photos,
                             ArticleLifecycleService lifecycle) {
        this.articles = articles;
        this.idempotency = idempotency;
        this.photos = photos;
        this.lifecycle = lifecycle;
    }

    /** Live code preview under the form, plus the duplicate warning. */
    @PostMapping("/preview-code")
    public PreviewResponse preview(@Valid @RequestBody PreviewRequest request) {
        return articles.preview(request);
    }

    @PostMapping("/preview-batch")
    public java.util.List<PreviewResponse> previewBatch(@Valid @RequestBody com.clothshop.catalog.dto.ArticleDtos.BatchPreviewRequest request) {
        return articles.previewBatch(request.variants());
    }

    /**
     * Create the article or add stock to it. A replayed Idempotency-Key returns the
     * original answer instead of adding the quantity a second time.
     */
    @PostMapping
    public AddArticleResponse add(@Valid @RequestBody AddArticleRequest request,
                                  @RequestHeader(value = "Idempotency-Key", required = false) String key) {

        return idempotency.replay(key, AddArticleResponse.class).orElseGet(() -> {
            AddArticleResponse response = articles.add(request);
            idempotency.remember(key, "POST /api/v1/articles", response);
            return response;
        });
    }

    /** Add stock for several sizes from the same article purchase in one transaction. */
    @PostMapping("/batch")
    public AddArticleBatchResponse addBatch(@Valid @RequestBody AddArticleBatchRequest request,
                                            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return idempotency.execute(key, "POST /api/v1/articles/batch", request, AddArticleBatchResponse.class,
                () -> articles.addBatch(request));
    }

    @PostMapping("/receive")
    @ResponseStatus(HttpStatus.CREATED)
    public InventoryReceiptResponse receive(@Valid @RequestBody InventoryReceiptRequest request,
                                            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return idempotency.replay(key, InventoryReceiptResponse.class).orElseGet(() -> {
            InventoryReceiptResponse response = articles.receive(request);
            idempotency.remember(key, "POST /api/v1/articles/receive", response);
            return response;
        });
    }

    @PatchMapping("/{id}/reorder-level")
    public ReorderLevelRequest setReorderLevel(@PathVariable Long id,
                                               @Valid @RequestBody ReorderLevelRequest request) {
        articles.setReorderLevel(id, request.reorderLevel());
        return request;
    }

    @GetMapping("/{id}/edit-group")
    public ArticleGroup editGroup(@PathVariable Long id) { return articles.editGroup(id); }

    @PutMapping("/{id}/edit-group")
    public void updateGroup(@PathVariable Long id, @Valid @RequestBody UpdateArticleGroupRequest request) {
        articles.updateGroup(id, request);
    }

    @PostMapping("/{id}/adjustment")
    public StockAdjustmentResponse adjustStock(@PathVariable Long id, @Valid @RequestBody StockAdjustmentRequest request) {
        return new StockAdjustmentResponse(articles.adjustStock(id, request));
    }

    @PostMapping("/{id}/owner-use")
    public OwnerUseResponse recordOwnerUse(@PathVariable Long id, @Valid @RequestBody OwnerUseRequest request) {
        return articles.recordOwnerUse(id, request);
    }

    @PostMapping(value = "/{id}/photo", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ArticlePhotoService.PhotoResponse uploadPhoto(@PathVariable Long id, @RequestPart("file") MultipartFile file) {
        return photos.upload(id, file);
    }

    @DeleteMapping("/{id}/photo")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deletePhoto(@PathVariable Long id) { photos.remove(id); }

    public record ArchiveRequest(String reason) {}
    public record AwaitingRestockRequest(boolean awaiting) {}

    @PostMapping("/{id}/archive")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void archive(@PathVariable Long id, @RequestBody ArchiveRequest request) {
        lifecycle.archive(id, request.reason());
    }

    @PostMapping("/{id}/restore")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void restore(@PathVariable Long id) { lifecycle.restore(id); }

    @PatchMapping("/{id}/awaiting-restock")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void awaitingRestock(@PathVariable Long id, @RequestBody AwaitingRestockRequest request) {
        lifecycle.setAwaitingRestock(id, request.awaiting());
    }

    /** Everything known about one article, for deciding what to charge for it. */
    @GetMapping("/{id}")
    public ArticleDetail detail(@PathVariable Long id) {
        return articles.detail(id);
    }

    @GetMapping("/by-code/{code}")
    public ArticleDetail detailByCode(@PathVariable String code) { return articles.detailByCode(code); }

    /** Browse screen: free-text search plus any combination of the five dropdowns. */
    @GetMapping
    public Page<ArticleListItem> list(@RequestParam(required = false) String q,
                                      @RequestParam(required = false) Long articleTypeId,
                                      @RequestParam(required = false) Long brandId,
                                      @RequestParam(required = false) Long materialId,
                                      @RequestParam(required = false) Long colourId,
                                      @RequestParam(required = false) Long sizeId,
                                      @RequestParam(defaultValue = "ACTIVE") String view,
                                      @RequestParam(defaultValue = "ALL") String stock,
                                      @RequestParam(defaultValue = "ALL") String photo,
                                      @RequestParam(defaultValue = "RELEVANCE") String sort,
                                      @RequestParam(defaultValue = "true") boolean includePhotos,
                                      @RequestParam(defaultValue = "0") int page,
                                      @RequestParam(defaultValue = "25") int size) {

        ArticleFilter filter = new ArticleFilter(q, articleTypeId, brandId, materialId, colourId, sizeId, view, stock, photo);
        if (page < 0 || size < 1) throw com.clothshop.common.ApiException.badRequest("PAGINATION", "Invalid page or size.");
        return articles.list(filter, PageRequest.of(page, Math.min(size, 200)), sort, includePhotos);
    }

    @GetMapping("/summary")
    public ArticleSearchSummary summary(@RequestParam(required = false) String q,
                                        @RequestParam(required = false) Long articleTypeId,
                                        @RequestParam(required = false) Long brandId,
                                        @RequestParam(required = false) Long materialId,
                                        @RequestParam(required = false) Long colourId,
                                        @RequestParam(required = false) Long sizeId,
                                        @RequestParam(defaultValue = "ACTIVE") String view,
                                        @RequestParam(defaultValue = "ALL") String stock,
                                        @RequestParam(defaultValue = "ALL") String photo) {
        return articles.summarize(new ArticleFilter(q, articleTypeId, brandId, materialId, colourId, sizeId, view, stock, photo));
    }
}
