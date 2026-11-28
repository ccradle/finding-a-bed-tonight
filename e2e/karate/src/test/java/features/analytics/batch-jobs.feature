Feature: Batch Jobs — API Management

  Background:
    * url baseUrl

  Scenario: Admin can list batch jobs
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    Given path '/api/v1/batch/jobs'
    When method GET
    Then status 200
    And match response == '#array'
    And match each response contains { jobName: '#string', cron: '#string', enabled: '#boolean' }

  Scenario: Admin can view execution history
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    Given path '/api/v1/batch/jobs/dailyAggregation/executions'
    When method GET
    Then status 200
    And match response == '#array'

  # @ignore 2026-11-28: endpoint is @PlatformAdminOnly since G-4.3/G-4.4 (1e1498d,
  # 2026-04-25). It needs a platform-operator JWT (iss=fabt-platform, mfaVerified)
  # + X-Platform-Justification; a tenant-admin JWT gets 400 missing_justification.
  # Karate has no platform-operator login helper yet (F21 follow-up). Behaviour is
  # covered by backend ITs: PlatformAdminAccessAspectTest (CANARY_PATH = /api/v1/batch/jobs/test-job/run: justification + MFA gates) and AnalyticsIntegrationTest (/api/v1/batch/jobs). Re-enable when the F21 helper lands.
  @ignore
  Scenario: Platform admin can trigger manual run
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    Given path '/api/v1/batch/jobs/dailyAggregation/run'
    And request {}
    When method POST
    Then status 200
    And match response contains { status: 'triggered' }

  Scenario: COC Admin cannot trigger manual run
    * configure headers = { Authorization: '#(cocadminAuthHeader)' }
    Given path '/api/v1/batch/jobs/dailyAggregation/run'
    And request {}
    When method POST
    Then status 403
