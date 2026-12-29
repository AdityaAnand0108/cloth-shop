package com.clothshop.platform.web;

import com.clothshop.common.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/staff")
public class StaffAccountController {
    private final JdbcTemplate jdbc;

    public StaffAccountController(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public record CurrentStaff(long id, String name, String role) {}
    public record User(long id, String name, String email, String role, boolean active, boolean linked) {}
    public record LinkRequest(@NotBlank @Size(max = 80) String name,
                              @NotBlank @Email @Size(max = 256) String email,
                              @NotBlank @Pattern(regexp = "OWNER|CASHIER") String role,
                              @NotBlank @Size(max = 128) String subject) {}
    private record ExistingStaff(long id, String name, String role, boolean active, String subject) {}

    @GetMapping("/me")
    public CurrentStaff me(@AuthenticationPrincipal Jwt jwt) {
        return jdbc.queryForObject("select id,name,role from staff where auth_subject=? and active=true",
                (rs, row) -> new CurrentStaff(rs.getLong("id"), rs.getString("name"), rs.getString("role")), jwt.getSubject());
    }

    @GetMapping("/users")
    public List<User> users() {
        return jdbc.query("""
                select s.id,s.name,u.email,s.role,s.active,s.auth_subject is not null as linked
                from staff s left join neon_auth."user" u on u.id::text=s.auth_subject
                order by s.name
                """, (rs, row) -> new User(rs.getLong("id"), rs.getString("name"), rs.getString("email"),
                rs.getString("role"), rs.getBoolean("active"), rs.getBoolean("linked")));
    }

    /** Only the active owner authorization policy can reach this endpoint. */
    @PostMapping("/users")
    @Transactional
    public User link(@Valid @RequestBody LinkRequest request) {
        String name = request.name().trim();
        String email = request.email().trim();
        if (name.isEmpty()) throw ApiException.badRequest("INVALID_NAME", "Enter a staff name.");
        var identity = jdbc.query("""
                select role from neon_auth."user" where id::text=? and lower(email)=lower(?)
                """, (rs, row) -> rs.getString(1), request.subject(), email);
        if (identity.isEmpty()) throw ApiException.badRequest("UNKNOWN_USER", "The Neon sign-in account could not be verified.");
        boolean authAdmin = "admin".equals(identity.getFirst());
        if (authAdmin != "OWNER".equals(request.role())) throw ApiException.badRequest("AUTH_ROLE_MISMATCH", "The Neon Auth role must match the selected BFlex role.");
        // Serializes a reattempt or concurrent invitation for the same staff name.
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(lower(?), 0))", rs -> null, name);
        var existing = jdbc.query("select id,name,role,active,auth_subject from staff where lower(name)=lower(?) for update",
                (rs, row) -> new ExistingStaff(rs.getLong("id"),rs.getString("name"),rs.getString("role"),rs.getBoolean("active"),rs.getString("auth_subject")), name);
        try {
            if (!existing.isEmpty()) {
                ExistingStaff old = existing.getFirst();
                if (old.subject() != null) {
                    if (request.subject().equals(old.subject()) && request.role().equals(old.role()) && old.active())
                        return new User(old.id(), old.name(), email, request.role(), true, true);
                    throw ApiException.conflict("STAFF_ALREADY_LINKED", "This name already has a sign-in account.", Map.of());
                }
                jdbc.update("update staff set auth_subject=?,role=?,active=true where id=?", request.subject(), request.role(), old.id());
                return new User(old.id(), old.name(), email, request.role(), true, true);
            }
            Long id = jdbc.queryForObject("insert into staff(name,auth_subject,role,active) values (?,?,?,true) returning id",
                    Long.class, name, request.subject(), request.role());
            return new User(id, name, email, request.role(), true, true);
        } catch (DataIntegrityViolationException e) {
            throw ApiException.conflict("USER_ALREADY_LINKED", "This sign-in account is already assigned to a staff member.", Map.of());
        }
    }
}
