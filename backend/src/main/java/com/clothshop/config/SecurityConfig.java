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
     boolean allowed = a != null && a.getPrincipal() instanceof Jwt jwt
      && jwt.getExpiresAt() != null
      && Boolean.TRUE.equals(jdbc.queryForObject(
       "select exists(select 1 from staff where auth_subject=? and active=true and role='OWNER')",
       Boolean.class, jwt.getSubject()));
     return new AuthorizationDecision(allowed);
    }));
  http.addFilterAfter(new MutationAuditFilter(jdbc), org.springframework.security.web.access.intercept.AuthorizationFilter.class);
  return http.build();
 }
}
