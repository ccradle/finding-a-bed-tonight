import { lazy, Suspense, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import { useAuth } from '../../auth/useAuth';
import { chatEnabled } from '../flag';
import { color } from '../../theme/colors';

// The sheet, reducer, grammar, lexicons and number table load as one chunk the
// first time the trigger is pressed (task 6.11); nothing chat-related is in the
// main bundle beyond this button.
const ChatSheet = lazy(() => import('./ChatSheet'));

/** Header trigger beside the notification bell (task 6.7). Hidden when the build flag is off or no one is signed in. */
export function ChatTrigger() {
  const intl = useIntl();
  const { isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  if (!chatEnabled || !isAuthenticated) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={intl.formatMessage({ id: 'chat.trigger.label' })}
        aria-expanded={open}
        aria-controls="chat-sheet"
        data-testid="chat-trigger"
        onClick={() => { setMounted(true); setOpen((o) => !o); }}
        style={{
          minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          background: 'transparent', border: 'none', color: color.headerText, cursor: 'pointer', borderRadius: 8,
        }}
      >
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a8 8 0 0 1-8 8H7l-4 3v-6.5A8 8 0 1 1 21 12z" />
        </svg>
      </button>
      {mounted ? (
        <Suspense fallback={null}>
          <ChatSheet open={open} onClose={() => setOpen(false)} returnFocusTo={btnRef} />
        </Suspense>
      ) : null}
    </>
  );
}
