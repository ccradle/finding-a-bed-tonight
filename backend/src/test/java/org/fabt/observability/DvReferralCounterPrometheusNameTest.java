package org.fabt.observability;

import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Pins the Prometheus-exported name of the DV referral create counter (#234).
 *
 * <p>Micrometer registers it as {@code fabt.dv.referrals.created}, but the
 * Prometheus Java client 1.x treats {@code _created} as a reserved OpenMetrics
 * suffix and strips it, so the scrape exposes {@code fabt_dv_referrals_total}.
 * The alert rule {@code FabtDvReferralBurstFromSingleIp}
 * ({@code deploy/prometheus/dv-defenses.rules.yml}) and the DV incident docs
 * query that exported name. If this test fails, the rule and docs are querying
 * a series that does not exist and the alert cannot fire.
 */
class DvReferralCounterPrometheusNameTest {

    @Test
    @DisplayName("fabt.dv.referrals.created is scraped as fabt_dv_referrals_total (the name the alert rule queries)")
    void dvReferralCounter_exportedNameMatchesAlertRule() {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        ObservabilityMetrics metrics = new ObservabilityMetrics(registry);

        metrics.dvReferralCreateCounter("203.0.113.9").increment();

        String scrape = registry.scrape();
        assertThat(scrape)
                .as("exported series the rule queries")
                .contains("fabt_dv_referrals_total{")
                .contains("source_ip=\"203.0.113.9\"");
        assertThat(scrape)
                .as("the name the rule used to query (#234) must stay absent, or the rule must change with it")
                .doesNotContain("fabt_dv_referrals_created_total");
    }
}
