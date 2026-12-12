package org.fabt.shared.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/**
 * One startup line stating whether the bucket4j volumetric backstop is active
 * (auth-brute-force-and-refresh-rotation design D6). Production enables it with
 * {@code FABT_BUCKET4J_ENABLED=true} only after the edge change's client-address
 * recovery is verified live; the rehearsal harness and the deploy runbook grep
 * this line. The kill switch is unsetting the variable and recreating the backend.
 */
@Component
@Order(6)
public class RateLimitBackstopStartupLogger implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(RateLimitBackstopStartupLogger.class);

    private final boolean enabled;

    public RateLimitBackstopStartupLogger(@Value("${bucket4j.enabled:true}") boolean enabled) {
        this.enabled = enabled;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (enabled) {
            log.info("Rate-limit backstop: bucket4j ACTIVE (login|refresh 20/min + 100/h per client address, "
                    + "failures only; forgot-password, verify-totp, platform-login count all attempts)");
        } else {
            log.warn("Rate-limit backstop: bucket4j INACTIVE (bucket4j.enabled=false; set FABT_BUCKET4J_ENABLED=true "
                    + "after edge-identity step 1 is verified live — per-account throttling stays active regardless)");
        }
    }
}
