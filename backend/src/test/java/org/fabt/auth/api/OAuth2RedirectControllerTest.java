package org.fabt.auth.api;

import java.net.URI;

import org.fabt.auth.service.DynamicClientRegistrationSource;
import org.fabt.auth.service.OAuth2AccountLinkService;
import org.fabt.tenant.service.TenantService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * #233 — the authorize redirect must carry a fully expanded, URL-encoded
 * redirect_uri built from the public origin of the incoming request, not the
 * literal "{baseUrl}/oauth2/callback/..." template that every IdP rejected.
 */
class OAuth2RedirectControllerTest {

    private static final String REG_ID = "dev-coc_keycloak";

    private DynamicClientRegistrationSource registrations;
    private OAuth2RedirectController controller;
    private MockHttpServletRequest request;

    @BeforeEach
    void setUp() {
        registrations = mock(DynamicClientRegistrationSource.class);
        controller = new OAuth2RedirectController(registrations, mock(OAuth2AccountLinkService.class),
                mock(TenantService.class), new ObjectMapper());
        // What Tomcat's RemoteIpValve presents once the container proxy's
        // X-Forwarded-Proto/Host have been applied: the public https origin.
        request = new MockHttpServletRequest("GET", "/oauth2/authorization/" + REG_ID);
        request.setScheme("https");
        request.setServerName("findabed.org");
        request.setServerPort(443);
    }

    private static ClientRegistration registrationWithTemplateRedirect() {
        return ClientRegistration.withRegistrationId(REG_ID)
                .clientId("fabt-client")
                .clientSecret("secret")
                .clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_BASIC)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/oauth2/callback/" + REG_ID)
                .scope("openid", "profile", "email")
                .authorizationUri("https://idp.example.org/realms/fabt/protocol/openid-connect/auth")
                .tokenUri("https://idp.example.org/realms/fabt/protocol/openid-connect/token")
                .build();
    }

    @Test
    void resolveRedirectUri_expandsBaseUrlFromThePublicOrigin() {
        String resolved = OAuth2RedirectController.resolveRedirectUri(registrationWithTemplateRedirect(), request);

        assertThat(resolved).isEqualTo("https://findabed.org/oauth2/callback/" + REG_ID);
    }

    @Test
    void resolveRedirectUri_keepsNonDefaultPortAndContextPath() {
        request.setScheme("http");
        request.setServerName("localhost");
        request.setServerPort(8081);
        request.setContextPath("/fabt");

        String resolved = OAuth2RedirectController.resolveRedirectUri(registrationWithTemplateRedirect(), request);

        assertThat(resolved).isEqualTo("http://localhost:8081/fabt/oauth2/callback/" + REG_ID);
    }

    @Test
    void authorize_redirectsToIdpWithEncodedRedirectUriAndScopes() {
        when(registrations.findByRegistrationId(REG_ID)).thenReturn(registrationWithTemplateRedirect());

        ResponseEntity<Void> response = controller.authorize(REG_ID, new MockHttpSession(), request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        URI location = response.getHeaders().getLocation();
        assertThat(location).isNotNull();
        String raw = location.toString();
        assertThat(raw).startsWith("https://idp.example.org/realms/fabt/protocol/openid-connect/auth?");
        assertThat(raw).contains("redirect_uri=https%3A%2F%2Ffindabed.org%2Foauth2%2Fcallback%2F" + REG_ID);
        assertThat(raw).doesNotContain("{baseUrl}").doesNotContain("%7BbaseUrl%7D");
        assertThat(raw).contains("scope=openid%20profile%20email");
        assertThat(raw).contains("response_type=code").contains("client_id=fabt-client")
                .contains("code_challenge_method=S256").contains("&state=").contains("&code_challenge=");
    }

    @Test
    void authorize_unknownProvider_redirectsToLoginWithError() {
        when(registrations.findByRegistrationId("nope")).thenReturn(null);

        ResponseEntity<Void> response = controller.authorize("nope", new MockHttpSession(), request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        assertThat(response.getHeaders().getLocation()).hasToString("/login?error=provider_not_found");
    }
}
