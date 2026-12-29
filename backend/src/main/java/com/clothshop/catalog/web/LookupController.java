package com.clothshop.catalog.web;

import com.clothshop.catalog.dto.ArticleDtos.CreateBrandRequest;
import com.clothshop.catalog.dto.ArticleDtos.CreateWholesalerRequest;
import com.clothshop.catalog.dto.ArticleDtos.LookupItem;
import com.clothshop.catalog.dto.ArticleDtos.LookupsResponse;
import com.clothshop.catalog.dto.ArticleDtos.WholesalerItem;
import com.clothshop.catalog.service.LookupService;
import com.clothshop.platform.repository.StaffRepository;
import com.clothshop.common.ApiException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import java.util.List;
import jakarta.validation.Valid;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "Lookups", description = "Dropdown data and store reference values")
public class LookupController {

    private final LookupService lookups;
    private final StaffRepository staff;

    public LookupController(LookupService lookups, StaffRepository staff) {
        this.lookups = lookups;
        this.staff = staff;
    }

    /** Everything the five dropdowns need, in one call. */
    @GetMapping("/lookups")
    public LookupsResponse lookups(@AuthenticationPrincipal Jwt jwt) {
        var actor = staff.findByAuthSubjectAndActiveTrue(jwt.getSubject()).orElseThrow(() -> ApiException.notFound("Staff member"));
        var all = lookups.all();
        if ("OWNER".equals(actor.getRole())) return all;
        return new LookupsResponse(all.articleTypes(), all.materials(), all.colours(), all.sizes(), all.brands(),
                List.of(), all.staff().stream().filter(s -> s.id().equals(actor.getId())).toList(), all.defaultMarkup());
    }

    @PostMapping("/brands")
    @ResponseStatus(HttpStatus.CREATED)
    public LookupItem createBrand(@Valid @RequestBody CreateBrandRequest request) {
        return lookups.createBrand(request);
    }

    @PostMapping("/wholesalers")
    @ResponseStatus(HttpStatus.CREATED)
    public WholesalerItem createWholesaler(@Valid @RequestBody CreateWholesalerRequest request) {
        return lookups.createWholesaler(request);
    }
}
