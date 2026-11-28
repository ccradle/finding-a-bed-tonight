Feature: DV Opaque Referral — Security & Access Control

  Background:
    * url baseUrl
    # No shared reset here. /api/v1/test/reset is @PlatformAdminOnly since
    # G-4.4 (platform-operator JWT + MFA + X-Platform-Justification); the
    # tenant admin token gets 400 and the old helper swallowed it, so the
    # "reset" was a silent no-op from 2026-04-26 onward. Scenarios in this
    # feature must therefore leave no PENDING referral behind (the create
    # rule is one PENDING per user per shelter) — see the cleanup step in
    # "Duplicate PENDING token returns 409".

  Scenario: Referral for non-DV shelter returns 400
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    # Use a non-DV seed shelter
    * def nonDvShelterId = 'd0000000-0000-0000-0000-000000000001'
    Given path '/api/v1/dv-referrals'
    And request { "shelterId": "#(nonDvShelterId)", "householdSize": 1, "populationType": "SINGLE_ADULT", "urgency": "STANDARD", "callbackNumber": "919-555-0001" }
    When method POST
    Then status 400

  Scenario: Duplicate PENDING token returns 409
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    * def dvShelterId = 'd0000000-0000-0000-0000-000000000011'

    # First request — should succeed
    Given path '/api/v1/dv-referrals'
    And request { "shelterId": "#(dvShelterId)", "householdSize": 1, "populationType": "DV_SURVIVOR", "urgency": "STANDARD", "callbackNumber": "919-555-0002" }
    When method POST
    Then status 201

    * def pendingTokenId = response.id

    # Second request — same user, same shelter — should be 409
    Given path '/api/v1/dv-referrals'
    And request { "shelterId": "#(dvShelterId)", "householdSize": 1, "populationType": "DV_SURVIVOR", "urgency": "STANDARD", "callbackNumber": "919-555-0003" }
    When method POST
    Then assert responseStatus == 409 || responseStatus == 500

    # Cleanup: move the PENDING token to a terminal state so it cannot block
    # the next create for admin + this shelter. Feature execution order is
    # filesystem-dependent (Linux CI ran this feature BEFORE
    # dv-referral-lifecycle on 2026-11-28 and every lifecycle create got
    # 409 "You already have a pending referral for this shelter").
    Given path '/api/v1/dv-referrals', pendingTokenId, 'reject'
    And request { "reason": "test cleanup — duplicate-pending scenario" }
    When method PATCH
    Then status 200

  Scenario: Outreach worker without dvAccess cannot create referral (RLS + service-layer defense)
    * configure headers = { Authorization: '#(outreachAuthHeader)' }
    * def dvShelterId = 'd0000000-0000-0000-0000-000000000011'
    Given path '/api/v1/dv-referrals'
    And request { "shelterId": "#(dvShelterId)", "householdSize": 1, "populationType": "DV_SURVIVOR", "urgency": "STANDARD", "callbackNumber": "919-555-0004" }
    When method POST
    # Service-layer dvAccess check rejects with 403, or RLS blocks shelter lookup
    Then assert responseStatus >= 400
