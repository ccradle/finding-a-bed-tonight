@ignore
Feature: Platform operator sign-in, second step (called by platform-operator.feature, which checks the status)

  Scenario: Send the one-time code
    Given url baseUrl
    And path '/api/v1/auth/platform/login/mfa-verify'
    And header Authorization = 'Bearer ' + verifyToken
    And request { code: '#(code)' }
    When method POST
