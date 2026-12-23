package org.fabt.chat;

import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.fabt.chat.api.ChatMetricsController;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * chat-command-interface task 5.4: the turn counter is born at zero for every
 * label pair, exports under the name the Prometheus rule queries, and the
 * endpoint's contract rejects values outside the catalogue.
 */
class ChatMetricsTest {

    private static final Path RULES = Path.of("..", "deploy", "prometheus", "chat.rules.yml");

    @Test
    @DisplayName("every intent × outcome pair is registered at 0 on construction (increase() needs a 0 sample)")
    void allPairsBornAtZero() {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        new ChatMetrics(registry);
        String scrape = registry.scrape();
        for (String intent : ChatMetrics.INTENTS) {
            for (String outcome : ChatMetrics.OUTCOMES) {
                assertThat(scrape).contains("fabt_chat_turns_total{intent=\"" + intent + "\",outcome=\"" + outcome + "\"} 0.0");
            }
        }
        assertThat(ChatMetrics.INTENTS.size() * ChatMetrics.OUTCOMES.size()).isEqualTo(80);
        assertThat(ChatMetrics.INTENTS).contains("surge_start", "surge_end", "my_counts", "not_updated", "how_full", "waiting_referrals", "confirm_hold", "request_referral", "shelter_holds");
        assertThat(ChatMetrics.OUTCOMES).containsExactlyInAnyOrder("matched", "partial", "miss", "fallback");
    }

    @Test
    @DisplayName("unknown labels collapse to none/miss instead of creating new series")
    void unknownLabelsCollapse() {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        ChatMetrics m = new ChatMetrics(registry);
        m.turns("drop_table", "exploded").increment();
        assertThat(registry.scrape())
                .contains("fabt_chat_turns_total{intent=\"none\",outcome=\"miss\"} 1.0")
                .doesNotContain("drop_table")
                .doesNotContain("exploded");
    }

    @Test
    @DisplayName("the rule file queries the exported series name")
    void ruleFileUsesExportedName() throws IOException {
        String rules = Files.readString(RULES);
        assertThat(rules).contains("fabt_chat_turns_total");
        assertThat(rules).contains("FabtChatMissRateHigh");
    }

    @Test
    @DisplayName("the endpoint accepts exactly the registered intents and outcomes (a name in one list only is dropped or rejected)")
    void endpointPatternsMatchTheRegisteredLabels() {
        assertThat(java.util.List.of(ChatMetricsController.INTENT_PATTERN.split("\\|"))).containsExactlyInAnyOrderElementsOf(ChatMetrics.INTENTS);
        assertThat(java.util.List.of(ChatMetricsController.OUTCOME_PATTERN.split("\\|"))).containsExactlyInAnyOrderElementsOf(ChatMetrics.OUTCOMES);
    }

    @Test
    @DisplayName("TurnReport accepts catalogue values only")
    void turnReportValidation() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            Validator v = factory.getValidator();
            assertThat(v.validate(new ChatMetricsController.TurnReport("search_beds", "matched"))).isEmpty();
            assertThat(v.validate(new ChatMetricsController.TurnReport("none", "miss"))).isEmpty();
            assertThat(v.validate(new ChatMetricsController.TurnReport("surge_start", "matched"))).isEmpty();
            assertThat(v.validate(new ChatMetricsController.TurnReport("surge_end", "matched"))).isEmpty();
            assertThat(v.validate(new ChatMetricsController.TurnReport("find beds for a family", "matched"))).isNotEmpty();
            assertThat(v.validate(new ChatMetricsController.TurnReport("search_beds", "ok"))).isNotEmpty();
            assertThat(v.validate(new ChatMetricsController.TurnReport("", "miss"))).isNotEmpty();
        }
    }
}
