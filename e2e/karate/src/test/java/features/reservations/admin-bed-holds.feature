Feature: Bed Maintenance — COC_ADMIN lists and releases bed holds (#101)

  Background:
    * url baseUrl
    # Own shelter per scenario: the shared seed shelter carries holds left by other features,
    # which skews beds_on_hold and release-all counts (feedback_isolated_test_data).
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    * def shelterName = 'Karate BedMaint ' + java.util.UUID.randomUUID().toString().substring(0, 8)
    Given path '/api/v1/shelters'
    And request { "name": "#(shelterName)", "addressStreet": "1 Maintenance Way", "addressCity": "Raleigh", "addressState": "NC", "addressZip": "27601", "dvShelter": false }
    When method POST
    Then status 201
    * def shelterId = response.id

  Scenario: Admin lists the hold, releases it with a reason, and beds_on_hold recomputes
    # Set availability
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/shelters', shelterId, 'availability'
    And request { "populationType": "FAMILY_WITH_CHILDREN", "bedsTotal": 4, "bedsOccupied": 1, "bedsOnHold": 0, "acceptingNewGuests": true }
    When method PATCH
    Then status 200

    # Outreach worker places a hold
    * configure headers = { Authorization: '#(outreachAuthHeader)' }
    Given path '/api/v1/reservations'
    And request { "shelterId": "#(shelterId)", "populationType": "FAMILY_WITH_CHILDREN" }
    When method POST
    Then status 201
    * def reservationId = response.id

    # Outreach worker cannot see the admin list
    Given path '/api/v1/admin/bed-holds'
    When method GET
    Then status 403

    # Admin sees it as ACTIVE with a CONSISTENT pair
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/admin/bed-holds'
    When method GET
    Then status 200
    * def mine = karate.filter(response.holds, function(h){ return h.reservationId == reservationId })
    And match mine == '#[1]'
    And match mine[0].state == 'ACTIVE'
    And match mine[0] !contains { heldForClientName: '#notnull' }
    * def pair = karate.filter(response.pairs, function(p){ return p.shelterId == shelterId && p.populationType == 'FAMILY_WITH_CHILDREN' })
    And match pair[0].state == 'CONSISTENT'
    And match pair[0].heldCount == pair[0].bedsOnHold

    # Reason is required
    Given path '/api/v1/admin/bed-holds', reservationId, 'release'
    And request { "reason": "" }
    When method POST
    Then status 400

    # Release with a reason
    Given path '/api/v1/admin/bed-holds', reservationId, 'release'
    And request { "reason": "Karate: bed needed tonight" }
    When method POST
    Then status 200
    And match response.status == 'CANCELLED'
    And match response.cancellationReason == 'Karate: bed needed tonight'
    And match response.cancelledByUserId == '#uuid'

    # Second release → 409
    Given path '/api/v1/admin/bed-holds', reservationId, 'release'
    And request { "reason": "again" }
    When method POST
    Then status 409

    # Hold gone from the list; snapshot back to zero on hold
    Given path '/api/v1/admin/bed-holds'
    When method GET
    Then status 200
    * def gone = karate.filter(response.holds, function(h){ return h.reservationId == reservationId })
    And match gone == '#[0]'

    Given path '/api/v1/shelters', shelterId
    When method GET
    Then status 200
    * def fam = karate.filter(response.availability, function(a){ return a.populationType == 'FAMILY_WITH_CHILDREN' })
    And match fam[0].bedsOnHold == 0

    # Teardown: hide this scenario's shelter from the capped (20) search so it cannot crowd other suites' results
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/shelters', shelterId, 'deactivate'
    And request { "reason": "TEMPORARY_CLOSURE", "confirmDv": false }
    When method PATCH
    Then status 200

  Scenario: Release-all cancels every hold for the pair in one call
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/shelters', shelterId, 'availability'
    And request { "populationType": "FAMILY_WITH_CHILDREN", "bedsTotal": 4, "bedsOccupied": 1, "bedsOnHold": 0, "acceptingNewGuests": true }
    When method PATCH
    Then status 200

    * configure headers = { Authorization: '#(outreachAuthHeader)' }
    Given path '/api/v1/reservations'
    And request { "shelterId": "#(shelterId)", "populationType": "FAMILY_WITH_CHILDREN" }
    When method POST
    Then status 201
    Given path '/api/v1/reservations'
    And request { "shelterId": "#(shelterId)", "populationType": "FAMILY_WITH_CHILDREN" }
    When method POST
    Then status 201

    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/admin/bed-holds/shelters', shelterId, 'FAMILY_WITH_CHILDREN', 'release-all'
    And request { "reason": "Karate: shelter closed early" }
    When method POST
    Then status 200
    And match response.released == 2
    And match response.failed == '#[0]'

    # Teardown: hide this scenario's shelter from the capped (20) search so it cannot crowd other suites' results
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/shelters', shelterId, 'deactivate'
    And request { "reason": "TEMPORARY_CLOSURE", "confirmDv": false }
    When method PATCH
    Then status 200
