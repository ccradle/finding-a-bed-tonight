package org.fabt.shared;

import org.fabt.BaseIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The API documentation page works in development. springdoc finds the page's files by version number, so this
 * fails when swagger-ui.version in the pom and springdoc.swagger-ui.version in application.yml differ.
 */
class SwaggerDevPageTest extends BaseIntegrationTest {

    @Test
    void pageAndItsScriptLoad() {
        ResponseEntity<String> page = restTemplate.getForEntity("/api/v1/swagger-ui/index.html", String.class);
        assertThat(page.getStatusCode().value()).isEqualTo(200);
        assertThat(page.getBody()).contains("swagger-ui-bundle.js");

        ResponseEntity<String> script = restTemplate.getForEntity("/api/v1/swagger-ui/swagger-ui-bundle.js", String.class);
        assertThat(script.getStatusCode().value()).isEqualTo(200);
        assertThat(script.getBody()).contains("SwaggerUIBundle");
    }
}
