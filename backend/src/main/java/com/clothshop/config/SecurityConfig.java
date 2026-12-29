package com.clothshop.config;
import org.springframework.context.annotation.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.jdbc.core.JdbcTemplate;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import com.nimbusds.jose.proc.*;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.RemoteJWKSet;
import java.net.URI;
@Configuration
public class SecurityConfig {
 static boolean cashierAllowed(String method, String path) {
  if ("GET".equals(method)) {
   return path.equals("/api/v1/staff/me") || path.equals("/api/v1/lookups")
    || path.equals("/api/v1/articles") || path.equals("/api/v1/articles/summary")
    || path.matches("/api/v1/articles/(?:[0-9]+|by-code/[^/]+)")
    || path.equals("/api/v1/customers") || path.matches("/api/v1/customers/[0-9]+/bills")
    || path.equals("/api/v1/sales") || path.matches("/api/v1/sales/[0-9]+(?:/returnable)?");
  }
  return "POST".equals(method) && (path.equals("/api/v1/sales") || path.equals("/api/v1/sales/price-check")
   || path.matches("/api/v1/sales/[0-9]+/(?:returns|whatsapp-confirm)"));
 }
 @Bean JwtDecoder jwtDecoder(@Value("${NEON_AUTH_BASE_URL}") String issuer,
 @Value("${NEON_AUTH_JWKS_URL}") String jwks) throws Exception {
  return new NeonJwtDecoder(issuer, jwks);
 }
 @Bean SecurityFilterChain apiSecurity(HttpSecurity http, JdbcTemplate jdbc) throws Exception {
  http.csrf(c -> c.disable()).cors(Customizer.withDefaults())
   .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
   .oauth2ResourceServer(o -> o.jwt(Customizer.withDefaults()))
   .authorizeHttpRequests(auth -> auth.requestMatchers("/health").permitAll()
    .anyRequest().access((authentication, context) -> {
     var a = authentication.get();
     boolean allowed = false;
     if (a != null && a.getPrincipal() instanceof Jwt jwt && jwt.getExpiresAt() != null) {
      var roles = jdbc.query("select role from staff where auth_subject=? and active=true",
       (rs, row) -> rs.getString(1), jwt.getSubject());
      if (!roles.isEmpty()) {
       String role = roles.getFirst();
       allowed = "OWNER".equals(role) || ("CASHIER".equals(role)
         && cashierAllowed(context.getRequest().getMethod(), context.getRequest().getRequestURI()));
      }
     }
     return new AuthorizationDecision(allowed);
    }));
  http.addFilterAfter(new MutationAuditFilter(jdbc), org.springframework.security.web.access.intercept.AuthorizationFilter.class);
  return http.build();
 }
}
