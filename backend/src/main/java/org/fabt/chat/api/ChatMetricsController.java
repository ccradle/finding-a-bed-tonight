package org.fabt.chat.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import org.fabt.chat.ChatMetrics;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Receives chat turn outcomes from the PWA (chat-command-interface design D8, #257).
 *
 * <p>The request carries two enumerated strings and nothing else; the pattern
 * constraints reject anything outside the catalogue so a client cannot create
 * unbounded label values. Fire-and-forget on the client side; always 204.</p>
 */
@RestController
@RequestMapping("/api/v1/metrics")
@Tag(name = "chat-metrics")
public class ChatMetricsController {

    /** Must list exactly {@link ChatMetrics#INTENTS}; an annotation needs a constant, so a test compares the two. */
    public static final String INTENT_PATTERN = "search_beds|place_hold|release_hold|my_holds|my_referrals|update_counts|unmet_demand|surge_start|surge_end|my_counts|not_updated|how_full|waiting_referrals|confirm_hold|request_referral|shelter_holds|help|cancel|open_form|none";
    /** Must list exactly {@link ChatMetrics#OUTCOMES}. */
    public static final String OUTCOME_PATTERN = "matched|partial|miss|fallback";

    private final ChatMetrics metrics;

    public ChatMetricsController(ChatMetrics metrics) {
        this.metrics = metrics;
    }

    @Operation(
        summary = "Report the outcome of one chat turn",
        description = "Called by the chat sheet after each turn. Increments fabt.chat.turns tagged by "
                + "the matched intent (or 'none') and outcome (matched / partial / miss / fallback; partial = a search ran and some words were not used). The "
                + "utterance text never leaves the browser; only these two enumerated values are sent. "
                + "Any authenticated role may call.")
    @PostMapping("/chat-turn")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> reportTurn(@Valid @RequestBody TurnReport report) {
        metrics.turns(report.intent(), report.outcome()).increment();
        return ResponseEntity.noContent().build();
    }

    @Operation(
        summary = "Chat turn counts by intent and outcome",
        description = "Cumulative since backend start, platform-wide (the counter carries no tenant tag). "
                + "Backs the CoC admin 'Chat coverage' card. No utterance text exists to return.")
    @GetMapping("/chat-summary")
    @PreAuthorize("hasAnyRole('COC_ADMIN')")
    public ChatSummary summary() {
        return new ChatSummary(metrics.summary());
    }

    public record ChatSummary(java.util.List<ChatMetrics.TurnCount> turns) {}

    public record TurnReport(
            @NotBlank @Pattern(regexp = INTENT_PATTERN) String intent,
            @NotBlank @Pattern(regexp = OUTCOME_PATTERN) String outcome
    ) {}
}
