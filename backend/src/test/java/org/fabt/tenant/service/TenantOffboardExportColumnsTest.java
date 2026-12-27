package org.fabt.tenant.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.tenant.domain.Tenant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The exit export writes named columns only. Every column of an exported table is either written
 * or deliberately withheld, so a column added later cannot reach the file unnoticed.
 */
@TestPropertySource(properties = "fabt.tenant.lifecycle.enabled=true")
@DisplayName("Exit export: named columns only, no sign-in secrets")
class TenantOffboardExportColumnsTest extends BaseIntegrationTest {

    @TempDir
    static Path tempExportRoot;

    @DynamicPropertySource
    static void exportPath(DynamicPropertyRegistry registry) {
        registry.add("fabt.tenant.offboard.export-path", () -> tempExportRoot.toString());
    }

    @Autowired private TenantLifecycleService lifecycleService;
    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ObjectMapper objectMapper;

    @Test
    @DisplayName("every column of an exported table is written or deliberately withheld")
    void everyColumnIsDecided() {
        assertThat(TenantOffboardExportService.WITHHELD_COLUMNS.keySet())
                .isEqualTo(TenantOffboardExportService.EXPORT_COLUMNS.keySet());
        for (String table : TenantOffboardExportService.EXPORT_COLUMNS.keySet()) {
            List<String> actual = jdbc.queryForList(
                    "SELECT column_name FROM information_schema.columns "
                    + "WHERE table_schema = 'public' AND table_name = ?", String.class, table);
            Set<String> written = new HashSet<>(TenantOffboardExportService.EXPORT_COLUMNS.get(table));
            Set<String> withheld = new HashSet<>(TenantOffboardExportService.WITHHELD_COLUMNS.get(table));
            assertThat(written.stream().filter(withheld::contains).toList())
                    .as("%s: a column cannot be both written and withheld", table).isEmpty();
            Set<String> decided = new HashSet<>(written);
            decided.addAll(withheld);
            assertThat(decided)
                    .as("%s: list each column in EXPORT_COLUMNS or WITHHELD_COLUMNS of TenantOffboardExportService", table)
                    .containsExactlyInAnyOrderElementsOf(actual);
        }
    }

    @Test
    @DisplayName("the file holds no password hash, authenticator secret, recovery code, webhook secret or vendor key")
    void noSecretsInTheFile() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        Tenant tenant = lifecycleService.create("Export Columns CoC", "export-cols-" + suffix, UUID.randomUUID());
        User user = authHelper.createUserInTenant(tenant.getId(), "export-user-" + suffix + "@test.fabt.org",
                "Export User", new String[]{"COORDINATOR"}, false);
        asOwner("UPDATE app_user SET totp_secret_encrypted = 'TOTPMARK" + suffix + "', totp_enabled = true, "
                + "recovery_codes = '[\"RECOVERYMARK" + suffix + "\"]' WHERE id = '" + user.getId() + "'");
        asOwner("INSERT INTO subscription (tenant_id, event_type, filter, callback_url, callback_secret_hash, status) "
                + "VALUES ('" + tenant.getId() + "', 'availability.updated', '{}'::jsonb, 'https://example.org/hook', "
                + "'HOOKMARK" + suffix + "', 'ACTIVE')");
        asOwner("UPDATE tenant SET config = COALESCE(config, '{}'::jsonb) || "
                + "'{\"hmis_vendors\":[{\"type\":\"CLARITY\",\"api_key_encrypted\":\"VENDORMARK" + suffix + "\"}]}'::jsonb "
                + "WHERE id = '" + tenant.getId() + "'");
        String passwordHash = asOwnerValue("SELECT password_hash FROM app_user WHERE id = '" + user.getId() + "'");
        assertThat(passwordHash).isNotBlank();

        Tenant offboarded = lifecycleService.offboard(tenant.getId(), UUID.randomUUID(), "tenant-request");
        String file = Files.readString(Path.of(offboarded.getOffboardExportReceiptUri()));
        JsonNode root = objectMapper.readTree(file);

        // the rows are there
        assertThat(root.get("users").size()).isGreaterThanOrEqualTo(1);
        assertThat(file).contains("export-user-" + suffix + "@test.fabt.org");
        assertThat(root.get("subscriptions").size()).isEqualTo(1);
        assertThat(root.get("subscriptions").get(0).get("callback_url").asString()).isEqualTo("https://example.org/hook");
        assertThat(root.get("tenant").get(0).get("config").toString()).contains("CLARITY");

        // the secrets are not, by value or by name
        assertThat(file).doesNotContain(passwordHash, "TOTPMARK" + suffix, "RECOVERYMARK" + suffix,
                "HOOKMARK" + suffix, "VENDORMARK" + suffix);
        assertThat(file).doesNotContain("password_hash", "totp_secret_encrypted", "recovery_codes",
                "callback_secret_hash", "api_key_encrypted", "key_hash", "_encrypted\"");
    }

    private void asOwner(String sql) throws Exception {
        try (var conn = jdbc.getDataSource().getConnection()) {
            conn.createStatement().execute("RESET ROLE");
            try {
                conn.createStatement().execute(sql);
            } finally {
                conn.createStatement().execute("SET ROLE fabt_app");
            }
        }
    }

    private String asOwnerValue(String sql) throws Exception {
        try (var conn = jdbc.getDataSource().getConnection()) {
            conn.createStatement().execute("RESET ROLE");
            try (var rs = conn.createStatement().executeQuery(sql)) {
                rs.next();
                return rs.getString(1);
            } finally {
                conn.createStatement().execute("SET ROLE fabt_app");
            }
        }
    }
}
