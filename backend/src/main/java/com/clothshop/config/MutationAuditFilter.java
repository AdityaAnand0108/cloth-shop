package com.clothshop.config;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.jdbc.core.JdbcTemplate;
import java.io.IOException;
import java.util.Set;

// Registered only in the security chain so the verified identity is available.
public class MutationAuditFilter extends OncePerRequestFilter {
 private final JdbcTemplate jdbc;
 public MutationAuditFilter(JdbcTemplate jdbc) { this.jdbc = jdbc; }
 protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
   throws ServletException, IOException {
  var authentication = SecurityContextHolder.getContext().getAuthentication();
  if (Set.of("POST", "PUT", "PATCH", "DELETE").contains(request.getMethod())
    && authentication != null && authentication.getPrincipal() instanceof Jwt jwt) {
   // Record an attempt before executing. If audit persistence fails, do not mutate shop data.
   Long id = jdbc.queryForObject(
    "insert into audit_event(auth_subject, staff_id, staff_name, role, http_method, request_path, status_code) " +
    "select auth_subject,id,name,role,?,?,0 from staff where auth_subject=? returning id",
    Long.class, request.getMethod(), request.getRequestURI(), jwt.getSubject());
   try { chain.doFilter(request, response); }
   catch (IOException | ServletException | RuntimeException e) { response.setStatus(500); throw e; }
   finally { jdbc.update("update audit_event set status_code=? where id=?", response.getStatus(), id); }
  } else chain.doFilter(request, response);
 }
}
