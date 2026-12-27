@ignore
Feature: Platform operator sign-in — returns headers for @PlatformAdminOnly endpoints

  # Call with karate.callSingle(...), so a run signs in once: the server accepts each one-time code only once.
  # The account (id 0fa3 in infra/scripts/seed-data.sql) belongs to the API tests alone. Dev and CI only.
  Scenario: Sign in with password and one-time code
    * def secret = 'JBSWY3DPEHPK3PXP'
    * def Totp = Java.type('common.Totp')
    Given url baseUrl
    And path '/api/v1/auth/platform/login'
    And request { email: 'platform-api@dev.fabt.org', password: 'admin123' }
    When method POST
    Then status 200
    And match response.scope == 'mfa-verify'
    * def verify = function(code) { return karate.call('classpath:common/platform-operator-code.feature', { verifyToken: response.token, code: code }) }
    * def first = verify(Totp.now(secret))
    # A run started just after another one gets the code that was already used: wait for the next one, once.
    * def result = first.responseStatus == 401 ? verify(Totp.next(secret)) : first
    * match result.responseStatus == 200
    * def headers = { Authorization: '#("Bearer " + result.response.token)', 'X-Platform-Justification': 'Karate API test run' }
