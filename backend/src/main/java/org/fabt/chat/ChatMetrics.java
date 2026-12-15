package org.fabt.chat;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Set;

/**
 * Chat turn counters (chat-command-interface design D8, #257).
 *
 * <p>The browser parses every utterance locally and reports only the outcome of
 * the turn — never the text. {@code fabt.chat.turns} is tagged by the intent the
 * grammar matched ({@code none} for a miss) and by outcome
 * ({@code matched | miss | fallback}). Every label pair is registered at zero in
 * the constructor so {@code increase()} over a quiet window is 0, not absent
 * (v0.60.0 born-at-one lesson); the {@code FabtChatMissRateHigh} rule divides by
 * the total and would otherwise never evaluate on a fresh backend.</p>
 */
@Component
public class ChatMetrics {

    public static final String METRIC_TURNS = "fabt.chat.turns";

    /** Mirror of the frontend intent catalogue plus {@code none} for misses. */
    public static final List<String> INTENTS = List.of(
            "search_beds", "place_hold", "release_hold", "my_holds", "my_referrals",
            "update_counts", "unmet_demand", "help", "cancel", "open_form", "none");

    public static final Set<String> OUTCOMES = Set.of("matched", "miss", "fallback");

    private final MeterRegistry registry;

    public ChatMetrics(MeterRegistry registry) {
        this.registry = registry;
        for (String intent : INTENTS) {
            for (String outcome : OUTCOMES) {
                turns(intent, outcome);
            }
        }
    }

    public Counter turns(String intent, String outcome) {
        return Counter.builder(METRIC_TURNS)
                .description("Chat turns by matched intent and outcome; the browser reports counters only, never text")
                .tag("intent", INTENTS.contains(intent) ? intent : "none")
                .tag("outcome", OUTCOMES.contains(outcome) ? outcome : "miss")
                .register(registry);
    }
}
