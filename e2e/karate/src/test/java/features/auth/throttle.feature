Feature: Per-account login throttle (auth-brute-force-and-refresh-rotation, #247)

  # Lite profile: bucket4j is OFF, so these scenarios assert only the per-account
  # 401 behaviour and never a 429. The drill user is created here so no seed user
  # the Playwright smoke relies on ever enters a cooldown.

  Background:
    * url baseUrl
    * def victimEmail = 'karate-throttle-' + java.lang.System.currentTimeMillis() + '@dev.fabt.org'
    * def victimPassword = 'Karate-Throttle-Passw0rd!'
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    Given path '/api/v1/users'
    And request { email: '#(victimEmail)', displayName: 'Karate Throttle Victim', password: '#(victimPassword)', roles: ['OUTREACH_WORKER'] }
    When method POST
    Then status 201
    * def victimId = response.id
    * configure headers = null

  Scenario: five wrong passwords then a correct one inside the cooldown are all 401 with the generic body; admin reset restores access
    * def attempt =
      """
      function(pw) {
        var r = karate.call('classpath:features/auth/throttle-attempt.feature', { loginUrl: loginUrl, tenantSlug: tenantSlug, email: victimEmail, password: pw });
        return r.result;
      }
      """
    * def results = karate.repeat(5, function(i){ return attempt('wrong-' + i) })
    * match each results == { status: 401, body: { message: 'Invalid credentials' } }
    # 6th: correct password within the 5 s cooldown — refused without evaluation, identical body
    * def sixth = attempt(victimPassword)
    * match sixth == { status: 401, body: { message: 'Invalid credentials' } }

    # Admin reset clears the throttle state and revokes refresh families
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    Given path '/api/v1/users/' + victimId + '/reset-password'
    And request { newPassword: 'Karate-Reset-Passw0rd!' }
    When method POST
    Then status 200
    * configure headers = null

    Given path '/api/v1/auth/login'
    And request { tenantSlug: '#(tenantSlug)', email: '#(victimEmail)', password: 'Karate-Reset-Passw0rd!' }
    When method POST
    Then status 200
    And match response.accessToken == '#notnull'
    And match response.refreshToken == '#notnull'

  Scenario: unknown tenant, unknown email and wrong password return the same body and no Retry-After
    Given path '/api/v1/auth/login'
    And request { tenantSlug: 'no-such-tenant', email: '#(victimEmail)', password: '#(victimPassword)' }
    When method POST
    Then status 401
    And match response == { message: 'Invalid credentials' }
    And match responseHeaders['Retry-After'] == '#notpresent'

    Given path '/api/v1/auth/login'
    And request { tenantSlug: '#(tenantSlug)', email: 'nobody-here@dev.fabt.org', password: '#(victimPassword)' }
    When method POST
    Then status 401
    And match response == { message: 'Invalid credentials' }

    Given path '/api/v1/auth/login'
    And request { tenantSlug: '#(tenantSlug)', email: '#(victimEmail)', password: 'definitely-wrong' }
    When method POST
    Then status 401
    And match response == { message: 'Invalid credentials' }
