package org.fabt.reservation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;

import org.fabt.availability.repository.BedAvailabilityRepository;
import org.fabt.reservation.api.AdminBedHoldsController;
import org.fabt.reservation.api.AdminBedHoldsController.ReleaseAllResponse;
import org.fabt.reservation.api.AdminBedHoldsController.ReleaseRequest;
import org.fabt.reservation.domain.Reservation;
import org.fabt.reservation.service.ReservationService;
import org.fabt.shelter.service.ShelterService;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;

/**
 * Release-all partial-failure contract (bed-maintenance #101, design D2, task 4.4).
 * The race (a hold transitions between the fetch and its release) cannot be
 * forced through HTTP, so the loop is pinned here with a mocked service.
 */
class AdminBedHoldsControllerUnitTest {

    @Test
    void release_all_continues_past_a_failed_hold_and_summarises_only_successes() {
        ReservationService service = mock(ReservationService.class);
        AdminBedHoldsController controller = new AdminBedHoldsController(
                service, mock(BedAvailabilityRepository.class), mock(ShelterService.class));
        UUID shelterId = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        Reservation a = held(shelterId), b = held(shelterId), c = held(shelterId);
        when(service.findHeldByShelterAndPopulation(shelterId, "SINGLE_ADULT")).thenReturn(List.of(a, b, c));
        when(service.releaseHeldByAdmin(eq(b.getId()), eq(actor), anyString(), eq("all")))
                .thenThrow(new IllegalStateException("Reservation has cancelled"));
        Authentication auth = mock(Authentication.class);
        when(auth.getName()).thenReturn(actor.toString());

        ResponseEntity<ReleaseAllResponse> response = controller.releaseAll(
                shelterId, "SINGLE_ADULT", new ReleaseRequest("closing early"), auth);

        assertThat(response.getBody().released()).isEqualTo(2);
        assertThat(response.getBody().failed()).hasSize(1);
        assertThat(response.getBody().failed().get(0).reservationId()).isEqualTo(b.getId());
        verify(service).releaseHeldByAdmin(a.getId(), actor, "closing early", "all");
        verify(service).releaseHeldByAdmin(c.getId(), actor, "closing early", "all");
        verify(service).publishAdminReleaseSummary(shelterId, "SINGLE_ADULT", actor, "closing early", 2,
                List.of(a.getUserId(), c.getUserId()));
    }

    @Test
    void release_all_with_no_holds_publishes_no_summary() {
        ReservationService service = mock(ReservationService.class);
        AdminBedHoldsController controller = new AdminBedHoldsController(
                service, mock(BedAvailabilityRepository.class), mock(ShelterService.class));
        UUID shelterId = UUID.randomUUID();
        when(service.findHeldByShelterAndPopulation(shelterId, "SINGLE_ADULT")).thenReturn(List.of());
        Authentication auth = mock(Authentication.class);
        when(auth.getName()).thenReturn(UUID.randomUUID().toString());

        ResponseEntity<ReleaseAllResponse> response = controller.releaseAll(
                shelterId, "SINGLE_ADULT", new ReleaseRequest("nothing"), auth);

        assertThat(response.getBody().released()).isZero();
        verify(service, never()).publishAdminReleaseSummary(any(), any(), any(), any(), org.mockito.ArgumentMatchers.anyInt(), any());
    }

    private static Reservation held(UUID shelterId) {
        Reservation r = new Reservation();
        r.setId(UUID.randomUUID());
        r.setShelterId(shelterId);
        r.setUserId(UUID.randomUUID());
        r.setPopulationType("SINGLE_ADULT");
        return r;
    }
}
