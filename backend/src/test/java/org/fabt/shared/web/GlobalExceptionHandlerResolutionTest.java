package org.fabt.shared.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Method;
import java.util.List;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.context.support.StaticMessageSource;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.method.annotation.ExceptionHandlerMethodResolver;

/**
 * Issue #219 — a client that drops an SSE/async response must not surface as an
 * ERROR "Unhandled exception" plus a failed JSON write onto text/event-stream.
 *
 * Two facts are pinned here, both without a Spring context:
 * <ol>
 *   <li>Spring's resolver picks {@code handleAsyncRequestNotUsable} over the
 *       {@code Exception.class} catch-all for {@link AsyncRequestNotUsableException}
 *       (resolution is by exception-type distance).</li>
 *   <li>That handler logs below WARN and writes nothing to the response.</li>
 * </ol>
 */
@DisplayName("GlobalExceptionHandler — async client disconnect is routine, not an ERROR (#219)")
class GlobalExceptionHandlerResolutionTest {

    @Test
    void asyncRequestNotUsable_resolvesToTheSpecificHandler_notTheCatchAll() {
        ExceptionHandlerMethodResolver resolver = new ExceptionHandlerMethodResolver(GlobalExceptionHandler.class);
        Method m = resolver.resolveMethod(new AsyncRequestNotUsableException("ServletResponse failed to flushBuffer: Broken pipe"));
        assertThat(m).isNotNull();
        assertThat(m.getName()).isEqualTo("handleAsyncRequestNotUsable");
        assertThat(m.getReturnType()).isEqualTo(void.class);
    }

    @Test
    void handler_logsBelowWarn_andWritesNoBody() {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        ListAppender<ILoggingEvent> captured = new ListAppender<>();
        captured.start();
        logger.addAppender(captured);
        try {
            SimpleMeterRegistry registry = new SimpleMeterRegistry();
            GlobalExceptionHandler handler = new GlobalExceptionHandler(new StaticMessageSource(), registry, event -> { });
            MockHttpServletResponse response = new MockHttpServletResponse();
            response.setContentType("text/event-stream");

            handler.handleAsyncRequestNotUsable(
                    new AsyncRequestNotUsableException("ServletResponse failed to flushBuffer: Broken pipe"), response);

            assertThat(response.getContentAsByteArray()).as("nothing written onto the dead stream").isEmpty();
            assertThat(response.getStatus()).isEqualTo(200);
            List<ILoggingEvent> warnOrWorse = captured.list.stream()
                    .filter(e -> e.getLevel().isGreaterOrEqual(Level.WARN)).toList();
            assertThat(warnOrWorse).as("no WARN/ERROR for a routine disconnect").isEmpty();
            assertThat(registry.find("fabt.http.async_client_disconnect.count").counter().count()).isEqualTo(1.0);
            assertThat(registry.find("fabt.error.unhandled.count").counter()).as("catch-all counter untouched").isNull();
        } finally {
            logger.detachAppender(captured);
        }
    }
}
