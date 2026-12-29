package com.clothshop.config;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.*;
import java.time.Instant;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
@WebMvcTest(HealthController.class)
@Import({SecurityConfig.class, ApiSecurityTest.ProtectedController.class})
class ApiSecurityTest {
 @org.springframework.web.bind.annotation.RestController
 static class ProtectedController {
  @org.springframework.web.bind.annotation.GetMapping("/api/v1/articles")
  String articles() { return "ok"; }
 }
 @Autowired MockMvc mvc;
 @MockitoBean JwtDecoder decoder;
 @MockitoBean JdbcTemplate jdbc;
 @Test void anonymousRequestsAreRejected() throws Exception {
  mvc.perform(get("/api/v1/articles")).andExpect(status().isUnauthorized());
  mvc.perform(post("/api/v1/articles")).andExpect(status().isUnauthorized());
  mvc.perform(get("/health")).andExpect(status().isOk());
 }
 @Test void unlinkedOrInactiveAccountsAreForbidden() throws Exception {
  when(decoder.decode("valid")).thenReturn(Jwt.withTokenValue("valid").header("alg","EdDSA").subject("owner").expiresAt(Instant.now().plusSeconds(120)).build());
  mvc.perform(get("/api/v1/articles").header("Authorization","Bearer valid")).andExpect(status().isForbidden());
 }
 @Test void activeOwnerPassesAuthorization() throws Exception {
  when(decoder.decode("valid")).thenReturn(Jwt.withTokenValue("valid").header("alg","EdDSA").subject("owner").expiresAt(Instant.now().plusSeconds(120)).build());
  when(jdbc.query(eq("select role from staff where auth_subject=? and active=true"), any(org.springframework.jdbc.core.RowMapper.class), eq("owner"))).thenReturn(java.util.List.of("OWNER"));
  // A protected test endpoint verifies the complete security chain.
  mvc.perform(get("/api/v1/articles").header("Authorization","Bearer valid")).andExpect(status().isOk());
 }
 @Test void invalidTokensAreRejected() throws Exception {
  when(decoder.decode("invalid")).thenThrow(new BadJwtException("invalid"));
  mvc.perform(get("/api/v1/articles").header("Authorization","Bearer invalid")).andExpect(status().isUnauthorized());
 }
 @Test void cashierCannotManageUsersOrInventory() throws Exception {
  when(decoder.decode("cashier")).thenReturn(Jwt.withTokenValue("cashier").header("alg","EdDSA").subject("cashier").expiresAt(Instant.now().plusSeconds(120)).build());
  when(jdbc.query(eq("select role from staff where auth_subject=? and active=true"), any(org.springframework.jdbc.core.RowMapper.class), eq("cashier"))).thenReturn(java.util.List.of("CASHIER"));
  mvc.perform(get("/api/v1/articles").header("Authorization","Bearer cashier")).andExpect(status().isOk());
  mvc.perform(get("/api/v1/staff/users").header("Authorization","Bearer cashier")).andExpect(status().isForbidden());
  mvc.perform(post("/api/v1/staff/users").header("Authorization","Bearer cashier")).andExpect(status().isForbidden());
  mvc.perform(post("/api/v1/articles").header("Authorization","Bearer cashier")).andExpect(status().isForbidden());
  mvc.perform(get("/api/v1/dashboard/report").header("Authorization","Bearer cashier")).andExpect(status().isForbidden());
 }
}
