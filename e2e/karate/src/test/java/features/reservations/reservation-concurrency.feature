Feature: Reservation Concurrency — Last Bed Race

  Background:
    * url baseUrl
    * def shelterId = 'd0000000-0000-0000-0000-000000000004'

  Scenario: Concurrent reservation for last bed — one succeeds, one fails
    # beds_on_hold is server-managed (787a66c). Read the current held count so
    # the setup lands on exactly 1 free bed regardless of holds left by other
    # scenarios or earlier runs; then release our own hold at the end.
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/shelters', shelterId
    When method GET
    Then status 200
    * def singleAdult = karate.filter(response.availability, function(a){ return a.populationType == 'SINGLE_ADULT' })
    * def currentHeld = singleAdult.length > 0 ? singleAdult[0].bedsOnHold : 0
    * def occupied = 40 - 1 - currentHeld

    Given path '/api/v1/shelters', shelterId, 'availability'
    And request { "populationType": "SINGLE_ADULT", "bedsTotal": 40, "bedsOccupied": "#(occupied)", "acceptingNewGuests": true }
    When method PATCH
    Then status 200
    And match response.bedsAvailable == 1

    # First reservation should succeed
    * configure headers = { Authorization: '#(outreachAuthHeader)' }
    Given path '/api/v1/reservations'
    And request { "shelterId": "#(shelterId)", "populationType": "SINGLE_ADULT" }
    When method POST
    Then status 201
    * def heldReservationId = response.id

    # Second reservation should fail — 0 beds available after first hold
    Given path '/api/v1/reservations'
    And request { "shelterId": "#(shelterId)", "populationType": "SINGLE_ADULT" }
    When method POST
    # Should get 400 (IllegalStateException: no beds available)
    Then assert responseStatus >= 400

    # Cleanup: release our own hold so repeated runs (and later scenarios on the
    # same seed shelter) do not inherit a phantom held bed. /api/v1/test/reset
    # cannot be used from Karate since G-4.4 (see dv-referrals/reset-test-data.feature).
    Given path '/api/v1/reservations', heldReservationId, 'cancel'
    When method PATCH
    Then status 200
    And match response.status == 'CANCELLED'
