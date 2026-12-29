package com.clothshop.config;
import org.junit.jupiter.api.Test;
import com.nimbusds.jose.*;
import com.nimbusds.jose.crypto.Ed25519Signer;
import com.nimbusds.jose.jwk.*;
import com.nimbusds.jose.jwk.gen.OctetKeyPairGenerator;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jwt.*;
import org.springframework.security.oauth2.jwt.BadJwtException;
import java.util.Date;
import static org.assertj.core.api.Assertions.*;
class NeonJwtDecoderTest {
 @Test void verifiesSignatureIssuerExpiryAndSubject() throws Exception {
  var key = new OctetKeyPairGenerator(Curve.Ed25519).keyID("test").generate();
  var decoder = new NeonJwtDecoder("https://auth.test/neondb/auth", new ImmutableJWKSet<>(new JWKSet(key.toPublicJWK())));
  assertThat(decoder.decode(token(key,"https://auth.test",120,"owner")).getSubject()).isEqualTo("owner");
  assertThatThrownBy(() -> decoder.decode(token(key,"https://auth.test/neondb/auth",120,"owner"))).isInstanceOf(BadJwtException.class);
  assertThatThrownBy(() -> decoder.decode(token(key,"https://other.test",120,"owner"))).isInstanceOf(BadJwtException.class);
  assertThatThrownBy(() -> decoder.decode(token(key,"https://auth.test",-120,"owner"))).isInstanceOf(BadJwtException.class);
  assertThatThrownBy(() -> decoder.decode(token(key,"https://auth.test",120,null))).isInstanceOf(BadJwtException.class);
  var other = new OctetKeyPairGenerator(Curve.Ed25519).keyID("test").generate();
  assertThatThrownBy(() -> decoder.decode(token(other,"https://auth.test",120,"owner"))).isInstanceOf(BadJwtException.class);
 }
 private String token(OctetKeyPair key,String issuer,int seconds,String sub) throws Exception {
  var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.EdDSA).keyID("test").build(),
   new JWTClaimsSet.Builder().issuer(issuer).subject(sub).expirationTime(new Date(System.currentTimeMillis()+seconds*1000L)).build());
  jwt.sign(new Ed25519Signer(key)); return jwt.serialize();
 }
}
