package org.fabt.observability;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Every {@code fabt_*} metric a Grafana dashboard queries must be one the code records (#357).
 * Eight of nine on the analytics dashboard were not, so its panels were empty and nothing said so.
 */
class GrafanaDashboardMetricsTest {

    private static final Path DASHBOARDS = Path.of("..", "grafana", "dashboards");
    private static final Path SOURCES = Path.of("src", "main", "java");
    private static final Pattern QUERIED = Pattern.compile("\\bfabt_[a-z0-9_]+");
    private static final Pattern RECORDED = Pattern.compile("\"(fabt[._][A-Za-z0-9._-]+)\"");
    /** What the Prometheus client appends to a meter's name. */
    private static final Pattern SUFFIX = Pattern.compile("(_seconds)?(_bucket|_count|_sum|_max)?$|_total$");

    @Test
    @DisplayName("every fabt_* metric named in a dashboard is recorded by the code")
    void dashboardsQueryOnlyRecordedMetrics() throws IOException {
        Set<String> recorded = find(SOURCES, ".java", RECORDED, 1).stream()
                .map(name -> name.replace('.', '_').replace('-', '_'))
                // the client strips these reserved endings from the name and adds its own
                .flatMap(name -> Stream.of(name, name.replaceAll("_(total|created|seconds)$", "")))
                .collect(Collectors.toSet());
        Set<String> queried = find(DASHBOARDS, ".json", QUERIED, 0);
        assertThat(queried).as("dashboards were found").hasSizeGreaterThan(20);

        Set<String> missing = queried.stream()
                .filter(name -> !recorded.contains(name) && !recorded.contains(SUFFIX.matcher(name).replaceFirst("")))
                .collect(Collectors.toCollection(TreeSet::new));
        assertThat(missing).as("queried by a dashboard but never recorded").isEmpty();
    }

    private static Set<String> find(Path root, String extension, Pattern pattern, int group) throws IOException {
        Set<String> found = new TreeSet<>();
        try (Stream<Path> files = Files.walk(root)) {
            for (Path file : files.filter(f -> f.toString().endsWith(extension)).toList()) {
                pattern.matcher(Files.readString(file)).results().forEach(m -> found.add(m.group(group)));
            }
        }
        return found;
    }
}
