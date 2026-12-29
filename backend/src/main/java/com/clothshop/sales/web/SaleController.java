package com.clothshop.sales.web;

import com.clothshop.sales.dto.SaleDtos.Bill;
import com.clothshop.sales.dto.SaleDtos.BillPriceEditRequest;
import com.clothshop.sales.dto.SaleDtos.CartArticle;
import com.clothshop.sales.dto.SaleDtos.CheckoutRequest;
import com.clothshop.sales.dto.SaleDtos.DaySummary;
import com.clothshop.sales.dto.SaleDtos.PriceCheckRequest;
import com.clothshop.sales.dto.SaleDtos.SalesImportRequest;
import com.clothshop.sales.dto.SaleDtos.SalesImportResponse;
import com.clothshop.sales.dto.SaleDtos.ReturnRequest;
import com.clothshop.sales.dto.SaleDtos.ReturnResult;
import com.clothshop.sales.dto.SaleDtos.ReturnableBill;
import com.clothshop.sales.dto.SaleDtos.WhatsAppConfirmationRequest;
import com.clothshop.sales.service.SaleReturnService;
import com.clothshop.sales.service.SaleService;
import com.clothshop.platform.service.IdempotencyService;
import com.clothshop.platform.repository.StaffRepository;
import com.clothshop.common.ApiException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.http.HttpStatus;
import jakarta.validation.Valid;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import com.clothshop.sales.dto.SaleDtos.BillSummary;

import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/v1/sales")
@Tag(name = "Sales", description = "Cart price checks, checkout, bills, and daily summary")
public class SaleController {

    private final SaleService sales;
    private final IdempotencyService idempotency;
    private final SaleReturnService saleReturns;
    private final StaffRepository staff;

    public SaleController(SaleService sales, IdempotencyService idempotency, SaleReturnService saleReturns, StaffRepository staff) {
        this.sales = sales;
        this.idempotency = idempotency;
        this.saleReturns = saleReturns;
        this.staff = staff;
    }

    private boolean cashier(Jwt jwt, Long staffId) {
        var actor = staff.findByAuthSubjectAndActiveTrue(jwt.getSubject()).orElseThrow(() ->
                new ApiException(HttpStatus.FORBIDDEN, "STAFF_REQUIRED", "Sign in with an active staff account."));
        boolean cashier = "CASHIER".equals(actor.getRole());
        if (cashier && !actor.getId().equals(staffId)) throw new ApiException(HttpStatus.FORBIDDEN, "STAFF_MISMATCH", "Record sales under your own staff account.");
        return cashier;
    }

    @GetMapping
    public Page<BillSummary> bills(@RequestParam(defaultValue = "") String q,
                                   @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                   @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                   @RequestParam(defaultValue = "0") int page,
                                   @RequestParam(defaultValue = "50") int size) {
        return sales.bills(q, PageRequest.of(Math.max(page, 0), Math.min(Math.max(size, 1), 100),
                Sort.by(Sort.Direction.DESC, "createdAt")), from, to);
    }

    @PostMapping("/existing-bill-numbers")
    public List<String> existingBillNumbers(@RequestBody List<String> billNumbers) {
        return sales.existingBillNumbers(billNumbers);
    }

    @PostMapping("/import-batch")
    public SalesImportResponse importBatch(@Valid @RequestBody SalesImportRequest request,
                                           @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return idempotency.replay(key, SalesImportResponse.class).orElseGet(() -> {
            SalesImportResponse response = sales.importBills(request);
            idempotency.remember(key, "POST /api/v1/sales/import-batch", response);
            return response;
        });
    }

    @PostMapping("/{id}/returns")
    public ReturnResult processReturn(@PathVariable Long id, @Valid @RequestBody ReturnRequest request,
                                      @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                      @AuthenticationPrincipal Jwt jwt) {
        cashier(jwt, request.staffId());
        return idempotency.execute(key, "POST /api/v1/sales/" + id + "/returns", request, ReturnResult.class,
                () -> saleReturns.process(id, request));
    }

    @GetMapping("/{id}/returnable")
    public ReturnableBill returnable(@PathVariable Long id) { return saleReturns.returnable(id); }

    @PostMapping("/{id}/whatsapp-confirm")
    public Bill confirmWhatsApp(@PathVariable Long id, @Valid @RequestBody WhatsAppConfirmationRequest request) {
        if (!request.sent()) throw com.clothshop.common.ApiException.badRequest("CONFIRMATION_REQUIRED", "Confirm only after sending the message in WhatsApp.");
        return sales.confirmWhatsAppSent(id);
    }

    /** What the cart re-asks before a price is agreed: current price, cost and stock. */
    @PostMapping("/price-check")
    public List<CartArticle> priceCheck(@Valid @RequestBody PriceCheckRequest request) {
        return sales.priceCheck(request.variantIds());
    }

    /**
     * Ring up the cart. A replayed Idempotency-Key returns the bill that was already
     * written instead of selling the same goods twice — the counter is exactly where a
     * button gets pressed again because nothing seemed to happen.
     */
    @PostMapping
    public Bill checkout(@Valid @RequestBody CheckoutRequest request,
                         @RequestHeader(value = "Idempotency-Key", required = false) String key,
                         @AuthenticationPrincipal Jwt jwt) {
        if (cashier(jwt, request.staffId()) && (request.billNo() != null || request.createdAt() != null
                || Boolean.FALSE.equals(request.affectInventory()) || request.lines().stream().anyMatch(line -> line.historicalUnitCost() != null))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "HISTORICAL_SALE_FORBIDDEN", "Historical imports require owner access.");
        }
        return idempotency.execute(key, "POST /api/v1/sales", request, Bill.class, () -> sales.checkout(request));
    }

    /** One bill, for reprinting or for looking up what a customer was charged. */
    @GetMapping("/{id}")
    public Bill bill(@PathVariable Long id) {
        return sales.bill(id);
    }

    @PutMapping("/{id}/prices")
    public Bill updateBillPrices(@PathVariable Long id, @Valid @RequestBody BillPriceEditRequest request) {
        return sales.updateBillPrices(id, request);
    }

    /** How the day is going. Defaults to today in the shop's own time zone. */
    @GetMapping("/day")
    public DaySummary day(@RequestParam(required = false)
                          @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return sales.day(date);
    }
}
