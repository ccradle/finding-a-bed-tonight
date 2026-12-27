package org.fabt.availability.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.fabt.analytics.service.BedSearchLogger;
import org.fabt.availability.domain.BedSearchRequest;
import org.fabt.availability.domain.BedSearchResult;
import org.fabt.availability.repository.BedAvailabilityRepository;
import org.fabt.observability.ObservabilityMetrics;
import org.fabt.shared.cache.TenantScopedCacheService;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.domain.ShelterConstraints;
import org.fabt.shelter.repository.ShelterConstraintsRepository;
import org.fabt.shelter.service.ShelterService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * #391: a search reads the rules of all shelters in one query. The stored facts, the shelter without
 * rules and the DV shelter are covered against a real database in BedSearchResultFactsIntegrationTest.
 */
@DisplayName("Bed search reads shelter rules in one query, and each shelter keeps its own")
class BedSearchRulesLookupTest {

    @Test
    void oneQuery_andEachShelterKeepsItsOwnRules() {
        List<Shelter> shelters = new ArrayList<>();
        List<ShelterConstraints> rules = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            Shelter shelter = new Shelter();
            shelter.setId(UUID.randomUUID());
            shelter.setName("Shelter " + i);
            shelter.setActive(i != 5);
            shelters.add(shelter);
            if (i != 4) {
                ShelterConstraints c = new ShelterConstraints();
                c.setShelterId(shelter.getId());
                c.setMaxStayDays(i);
                // The database may answer in any order.
                rules.addFirst(c);
            }
        }
        ShelterService shelterService = mock(ShelterService.class);
        when(shelterService.findByTenantId()).thenReturn(shelters);
        ShelterConstraintsRepository repository = mock(ShelterConstraintsRepository.class);
        when(repository.findAllById(any())).thenReturn(rules);
        ObservabilityMetrics metrics = new ObservabilityMetrics(new SimpleMeterRegistry());
        BedSearchService service = new BedSearchService(mock(BedAvailabilityRepository.class), shelterService, repository,
                mock(TenantScopedCacheService.class), metrics,
                mock(BedSearchLogger.class), new AcceptsFeloniesEvaluator(new ObjectMapper(), metrics));

        List<BedSearchResult> results = new ArrayList<>();
        TenantContext.runWithContext(UUID.randomUUID(), false, () ->
                results.addAll(service.search(new BedSearchRequest(null, null, null, null, null, null, null), false).results()));

        Map<String, String> stayByName = results.stream().collect(Collectors.toMap(BedSearchResult::shelterName,
                r -> r.constraints() == null ? "no rules" : String.valueOf(r.constraints().maxStayDays())));
        assertThat(stayByName).containsExactlyInAnyOrderEntriesOf(Map.of("Shelter 0", "0", "Shelter 1", "1",
                "Shelter 2", "2", "Shelter 3", "3", "Shelter 4", "no rules"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Iterable<UUID>> asked = ArgumentCaptor.forClass(Iterable.class);
        verify(repository).findAllById(asked.capture());
        assertThat(asked.getValue()).as("the shelters in use, once").containsExactlyInAnyOrderElementsOf(
                shelters.subList(0, 5).stream().map(Shelter::getId).toList());
        verify(repository, never()).findById(any());
    }
}
