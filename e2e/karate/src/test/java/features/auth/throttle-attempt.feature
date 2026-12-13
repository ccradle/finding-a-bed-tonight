@ignore
Feature: One login attempt, returning status + body (helper for throttle.feature)

  Scenario: attempt
    Given url loginUrl
    And request { tenantSlug: '#(tenantSlug)', email: '#(email)', password: '#(password)' }
    When method POST
    * def result = { status: '#(responseStatus)', body: '#(response)' }
