/**
 * Sign-in button colours for outside identity providers (OpenSpec brand-refresh, D5).
 *
 * These are set by each provider's branding rules, not by our theme: a Google or Microsoft
 * button must look the same in light and dark and on every site. That is why they are fixed
 * values here and not colour tokens. Do not add our own colours to this file.
 */
export interface ProviderButtonStyle {
  background: string;
  text: string;
  /** Border colour, or null for no border. */
  border: string | null;
}

export const googleButton: ProviderButtonStyle = { background: '#ffffff', text: '#3c4043', border: '#dadce0' };
export const microsoftButton: ProviderButtonStyle = { background: '#2f2f2f', text: '#ffffff', border: null };
/** Any other provider: a neutral light button. The caller supplies a themed border. */
export const genericProviderButton: Omit<ProviderButtonStyle, 'border'> = { background: '#ffffff', text: '#374151' };
