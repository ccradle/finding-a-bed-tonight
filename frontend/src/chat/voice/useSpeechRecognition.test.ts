import { describe, expect, it } from 'vitest';
import { microphoneAllowedByPolicy } from './useSpeechRecognition';

describe('microphone and the page policy (#342)', () => {
  it('forbidden when the policy says so', () => {
    expect(microphoneAllowedByPolicy({ featurePolicy: { allowsFeature: (f: string) => f !== 'microphone' } })).toBe(false);
    expect(microphoneAllowedByPolicy({ permissionsPolicy: { allowsFeature: () => false } })).toBe(false);
  });

  it('allowed when the policy says so', () => {
    expect(microphoneAllowedByPolicy({ featurePolicy: { allowsFeature: (f: string) => f === 'microphone' } })).toBe(true);
  });

  it('asks about the microphone and nothing else', () => {
    const asked: string[] = [];
    microphoneAllowedByPolicy({ featurePolicy: { allowsFeature: (f: string) => { asked.push(f); return true; } } });
    expect(asked).toEqual(['microphone']);
  });

  it('a browser that cannot say is not treated as forbidden', () => {
    expect(microphoneAllowedByPolicy({})).toBe(true);
    expect(microphoneAllowedByPolicy(undefined)).toBe(true);
    expect(microphoneAllowedByPolicy({ featurePolicy: {} })).toBe(true);
    expect(microphoneAllowedByPolicy({ featurePolicy: { allowsFeature: () => { throw new Error('no'); } } })).toBe(true);
  });
});
