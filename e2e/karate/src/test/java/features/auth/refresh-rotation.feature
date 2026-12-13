Feature: Refresh-token rotation and logout (auth-brute-force-and-refresh-rotation, #248)

  # Uses a dedicated user so the shared admin's families (karate-config logs in
  # three roles at startup) are never revoked by these scenarios.

  Background:
    * url baseUrl
    * def userEmail = 'karate-rotation-' + java.lang.System.currentTimeMillis() + '@dev.fabt.org'
    * def userPassword = 'Karate-Rotation-Passw0rd!'
    * configure headers = { Authorization: '#(adminAuthHeader)' }
    Given path '/api/v1/users'
    And request { email: '#(userEmail)', displayName: 'Karate Rotation User', password: '#(userPassword)', roles: ['OUTREACH_WORKER'] }
    When method POST
    Then status 201
    * configure headers = null
    Given path '/api/v1/auth/login'
    And request { tenantSlug: '#(tenantSlug)', email: '#(userEmail)', password: '#(userPassword)' }
    When method POST
    Then status 200
    * def firstRefresh = response.refreshToken
    # Pure-JS base64url decode of the JWT payload: Karate 2.0's JS engine cannot construct
    # java.lang.String from byte[], so Java's Base64 decoder is unusable from here.
    * def jti =
    """
    function(t) {
      var x = '' + t;
      var a = x.indexOf('.');
      var s = x.substring(a + 1, x.indexOf('.', a + 1)).replace(/-/g, '+').replace(/_/g, '/');   // split() here is Java-regex split, so avoid it
      var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      var out = '';
      var buf = 0;
      var bits = 0;
      for (var i = 0; i < s.length; i++) {
        var v = chars.indexOf(s.charAt(i));
        if (v < 0) continue;
        buf = ((buf << 6) | v) & 0xffffff; bits += 6;
        if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 255); }
      }
      return JSON.parse(out).jti;
    }
    """

  Scenario: refresh rotates (new jti, same family); the replay within the leeway returns the same successor
    Given path '/api/v1/auth/refresh'
    And request { refreshToken: '#(firstRefresh)' }
    When method POST
    Then status 200
    And match response.accessToken == '#notnull'
    And match response.refreshToken == '#notnull'
    * def second = response.refreshToken
    * assert second != firstRefresh
    * assert jti(second) != jti(firstRefresh)

    # Replay of the consumed token inside the 10 s leeway: 200, byte-identical successor
    Given path '/api/v1/auth/refresh'
    And request { refreshToken: '#(firstRefresh)' }
    When method POST
    Then status 200
    And match response.refreshToken == second

    # The winner's token still rotates normally
    Given path '/api/v1/auth/refresh'
    And request { refreshToken: '#(second)' }
    When method POST
    Then status 200
    * assert response.refreshToken != second

  # The demo-profile DemoGuardFilter is not active in the Karate CI run; its public-path
  # allowlisting of POST /auth/logout (#254) is pinned by DemoGuardIntegrationTest instead.
  Scenario: logout returns 204 for a known token and the token is then rejected; unknown and garbage tokens also 204
    Given path '/api/v1/auth/logout'
    And request { refreshToken: '#(firstRefresh)' }
    When method POST
    Then status 204

    Given path '/api/v1/auth/refresh'
    And request { refreshToken: '#(firstRefresh)' }
    When method POST
    Then status 401
    And match response == { message: 'Invalid refresh token' }

    Given path '/api/v1/auth/logout'
    And request { refreshToken: 'not.a.token' }
    When method POST
    Then status 204

    Given path '/api/v1/auth/logout'
    And request { refreshToken: '#(firstRefresh)' }
    When method POST
    Then status 204

  Scenario: an access token is not accepted as a refresh token
    Given path '/api/v1/auth/login'
    And request { tenantSlug: '#(tenantSlug)', email: '#(userEmail)', password: '#(userPassword)' }
    When method POST
    Then status 200
    * def access = response.accessToken
    Given path '/api/v1/auth/refresh'
    And request { refreshToken: '#(access)' }
    When method POST
    Then status 401
