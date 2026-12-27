Feature: DV Address Policy — Change Endpoint Safeguards

  Background:
    * url baseUrl
    * def tenantId = 'a0000000-0000-0000-0000-000000000001'

  Scenario: Policy change without confirmation header rejected
    * def operator = karate.callSingle('classpath:common/platform-operator.feature')
    * configure headers = operator.headers
    Given path '/api/v1/tenants', tenantId, 'dv-address-policy'
    And request { "policy": "NONE" }
    When method PUT
    Then status 400
    And match response.error contains 'X-Confirm-Policy-Change'

  Scenario: Policy change with invalid value rejected
    * def operator = karate.callSingle('classpath:common/platform-operator.feature')
    * configure headers = operator.headers
    Given path '/api/v1/tenants', tenantId, 'dv-address-policy'
    And header X-Confirm-Policy-Change = 'CONFIRM'
    And request { "policy": "INVALID_VALUE" }
    When method PUT
    Then status 400
    And match response.validPolicies contains 'ADMIN_AND_ASSIGNED'

  Scenario: Outreach worker cannot change policy
    * configure headers = { Authorization: '#(outreachAuthHeader)', 'X-Confirm-Policy-Change': 'CONFIRM' }
    Given path '/api/v1/tenants', tenantId, 'dv-address-policy'
    And request { "policy": "NONE" }
    When method PUT
    Then status 403

  # The successful change is left to the backend test DvAddressRedactionTest: it would alter the policy of the
  # shared dev-coc tenant while other features read DV addresses.
