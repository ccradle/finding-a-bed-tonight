import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import { useIntl } from 'react-intl';
import { useChatDialogue } from '../useChatDialogue';
import { useChatText } from '../useChatText';
import type { Chip, Message, Note } from '../dialogue/types';
import { Chips } from './Chips';
import { isStateChanging } from './chipHelpers';
import { RecapCardView } from './RecapCard';
import { ResultCards } from './ResultCards';
import { listOf } from '../dialogue/lists';
import { screeningTarget } from '../dialogue/context';
import { useSpeechRecognition } from '../voice/useSpeechRecognition';
import type { BedSearchResult } from '../actions/actions';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';

const MOBILE_BREAKPOINT = 768;

/** The numbers in the danger line. The padding makes a full-height target without making the line taller, so the text box stays on a small screen. */
// 16px above and below: the text is at least 12px tall in any font, so the tap area is at least 44px (WCAG 2.5.5).
// Padding on an inline link does not move the lines around it.
const dangerLink = { padding: '16px 0', whiteSpace: 'nowrap', color: color.primaryText, fontWeight: weight.semibold } as const;

/**
 * The chat sheet (tasks 6.1, 6.7, 6.8, 6.10; design D12/D13).
 *
 * - `role="dialog" aria-modal="true"`, focus trap and focus restore modelled on HoldDialog.
 * - `role="log" aria-live="polite"` append-only message list; errors are assertive.
 * - Bottom sheet under 768 px with the composer and first chip row anchored to the
 *   bottom (100dvh + safe-area inset); a 420 px right panel above that width.
 * - Escape closes from any state. Focus goes to the composer after each bot turn,
 *   or to Confirm when a recap card appears (three-tap target).
 * - Offline: state-changing chips are disabled with one explanatory line.
 * - Motion uses --motion-duration, which collapses to 0ms under reduced motion.
 */
