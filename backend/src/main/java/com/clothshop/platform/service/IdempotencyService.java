package com.clothshop.platform.service;

import com.clothshop.platform.domain.IdempotencyRecord;
import com.clothshop.platform.repository.IdempotencyRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;
import java.util.function.Supplier;
import java.security.MessageDigest;
import java.util.HexFormat;
import com.clothshop.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * Makes a double-tapped "Add this inventory" button harmless.
 * <p>
 * The client sends an {@code Idempotency-Key} it generated when the form was opened.
 * A replay of the same key returns the stored response instead of adding stock twice.
 */
@Service
public class IdempotencyService {

    private final IdempotencyRepository repo;
    private final ObjectMapper mapper;
    private final JdbcTemplate jdbc;

    public IdempotencyService(IdempotencyRepository repo, ObjectMapper mapper, JdbcTemplate jdbc) {
        this.repo = repo;
        this.mapper = mapper;
        this.jdbc = jdbc;
    }

    /** Serialize retries and commit the result in the same transaction as the mutation. */
    @Transactional
    public <T> T execute(String key, String endpoint, Object request, Class<T> type, Supplier<T> action) {
        if (key == null || key.isBlank()) return action.get();
        if (key.length() > 80) throw ApiException.badRequest("INVALID_IDEMPOTENCY_KEY", "Request key is too long.");
        String fingerprint;
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            digest.update(SecurityContextHolder.getContext().getAuthentication().getName().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            fingerprint = endpoint + ":" + HexFormat.of().formatHex(digest.digest(mapper.writeValueAsBytes(request)));
        } catch (Exception e) { throw new IllegalStateException("Could not identify the purchase request", e); }
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> null, key);
        var previous = repo.findById(key);
        if (previous.isPresent()) {
            if (!previous.get().getEndpoint().equals(fingerprint) && !previous.get().getEndpoint().equals(endpoint))
                throw ApiException.conflict("IDEMPOTENCY_MISMATCH", "This request key belongs to a different purchase. Review the previously submitted purchase.", java.util.Map.of());
            try { return mapper.readValue(previous.get().getResponseBody(), type); }
            catch (Exception e) { throw new IllegalStateException("Could not read saved purchase response", e); }
        }
        T response = action.get();
        try {
            IdempotencyRecord record = new IdempotencyRecord();
            record.setKey(key); record.setEndpoint(fingerprint); record.setStatusCode(200);
            record.setResponseBody(mapper.writeValueAsString(response)); repo.save(record);
        } catch (Exception e) { throw new IllegalStateException("Could not record purchase response", e); }
        return response;
    }

    @Transactional(readOnly = true)
    public <T> Optional<T> replay(String key, Class<T> type) {
        if (key == null || key.isBlank()) {
            return Optional.empty();
        }
        return repo.findById(key).map(rec -> {
            try {
                return mapper.readValue(rec.getResponseBody(), type);
            } catch (Exception e) {
                return null;
            }
        });
    }

    /** Runs in its own transaction so recording the key never rolls back the work itself. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void remember(String key, String endpoint, Object response) {
        if (key == null || key.isBlank() || repo.existsById(key)) {
            return;
        }
        try {
            IdempotencyRecord rec = new IdempotencyRecord();
            rec.setKey(key);
            rec.setEndpoint(endpoint);
            rec.setStatusCode(200);
            rec.setResponseBody(mapper.writeValueAsString(response));
            repo.save(rec);
        } catch (Exception ignored) {
            // Never fail the caller's request because bookkeeping failed.
        }
    }
}
