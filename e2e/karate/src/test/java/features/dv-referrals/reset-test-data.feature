@ignore
Feature: Reset test data helper (CURRENTLY UNUSABLE FROM KARATE — see below)

  # Since G-4.4 (2026-04-26) DELETE /api/v1/test/reset is @PlatformAdminOnly:
  # it requires a platform-operator JWT (iss=fabt-platform, mfaVerified=true),
  # the X-Platform-Justification header, and X-Confirm-Reset. A tenant admin
  # JWT receives 400 {"error":"missing_justification"}. Karate has no
  # platform-operator login helper yet (F21 follow-up; see
  # dv-address-policy.feature). Until that lands, callers MUST NOT rely on
  # this feature for isolation — make each scenario leave only terminal
  # state instead. This scenario now fails loudly on anything but 200 so a
  # future caller cannot mistake a rejected reset for a clean database.
  Scenario: Call test reset endpoint to clean stale data
    Given url baseUrl
    And path '/api/v1/test/reset'
    And header Authorization = adminAuthHeader
    And header X-Confirm-Reset = 'DESTROY'
    When method DELETE
    Then status 200
