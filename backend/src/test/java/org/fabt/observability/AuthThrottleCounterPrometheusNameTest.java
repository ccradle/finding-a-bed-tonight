package org.fabt.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import org.fabt.auth.api.AuthController;
import org.fabt.auth.service.LoginThrottleService;
import org.fabt.auth.service.RefreshTokenService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Pins the Prometheus-exported names of the auth-throttle counters that
 * {@code deploy/prometheus/auth-throttle.rules.yml} queries (#245 principle,
 * applied locally after #234 found a rule pointed at a series no scrape produced).
 *
 * <p>The counter names come from the production constants, the exported form
 * from a real {@link PrometheusMeterRegistry} scrape, and the rule file is read
 * from the repo so a rename on either side fails here rather than silently
 * leaving an alert that can never fire.
 */
class AuthThrottleCounterPrometheusNameTest {

    @Test
    @DisplayName("RefreshTokenService exports its counters at 0 from construction (increase() needs a born-at-zero series)")
    @SuppressWarnings("unchecked")
    void refreshCounters_registeredAtZeroOnConstruction() {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        org.springframework.beans.factory.ObjectProvider<org.fabt.shared.security.KidRegistryService> noKid =
                org.mockito.Mockito.mock(org.springframework.beans.factory.ObjectProvider.class);
        new RefreshTokenService(null, null, noKid, null, registry, java.time.Clock.systemUTC(),
                java.time.Duration.ofSeconds(10), java.time.Instant.EPOCH);

        String scrape = registry.scrape();
        assertThat(scrape)
                .as("a series born at 1 has increase()==0; FabtRefreshTokenReuse relies on the 0 sample")
                .contains("fabt_auth_refresh_reuse_count_total 0.0")
                .contains("fabt_auth_refresh_rotated_count_total 0.0")
                .contains("fabt_auth_refresh_unknown_count_total 0.0")
                .contains("fabt_auth_refresh_enrolled_count_total 0.0")
                .contains("fabt_auth_refresh_leeway_reissue_count_total 0.0");
    }

    private static final Path RULES = Path.of("..", "deploy", "prometheus", "auth-throttle.rules.yml");

    @Test
    @DisplayName("fabt.auth.* counters export with the names the auth-throttle rules query")
    void authCounters_exportedNamesMatchRules() throws IOException {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        Counter.builder(LoginThrottleService.METRIC_LOGIN_COOLDOWN).tag("tenant", "t1").register(registry).increment();
        Counter.builder(LoginThrottleService.METRIC_PASSWORD_AUTH_DISABLED).register(registry).increment();
        Counter.builder(RefreshTokenService.METRIC_REFRESH_REUSE).register(registry).increment();
        Counter.builder(AuthController.METRIC_LOGIN_ATTEMPTS).tag("tenant", "t1").tag("outcome", "ok").register(registry).increment();

        String scrape = registry.scrape();
        assertThat(scrape)
                .contains("fabt_auth_login_cooldown_count_total{")
                .contains("fabt_auth_password_auth_disabled_count_total ")
                .contains("fabt_auth_refresh_reuse_count_total ")
                .contains("fabt_auth_login_attempts_count_total{");

        String rules = Files.readString(RULES);
        Matcher m = Pattern.compile("(fabt_[a-z_]+_total)\\{").matcher(rules);
        List<String> queried = m.results().map(r -> r.group(1)).distinct().toList();
        assertThat(queried).as("the rule file names at least the three alert series")
                .contains("fabt_auth_login_cooldown_count_total", "fabt_auth_login_attempts_count_total", "fabt_auth_refresh_reuse_count_total");
        for (String series : queried) {
            // Untagged counters render as `name value`, tagged ones as `name{...} value`.
            assertThat(scrape).as("rule queries %s which a real registry scrape must export", series)
                    .matches("(?sm).*^" + Pattern.quote(series) + "[ {].*");
        }
    }
}
