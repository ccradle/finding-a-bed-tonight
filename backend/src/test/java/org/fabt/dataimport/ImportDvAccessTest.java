package org.fabt.dataimport;

import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Shelter import and DV shelters (#344). An admin without DV access cannot see a DV
 * shelter anywhere else in the application, so the import and its preview must not
 * tell them about one, and must not change one.
 */
@DisplayName("Shelter import: an admin without DV access and DV shelters")
class ImportDvAccessTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;

    private static final String NAME = "Quiet Harbor House";
    private static final String CITY = "Raleigh";
    private static final String PHONE = "919-555-0142";

    private UUID tenant;
    private UUID dvShelter;
    private HttpHeaders withoutDv;
    private HttpHeaders withDv;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant("import-dv-" + UUID.randomUUID().toString().substring(0, 8));
        tenant = authHelper.getTestTenantId();
        authHelper.setupCocAdminUser();
        withoutDv = authHelper.cocAdminHeaders();
        withDv = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "dv-" + UUID.randomUUID() + "@test.fabt.org", "Admin With", new String[]{"COC_ADMIN"}));
        dvShelter = UUID.randomUUID();
        TenantContext.runWithContext(tenant, true, () -> jdbc.update(
                "INSERT INTO shelter (id, tenant_id, name, address_city, phone, dv_shelter, shelter_type, created_at, updated_at) "
                        + "VALUES (?, ?, ?, ?, ?, true, 'DV', NOW(), NOW())", dvShelter, tenant, NAME, CITY, PHONE));
    }

    private String csv(String phone, String dv) {
        return "name,address,city,state,zip,phone,dv_shelter\n" + NAME + ",1 Guess St," + CITY + ",NC,27601," + phone + "," + dv + "\n";
    }

    private ResponseEntity<String> post(String path, HttpHeaders who, String csv) {
        HttpHeaders headers = new HttpHeaders();
        headers.addAll(who);
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(csv.getBytes(java.nio.charset.StandardCharsets.UTF_8)) {
            @Override public String getFilename() { return "shelters.csv"; }
        });
        return restTemplate.exchange("/api/v1/import" + path, HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private String phoneNow() {
        return TenantContext.callWithContext(tenant, true,
                () -> jdbc.queryForObject("SELECT phone FROM shelter WHERE id = ?", String.class, dvShelter));
    }

    @Test
    void preview_tellsAnAdminWithoutDvAccessNothingAboutADvShelter() {
        for (String dv : new String[]{"false", "true", ""}) {
            ResponseEntity<String> response = post("/211/preview-import", withoutDv, csv("919-555-0999", dv));
            assertThat(response.getStatusCode().value()).as("preview status, dv column '%s'", dv).isEqualTo(403);
            String body = String.valueOf(response.getBody());
            assertThat(body).as("preview answer, dv column '%s'", dv)
                    .doesNotContain("existing shelter")
                    .doesNotContain("DV shelter")
                    .doesNotContain("dvShelter=true")
                    .doesNotContain("\"updated\":1");
        }
    }

    @Test
    void import_byAnAdminWithoutDvAccess_changesNoDvShelter() {
        ResponseEntity<String> response = post("/211", withoutDv, csv("919-555-0999", "false"));
        assertThat(response.getStatusCode().value()).isEqualTo(403);
        assertThat(phoneNow()).as("the DV shelter's phone after the import").isEqualTo(PHONE);
        assertThat(String.valueOf(response.getBody()))
                .doesNotContain("DV shelter").doesNotContain("existing shelter").doesNotContain("\"updated\":1");
    }

    @Test
    void everyImportEndpoint_refusesAnAdminWithoutDvAccess_withTheOrdinaryRefusal() {
        for (String path : new String[]{"/211", "/211/preview", "/211/preview-import", "/hsds"}) {
            ResponseEntity<String> response = post(path, withoutDv, csv("919-555-0999", "false"));
            assertThat(response.getStatusCode().value()).as(path).isEqualTo(403);
            assertThat(String.valueOf(response.getBody())).as(path).contains("access_denied").doesNotContain("DV");
        }
        assertThat(phoneNow()).isEqualTo(PHONE);
    }

    @Test
    void whereDvOperationsAreOff_anAdminWithoutDvAccessMayImport() {
        TenantContext.runWithContext(tenant, true, () -> {
            jdbc.update("DELETE FROM shelter WHERE id = ?", dvShelter);
            jdbc.update("UPDATE tenant SET config = '{}'::jsonb WHERE id = ?", tenant);
        });
        ResponseEntity<String> response = post("/211", withoutDv, csv("919-555-0999", ""));
        assertThat(response.getStatusCode().is2xxSuccessful()).as(String.valueOf(response.getBody())).isTrue();
        assertThat(String.valueOf(response.getBody())).contains("\"created\":1");
    }

    @Test
    void import_byAnAdminWithDvAccess_stillUpdatesTheDvShelter_butNotItsAddress() {
        ResponseEntity<String> response = post("/211", withDv, csv("919-555-0999", "true"));
        assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(phoneNow()).isEqualTo("919-555-0999");
        assertThat(String.valueOf(response.getBody())).contains("\"updated\":1");
    }
}
