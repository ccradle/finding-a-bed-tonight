package org.fabt.availability.service;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

/**
 * Finds a ZIP code, city or county by name so a search can start "near" it.
 *
 * <p>The table is bundled with the application (US Census Bureau Gazetteer, built by
 * {@code scripts/build-places-data.py}); no outside service is called. A match's point is the
 * centre of its area, which is coarse on purpose.
 *
 * <p>The text a person types here says where they are. It is never logged.
 */
@Service
public class PlaceLookupService {

    private static final Logger log = LoggerFactory.getLogger(PlaceLookupService.class);

    public static final int MAX_QUERY_LENGTH = 60;
    public static final int MAX_MATCHES = 8;

    private static final java.util.regex.Pattern FIVE_DIGITS =
            java.util.regex.Pattern.compile("(?:^| )(\\d{5})(?: |$)");

    public record Place(String kind, String name, double latitude, double longitude) {}

    private record Entry(Place place, String key) {}

    private final List<Entry> entries;

    public PlaceLookupService(@Value("${fabt.places.states:NC}") List<String> states) {
        List<Entry> loaded = new ArrayList<>();
        for (String state : states) {
            String code = state.trim().toUpperCase(Locale.ROOT);
            if (!code.matches("[A-Z]{2}")) {
                throw new IllegalStateException("fabt.places.states takes two-letter state codes");
            }
            loaded.addAll(read("places/" + code + ".tsv"));
        }
        if (loaded.isEmpty()) {
            throw new IllegalStateException("fabt.places.states names no state; place lookup needs at least one");
        }
        this.entries = List.copyOf(loaded);
        log.info("Place lookup loaded {} places for {}", entries.size(), states);
    }

    private static List<Entry> read(String path) {
        ClassPathResource resource = new ClassPathResource(path);
        if (!resource.exists()) {
            throw new IllegalStateException("No bundled place table at " + path
                    + "; build it with scripts/build-places-data.py");
        }
        List<Entry> out = new ArrayList<>();
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(resource.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            int number = 0;
            while ((line = reader.readLine()) != null) {
                number++;
                if (line.isBlank() || line.startsWith("#")) {
                    continue;
                }
                String[] cells = line.split("\t");
                try {
                    Place place = new Place(cells[0], cells[1],
                            Double.parseDouble(cells[2]), Double.parseDouble(cells[3]));
                    out.add(new Entry(place, key(place.name())));
                } catch (RuntimeException e) {
                    throw new IllegalStateException("Bad row in " + path + " at line " + number, e);
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return out;
    }

    /** Lower case, accents and punctuation removed, so "winston salem" finds "Winston-Salem, NC". */
    static String key(String text) {
        String plain = Normalizer.normalize(text, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        String words = plain.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim();
        // one spelling for the usual abbreviations: "saint pauls" finds "St. Pauls"
        return (" " + words + " ").replace(" saint ", " st ").replace(" mount ", " mt ")
                .replace(" fort ", " ft ").trim();
    }

    /**
     * Up to {@link #MAX_MATCHES} places. Digits match ZIP codes by prefix (three digits or more).
     * Words match names: an exact name first, then names that start with the text, then names
     * with a word that starts with it. Fewer than two characters match nothing.
     */
    public List<Place> find(String query) {
        if (query == null || query.length() > MAX_QUERY_LENGTH) {
            return List.of();
        }
        String typed = key(query);
        // "28801 1234" (ZIP+4) and "asheville 28801": the five digits say it all
        java.util.regex.Matcher zip = FIVE_DIGITS.matcher(typed);
        String q = zip.find() ? zip.group(1) : typed;
        if (q.matches("\\d{3,5}")) {
            return entries.stream().filter(e -> e.place().kind().equals("ZIP") && e.key().startsWith(q))
                    .limit(MAX_MATCHES).map(Entry::place).toList();
        }
        if (q.length() < 2 || q.matches("\\d+")) {
            return List.of();
        }
        List<Place> exact = new ArrayList<>();
        List<Place> starts = new ArrayList<>();
        List<Place> word = new ArrayList<>();
        for (Entry e : entries) {
            if (e.place().kind().equals("ZIP")) {
                continue;
            }
            String k = e.key();
            // every name ends with its state code: "asheville nc"
            String bare = k.substring(0, Math.max(0, k.length() - 3));
            if (k.equals(q) || bare.equals(q) || bare.equals(q + " county")) {
                exact.add(e.place());
            } else if (k.startsWith(q)) {
                starts.add(e.place());
            } else if (k.contains(" " + q)) {
                word.add(e.place());
            }
        }
        List<Place> all = new ArrayList<>(exact);
        all.addAll(starts);
        all.addAll(word);
        return all.size() > MAX_MATCHES ? List.copyOf(all.subList(0, MAX_MATCHES)) : all;
    }
}
