package org.fabt.shared.security;

import java.util.Arrays;

import org.apache.catalina.Valve;
import org.apache.catalina.valves.RemoteIpValve;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.tomcat.autoconfigure.TomcatServerProperties;
import org.springframework.boot.web.server.autoconfigure.ServerProperties;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ApplicationContext;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/**
 * Logs the effective proxy-trust configuration once at startup
 * (OpenSpec change {@code edge-identity-and-rate-limits}, design D6).
 *
 * <p>Every per-client control in this application (rate-limit buckets, audit
 * {@code client_ip} columns, abuse counters) keys on
 * {@code HttpServletRequest.getRemoteAddr()}, which Tomcat's
 * {@link RemoteIpValve} rewrites from {@code X-Forwarded-For} <em>only when the
 * TCP peer is listed in} {@code server.tomcat.remoteip.internal-proxies}
 * ({@code FABT_TRUSTED_PROXY_CIDR}). A forgotten variable therefore does not fail
 * loudly: requests simply keep the proxy's address and every client collapses
 * into one bucket, which is exactly the production defect this change fixed.
 * The line below makes the effective value visible in the startup log and in
 * the rehearsal harness, and warns when the valve is not installed at all
 * (for example after the Spring Boot 4.2 property rename, where the old
 * {@code server.forward-headers-strategy} key would silently fall back to
 * {@code NONE}).</p>
 */
@Component
@Order(5)
public class ProxyTrustStartupLogger implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ProxyTrustStartupLogger.class);

    private final ServerProperties serverProperties;
    private final TomcatServerProperties tomcatProperties;
    private final ApplicationContext applicationContext;

    public ProxyTrustStartupLogger(ServerProperties serverProperties,
                                   TomcatServerProperties tomcatProperties,
                                   ApplicationContext applicationContext) {
        this.serverProperties = serverProperties;
        this.tomcatProperties = tomcatProperties;
        this.applicationContext = applicationContext;
    }

    @Override
    public void run(ApplicationArguments args) {
        boolean valveInstalled = isRemoteIpValveInstalled();
        TomcatServerProperties.Remoteip remoteip = tomcatProperties.getRemoteip();
        log.info("Proxy trust: RemoteIpValve installed={} forward-headers-strategy={} "
                        + "internal-proxies={} remote-ip-header={} protocol-header={}",
                valveInstalled,
                serverProperties.getForwardHeadersStrategy(),
                remoteip.getInternalProxies(),
                remoteip.getRemoteIpHeader(),
                remoteip.getProtocolHeader());
        if (!valveInstalled) {
            log.warn("Proxy trust: RemoteIpValve is NOT installed; getRemoteAddr() is the TCP peer "
                    + "(the proxy), so every client shares one rate-limit bucket and audit client_ip "
                    + "records the proxy. Check server.forward-headers-strategy / FABT_TRUSTED_PROXY_CIDR.");
        }
    }

    private boolean isRemoteIpValveInstalled() {
        if (!(applicationContext instanceof WebServerApplicationContext webServerContext)) {
            return false;
        }
        if (!(webServerContext.getWebServer() instanceof TomcatWebServer tomcatWebServer)) {
            return false;
        }
        Valve[] valves = tomcatWebServer.getTomcat().getEngine().getPipeline().getValves();
        return Arrays.stream(valves).anyMatch(v -> v instanceof RemoteIpValve);
    }
}
