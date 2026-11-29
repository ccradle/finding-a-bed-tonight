package org.fabt.shared.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/**
 * Runs the master-KEK re-wrap at startup when a rotation window is open
 * ({@code FABT_ENCRYPTION_KEY_PREVIOUS} configured).
 *
 * <p>Why an {@link ApplicationRunner} (design D4, warroom round 1 / Alex):
 * runners execute after the context refresh — so after Flyway has applied
 * V99 — and before {@code ApplicationReadyEvent}; Spring Boot publishes
 * {@code ReadinessState.ACCEPTING_TRAFFIC} only after the runners, so the
 * readiness probe stays DOWN until the re-wrap finishes.
 *
 * <p>Failure policy: log (no key material) and continue. Rows that were not
 * re-wrapped still unwrap with the previous key; the pending gauge stays
 * non-zero and {@code FabtKekRewrapIncomplete} fires within the hour. An
 * outage would be worse than a longer window.
 */
@Component
@Order(100)
public class KekRewrapStartupRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(KekRewrapStartupRunner.class);

    private final KekRewrapService kekRewrapService;
    private final MasterKekProvider masterKekProvider;

    public KekRewrapStartupRunner(KekRewrapService kekRewrapService, MasterKekProvider masterKekProvider) {
        this.kekRewrapService = kekRewrapService;
        this.masterKekProvider = masterKekProvider;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (!masterKekProvider.hasPreviousKey()) {
            // Steady state: nothing to do. Keep the gauge honest from the first scrape.
            kekRewrapService.refreshPendingGauge();
            return;
        }
        try {
            KekRewrapService.RewrapResult r = kekRewrapService.rewrapAll(null);
            if (r.rowsPending() == 0) {
                log.info("Startup KEK re-wrap complete: {} rows now at generation {}. "
                        + "Remove FABT_ENCRYPTION_KEY_PREVIOUS and recreate to close the window.",
                        r.rowsRewrapped(), r.toGeneration());
            } else {
                log.warn("Startup KEK re-wrap left {} rows pending (re-wrapped {}). "
                        + "Re-run via POST /api/v1/admin/kek/rewrap; FabtKekRewrapIncomplete will alert.",
                        r.rowsPending(), r.rowsRewrapped());
            }
        } catch (RuntimeException e) {
            log.error("Startup KEK re-wrap failed; application continues (rows still unwrap with the previous key). "
                    + "Re-run via POST /api/v1/admin/kek/rewrap after fixing the cause.", e);
        }
    }
}
