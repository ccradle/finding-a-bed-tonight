/**
 * Query-string slots the chat's "Open in form" link may carry (design D9). Recognised values only,
 * never typed text: the page address is sent to the server as the Referer. Exported for tests.
 */
export function parseSearchDeepLink(search: string): {
  pop?: string; county?: string; types: string[];
  petsAllowed: boolean; wheelchairAccessible: boolean; acceptsFelonies: boolean; any: boolean;
} {
  const p = new URLSearchParams(search);
  const pop = p.get('pop') || undefined;
  const county = p.get('county') || undefined;
  const types = (p.get('types') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const petsAllowed = p.get('petsAllowed') === 'true';
  const wheelchairAccessible = p.get('wheelchairAccessible') === 'true';
  const acceptsFelonies = p.get('acceptsFelonies') === 'true';
  return { pop, county, types, petsAllowed, wheelchairAccessible, acceptsFelonies, any: Boolean(pop || county || types.length || petsAllowed || wheelchairAccessible || acceptsFelonies) };
}
