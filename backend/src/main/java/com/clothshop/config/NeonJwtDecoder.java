package com.clothshop.config;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.Ed25519Verifier;
import com.nimbusds.jose.jwk.*;
import com.nimbusds.jose.jwk.source.*;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.SignedJWT;
import org.springframework.security.oauth2.jwt.*;
import java.net.URI;
import java.util.HashMap;

public final class NeonJwtDecoder implements JwtDecoder {
 private final JWKSource<SecurityContext> keys;
 private final String issuer;
 public NeonJwtDecoder(String issuer, String jwks) throws Exception {
  this(issuer, new RemoteJWKSet<SecurityContext>(URI.create(jwks).toURL()));
 }
 NeonJwtDecoder(String authBaseUrl, JWKSource<SecurityContext> keys) {
  // Neon Auth serves routes under /neondb/auth but signs JWTs with the host origin.
  var uri = URI.create(authBaseUrl);
  this.issuer = uri.getScheme() + "://" + uri.getRawAuthority();
  this.keys = keys;
 }
 public Jwt decode(String token) throws JwtException {
  try {
   var signed = SignedJWT.parse(token);
   if (!JWSAlgorithm.EdDSA.equals(signed.getHeader().getAlgorithm())) throw new BadJwtException("Unsupported token algorithm");
   var matches = keys.get(new JWKSelector(new JWKMatcher.Builder()
    .keyID(signed.getHeader().getKeyID()).keyType(KeyType.OKP).build()), null);
   boolean verified = false;
   for (var key : matches) {
    if (key instanceof OctetKeyPair pair && Curve.Ed25519.equals(pair.getCurve())
      && signed.verify(new Ed25519Verifier(pair))) { verified = true; break; }
   }
   if (!verified) throw new BadJwtException("Invalid token signature");
   var claims = signed.getJWTClaimsSet();
   if (claims.getExpirationTime() == null || claims.getSubject() == null || claims.getSubject().isBlank())
    throw new BadJwtException("Missing required claims");
   var values = new HashMap<String, Object>(claims.getClaims());
   values.put("exp", claims.getExpirationTime().toInstant());
   if (claims.getNotBeforeTime() != null) values.put("nbf", claims.getNotBeforeTime().toInstant());
   if (claims.getIssueTime() != null) values.put("iat", claims.getIssueTime().toInstant());
   var jwt = new Jwt(token, claims.getIssueTime() == null ? null : claims.getIssueTime().toInstant(),
     claims.getExpirationTime().toInstant(), signed.getHeader().toJSONObject(), values);
   var result = JwtValidators.createDefaultWithIssuer(issuer).validate(jwt);
   if (result.hasErrors()) throw new BadJwtException("Invalid token claims");
   return jwt;
  } catch (JwtException e) { throw e; }
  catch (Exception e) { throw new BadJwtException("Token verification failed", e); }
 }
}
