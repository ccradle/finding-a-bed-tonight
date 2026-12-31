import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One-utterance browser speech recognition (chat-command-interface design D10,
 * task 7.1). Feeds the same parser as typed text; nothing here is sent to FABT.
 *
 * - Hidden entirely when the Web Speech API is absent (`supported === false`).
 * - Hidden as well when the page's Permissions-Policy forbids the microphone (#342).
 * - `lang` comes from the UI locale (en-US / es-US), `interimResults` off.
 * - Requests on-device processing (`processLocally`) where the browser exposes it
 *   (desktop Chrome 139+, Edge). Android Chrome and iOS Safari are cloud-based:
 *   `onDevice === false` so the control can carry the disclosure (task 7.2).
 */
type RecognitionCtor = new () => SpeechRecognitionLike;

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  processLocally?: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Whether the page may use the microphone at all. The site's `Permissions-Policy`
 * header decides this before any prompt: with `microphone=()` the browser refuses
 * every request, so a microphone button would only ever fail (#342).
 *
 * Chromium browsers can say what the policy allows. Where the browser cannot say
 * (Safari, Firefox), the answer is "not known to be forbidden" and the button stays.
 */
export function microphoneAllowedByPolicy(doc: unknown = typeof document === 'undefined' ? undefined : document): boolean {
  const d = doc as { featurePolicy?: { allowsFeature?: (feature: string) => boolean }; permissionsPolicy?: { allowsFeature?: (feature: string) => boolean } } | undefined;
  const policy = d?.permissionsPolicy ?? d?.featurePolicy;
  if (!policy || typeof policy.allowsFeature !== 'function') return true;
  try { return policy.allowsFeature('microphone') !== false; } catch { return true; }
}

export interface SpeechState {
  supported: boolean;
  /** true = on-device requested and accepted; false = vendor service; null = unknown until first start */
  onDevice: boolean | null;
  listening: boolean;
  error: string | null;
}

export function useSpeechRecognition(onTranscript: (text: string) => void): SpeechState & { start: (lang: 'en' | 'es') => void; stop: () => void } {
  const ctor = getCtor();
  const [state, setState] = useState<SpeechState>(() => {
    // Capability probe without starting anything: a browser that exposes
    // `processLocally` on a fresh recogniser can be asked for on-device processing,
    // so the control can carry the right label before the first press.
    let onDevice: boolean | null = null;
    if (ctor) { try { onDevice = 'processLocally' in new ctor(); } catch { onDevice = null; } }
    return { supported: ctor !== null && microphoneAllowedByPolicy(), onDevice, listening: false, error: null };
  });
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const cbRef = useRef(onTranscript);
  cbRef.current = onTranscript;

  useEffect(() => () => { recRef.current?.abort(); }, []);

  const start = useCallback((lang: 'en' | 'es') => {
    const Ctor = getCtor();
    if (!Ctor || !microphoneAllowedByPolicy()) return;
    recRef.current?.abort();
    const rec = new Ctor();
    recRef.current = rec;
    rec.lang = lang === 'es' ? 'es-US' : 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    let onDevice: boolean | null = false;
    if ('processLocally' in rec) {
      try { rec.processLocally = true; onDevice = true; } catch { onDevice = false; }
    }
    rec.onresult = (ev) => {
      const t = ev.results[0]?.[0]?.transcript?.trim();
      if (t) cbRef.current(t);
    };
    rec.onerror = (ev) => {
      // on-device model missing for this language: retry once through the vendor service
      if (onDevice && (ev.error === 'language-not-supported' || ev.error === 'not-allowed' && rec.processLocally)) {
        try { rec.processLocally = false; onDevice = false; rec.start(); setState((s) => ({ ...s, onDevice: false })); return; } catch { /* fall through */ }
      }
      setState((s) => ({ ...s, listening: false, error: ev.error }));
    };
    rec.onend = () => setState((s) => ({ ...s, listening: false }));
    setState({ supported: true, onDevice, listening: true, error: null });
    try { rec.start(); } catch (e) { setState((s) => ({ ...s, listening: false, error: e instanceof Error ? e.message : 'start-failed' })); }
  }, []);

  const stop = useCallback(() => { recRef.current?.stop(); }, []);

  return { ...state, start, stop };
}
