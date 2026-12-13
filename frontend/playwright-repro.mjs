const { chromium } = require('playwright');
(async () => {
  const loginResp = await fetch('http://127.0.0.1:8080/api/v1/auth/login', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email:'dv-outreach@dev.fabt.org', password:'admin123', tenantSlug:'dev-coc'})});
  const login = await loginResp.json();
  console.log('LOGIN_OK:', !!login.accessToken);
  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext();
  await context.addInitScript((token) => {
    localStorage.setItem('fabt_access_token', token.accessToken);
    localStorage.setItem('fabt_refresh_token', token.refreshToken);
  }, { accessToken: login.accessToken, refreshToken: login.refreshToken });
  const page = await context.newPage();
  const respPromise = page.waitForResponse(r => r.url().includes('/api/v1/dv-referrals/mine') && r.status()===200, {timeout: 15000});
  await page.goto('http://localhost:8081/', {waitUntil:'networkidle'});
  const resp = await respPromise;
  const referrals = await resp.json();
  console.log('REFERRALS_JSON:', JSON.stringify(referrals, null, 2));
  const snippet = await page.evaluate(() => {
    const el = document.querySelector('[data-testid^="reservation-shelter-link-"], [data-testid^="queued-hold-"], [data-testid^="shelter-card-"]');
    return el ? el.outerHTML : document.body.innerHTML.slice(0,5000);
  });
  console.log('DOM_SNIPPET:', snippet);
  await browser.close();
})();