export default function ChatSheet({ open, onClose, returnFocusTo }: {
  open: boolean;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const intl = useIntl();
  const tx = useChatText();
  const { state, busy, dispatch, navigate, locale } = useChatDialogue({ open, onClose });

  const [draft, setDraft] = useState('');

  // Voice (D10, tasks 7.1/7.2, DV lockout 5.2): one utterance into the same parser.
  const voiceOff = useRef(false);
  const speech = useSpeechRecognition((transcript) => {
    if (voiceOff.current) return; // it was listening when a DV answer came on screen: what it heard is dropped
    setDraft(transcript);
    dispatch({ type: 'utterance', text: transcript });
    setDraft('');
  });
  const [micNotice, setMicNotice] = useState(false);
  // a screening request being answered here keeps voice off from its first question to its end
  const dvOnScreen = ('intent' in state.phase && state.phase.intent === 'request_referral') || state.messages.some((m) => {
    if (m.sensitive) return true;
    if (m.from !== 'bot') return false;
    const key = typeof m.text === 'string' ? '' : m.text.key;
    if (key === 'chat.dv.referralRequired' || key === 'chat.rules.dv' || key === 'chat.result.referrals' || key === 'chat.result.referralSent' || key.startsWith('chat.referral.')) return true;
    // a card shown again by a follow-up counts as much as the list it came from
    return listOf(m) === 'search' && (m.results as BedSearchResult[]).some((r) => r.dvShelter);
  });
  const { listening, stop } = speech;
  useEffect(() => {
    voiceOff.current = dvOnScreen;
    if (dvOnScreen && listening) stop();
  }, [dvOnScreen, listening, stop]);
  const startMic = () => {
    if (speech.listening) { speech.stop(); return; }
    if (speech.onDevice !== true && !localStorage.getItem('fabt.chat.micNoticeShown')) {
      localStorage.setItem('fabt.chat.micNoticeShown', '1');
      setMicNotice(true);
    }
    speech.start(locale);
  };

  const [isMobile, setIsMobile] = useState(() => window.innerWidth < MOBILE_BREAKPOINT);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [visible, setVisible] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const messages = state.messages;
  const last = messages[messages.length - 1];
  const lastBot = [...messages].reverse().find((m) => m.from === 'bot');
  const currentIntent = 'intent' in state.phase ? state.phase.intent : undefined;
  const online = state.ctx.online;

  // Slide in on the frame after opening; restore focus on close. `shown` is derived so that a closed
  // sheet is never in the slid-in position, whatever the flag still says; the flag is cleared on the
  // next frame so the next open slides in again.
  const shown = open && visible;
  useEffect(() => {
    if (!open) returnFocusTo?.current?.focus?.();
    const t = requestAnimationFrame(() => setVisible(open));
    return () => cancelAnimationFrame(t);
  }, [open, returnFocusTo]);

  // After every bot turn: scroll the log and move focus (Confirm when a card appeared, else composer).
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => {
      logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
      if (last?.from === 'bot' && last.card) confirmRef.current?.focus();
      else inputRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [open, messages.length, last]);

  if (!open) return null;

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !sheetRef.current) return;
    const tabbables = sheetRef.current.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (tabbables.length === 0) return;
    const first = tabbables[0];
    const lastEl = tabbables[tabbables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey && active === first) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && active === lastEl) { e.preventDefault(); first.focus(); }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = draft.trim();
    if (!t || busy) return;
    setDraft('');
    dispatch({ type: 'utterance', text: t });
  };

  const pickChip = (chip: Chip) => dispatch({ type: 'chip', chip });
  const chipDisabled = (chip: Chip) => !online && isStateChanging(chip, currentIntent);
  const confirmChip = lastBot?.chips?.find((c) => c.kind === 'confirm');
  const cancelChip = lastBot?.chips?.find((c) => c.kind === 'cancel');
  // Chips of the latest bot message render beside the composer; a card's own
  // Confirm/Cancel buttons replace those two chips.
  const composerChips = (lastBot?.chips ?? []).filter((c) => !(lastBot?.card && (c.kind === 'confirm' || c.kind === 'cancel')));

  const panel: React.CSSProperties = isMobile
    ? {
        position: 'fixed', left: 0, right: 0, bottom: 0, height: 'auto',
        // On a very short screen 85% leaves the conversation too little room under the danger line.
        maxHeight: 'max(85%, min(100%, 464px))',
        borderRadius: '16px 16px 0 0', transform: shown ? 'translateY(0)' : 'translateY(100%)',
      }
    : {
        position: 'fixed', right: 16, top: 72, bottom: 16, width: 420, maxWidth: 'calc(100vw - 32px)',
        borderRadius: 16, transform: shown ? 'translateX(0)' : 'translateX(24px)', opacity: shown ? 1 : 0,
      };

  return (
    <div
      className={isMobile ? 'fabt-sheet-viewport' : undefined}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, backgroundColor: isMobile ? color.scrimLight : 'transparent', pointerEvents: isMobile ? 'auto' : 'none' }}
      onClick={isMobile ? onClose : undefined}
      data-testid="chat-backdrop"
    >
      <div
        ref={sheetRef}
        id="chat-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-sheet-title"
        data-testid="chat-sheet"
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="fabt-safe-bottom"
        style={{
          ...panel, pointerEvents: 'auto', display: 'flex', flexDirection: 'column',
          backgroundColor: color.bg, color: color.text, boxShadow: `0 -8px 32px ${color.shadowMd}`,
          transition: `transform var(--motion-duration) ease-out, opacity var(--motion-duration) ease-out`,
        }}
      >
        <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px 6px 16px', borderBottom: `1px solid ${color.border}` }}>
          <h2 id="chat-sheet-title" style={{ margin: 0, fontSize: text.base, fontWeight: weight.semibold }}>
            {intl.formatMessage({ id: 'chat.title' })}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={intl.formatMessage({ id: 'chat.close' })}
            data-testid="chat-close"
            style={{ minWidth: 44, minHeight: 44, border: 'none', background: 'transparent', color: color.text, cursor: 'pointer', fontSize: 22, lineHeight: 1 }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        {/* Always shown: the safety check reads words, and does not know every way a person says they are in danger.
            It is not part of the conversation, so no message is needed to see it. */}
        <p data-testid="chat-danger-line" style={{ margin: 0, padding: '6px 16px', borderBottom: `1px solid ${color.border}`, fontSize: text.sm, lineHeight: 1.5, color: color.text }}>
          {intl.formatMessage({ id: 'chat.danger.line' }, {
            a: (parts) => <a key="911" href="tel:911" data-testid="chat-danger-911" style={dangerLink}>{parts}</a>,
            b: (parts) => <a key="hotline" href="tel:18007997233" data-testid="chat-danger-hotline" style={dangerLink}>{parts}</a>,
          })}
        </p>

        <div
          ref={logRef}
          role="log"
          aria-live="polite"
          aria-label={intl.formatMessage({ id: 'chat.log.label' })}
          data-testid="chat-log"
          // WCAG 2.1.1: the log scrolls, so it must be reachable by keyboard even when it holds only text
          // (several replies in a row with no button). Arrow keys and Page Up/Down then scroll it.
          tabIndex={0}
          style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          {messages.map((m) => (
            <Bubble key={m.id} message={m}>
              {m.help && m.help.length > 0 ? (
                <ul style={{ margin: '8px 0 0', padding: '0 0 0 18px', fontSize: text.sm }}>
                  {m.help.map((h) => (
                    <li key={h.intent} style={{ marginBottom: 4 }}>
                      <span style={{ fontWeight: weight.semibold }}>{intl.formatMessage({ id: `chat.intent.${h.intent}` })}</span>
                      <span style={{ color: color.textSecondary }}> — “{tx(h.example)}”</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {m.card ? (
                <RecapCardView
                  card={m.card}
                  confirmRef={m === lastBot ? confirmRef : undefined}
                  settled={m !== lastBot}
                  disabled={busy || (!online && isStateChanging({ kind: 'confirm', text: { key: '' } }, m.card.intent))}
                  onConfirm={() => confirmChip && pickChip(confirmChip)}
                  onCancel={() => (cancelChip ? pickChip(cancelChip) : dispatch({ type: 'cancel' }))}
                />
              ) : null}
              {m.results !== undefined ? (
                <ResultCards
                  message={m}
                  onChip={pickChip}
                  screeningTarget={(id) => screeningTarget(state.ctx, id)}
                  onNavigate={(url, state) => { onClose(); navigate(url, state ? { state } : undefined); }}
                />
              ) : null}
            </Bubble>
          ))}
          {busy ? (
            <div role="status" aria-live="polite" style={{ fontSize: text.sm, color: color.textTertiary, padding: '0 4px' }} data-testid="chat-working">
              {state.phase.kind === 'loadingCounts' ? intl.formatMessage({ id: 'chat.working.loadCounts' }) : currentIntent ? intl.formatMessage({ id: `chat.working.${currentIntent}` }) : '…'}
            </div>
          ) : null}
        </div>

        <div style={{ padding: '8px 12px 12px', borderTop: `1px solid ${color.border}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!online ? (
            <div role="status" data-testid="chat-offline-line" style={{ fontSize: text.sm, color: color.textSecondary }}>
              {intl.formatMessage({ id: 'chat.offline.readOnly' })}
            </div>
          ) : null}
          {speech.supported && (micNotice || speech.listening || speech.error) ? (
            <div role="status" aria-live="polite" data-testid="chat-mic-status" style={{ fontSize: text.xs, color: color.textSecondary }}>
              {speech.listening
                ? intl.formatMessage({ id: 'chat.mic.listening' })
                : speech.error
                  ? intl.formatMessage({ id: 'chat.mic.error' })
                  : intl.formatMessage({ id: 'chat.mic.cloudNotice' })}
            </div>
          ) : null}
          {/* The chip list scrolls inside its own capped box. Without the cap, a long list (a CoC admin
              has ten) on a short or narrow screen pushed the text box and Send below the screen and
              squeezed the conversation to nothing. The padding keeps focus rings from being clipped. */}
          {composerChips.length > 0 ? (
            <div data-testid="chat-composer-chips" style={{ maxHeight: '34dvh', overflowY: 'auto', padding: 3, margin: -3 }}>
              <Chips chips={composerChips} onPick={pickChip} disabledWhen={chipDisabled} label={intl.formatMessage({ id: 'chat.composer.label' })} />
            </div>
          ) : null}
          <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
            {speech.supported ? (
              <button
                type="button"
                onClick={startMic}
                disabled={dvOnScreen || busy}
                aria-pressed={speech.listening}
                aria-label={
                  dvOnScreen
                    ? intl.formatMessage({ id: 'chat.mic.dvDisabled' })
                    : speech.listening
                      ? intl.formatMessage({ id: 'chat.mic.stop' })
                      : intl.formatMessage({ id: speech.onDevice === true ? 'chat.mic.label' : 'chat.mic.labelCloud' })
                }
                title={dvOnScreen ? intl.formatMessage({ id: 'chat.mic.dvDisabled' }) : undefined}
                data-testid="chat-mic"
                style={{
                  minHeight: 44, minWidth: 44, borderRadius: 22, fontFamily: 'inherit', cursor: dvOnScreen || busy ? 'not-allowed' : 'pointer',
                  border: `1.5px solid ${speech.listening ? color.primary : color.border}`,
                  backgroundColor: speech.listening ? color.primaryLight : 'transparent', color: color.text,
                  opacity: dvOnScreen || busy ? 0.5 : 1,
                }}
              >
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              </button>
            ) : null}
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={intl.formatMessage({ id: 'chat.composer.label' })}
              placeholder={intl.formatMessage({ id: 'chat.composer.placeholder' })}
              autoComplete="off"
              enterKeyHint="send"
              data-testid="chat-input"
              style={{
                flex: 1, minWidth: 0, minHeight: 44, padding: '8px 12px', borderRadius: 22, fontSize: text.base, fontFamily: 'inherit',
                border: `1.5px solid ${color.border}`, backgroundColor: color.bg, color: color.text,
              }}
            />
            <button
              type="submit"
              disabled={!draft.trim() || busy}
              data-testid="chat-send"
              style={{
                minHeight: 44, minWidth: 44, padding: '0 16px', borderRadius: 22, border: 'none', fontFamily: 'inherit',
                backgroundColor: color.primary, color: color.textInverse, fontSize: text.sm, fontWeight: weight.semibold,
                cursor: !draft.trim() || busy ? 'not-allowed' : 'pointer', opacity: !draft.trim() || busy ? 0.6 : 1,
              }}
            >
              {intl.formatMessage({ id: 'chat.send' })}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

/** One line of a search reply (D7). Unused words are the user's own text: a text node, never markup. */
function NoteLine({ note }: { note: Note }) {
  const intl = useIntl();
  const tx = useChatText();
  const list = (items: string[]) => intl.formatList(items, { type: 'unit', style: 'short' });
  let line: string;
  switch (note.kind) {
    case 'used': {
      const parts = [
        ...note.populations.map((p) => intl.formatMessage({ id: `chat.population.${p}` })),
        ...(note.types ?? []).map((ty) => intl.formatMessage({ id: `shelter.type.${ty}` })),
        ...(note.county ? [intl.formatMessage({ id: 'chat.reply.county' }, { county: note.county })] : []),
        ...note.features.map((f) => intl.formatMessage({ id: `chat.need.${f}` })),
      ];
      line = intl.formatMessage({ id: 'chat.reply.used' }, { what: list(parts) });
      break;
    }
    case 'unused': line = intl.formatMessage({ id: note.empty ? 'chat.reply.unusedEmpty' : 'chat.reply.unused' }, { words: list(note.words.map((w) => `"${w}"`)) }); break;
    case 'total': line = intl.formatMessage({ id: 'chat.reply.total' }, { n: note.n, atLeast: note.atLeast ? 'yes' : 'no', group: intl.formatMessage({ id: `chat.population.${note.population}` }) }); break;
    case 'near': line = note.at
      ? intl.formatMessage({ id: 'search.near.chosenDevice' }, { time: intl.formatTime(new Date(note.at)) })
      : intl.formatMessage({ id: 'search.near.chosen' }, { place: note.label });
      break;
    default: line = tx(note.text);
  }
  return <div data-testid={`chat-note-${note.kind}`}>{line}</div>;
}

function Bubble({ message, children }: { message: Message; children?: React.ReactNode }) {
  const tx = useChatText();
  const bot = message.from === 'bot';
  return (
    <div
      role={message.role}
      aria-live={message.role === 'alert' ? 'assertive' : undefined}
      data-testid={bot ? 'chat-msg-bot' : 'chat-msg-user'}
      data-reply={message.reply}
      style={{
        alignSelf: bot ? 'flex-start' : 'flex-end',
        maxWidth: '92%',
        backgroundColor: bot ? color.bgSecondary : color.primaryLight,
        color: color.text,
        borderRadius: bot ? '14px 14px 14px 4px' : '14px 14px 4px 14px',
        padding: '10px 12px',
        fontSize: text.base,
        lineHeight: 1.45,
      }}
    >
      {message.before?.map((n, i) => <NoteLine key={`b${i}`} note={n} />)}
      <div>{tx(message.text)}</div>
      {message.after?.map((n, i) => <NoteLine key={`a${i}`} note={n} />)}
      {children}
    </div>
  );
}
