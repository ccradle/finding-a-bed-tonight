import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { api } from '../services/api';
import { askDeviceLocation } from '../utils/deviceLocation';
import { color } from '../theme/colors';
import { text, weight } from '../theme/typography';

/** Where a search starts from. Held in memory only: never in storage, the address bar or a log. */
export interface StartPoint {
  label: string;
  latitude: number;
  longitude: number;
}

interface Place { kind: string; name: string; latitude: number; longitude: number }

const RADIUS_CHOICES = [5, 10, 25, 50] as const;

interface Props {
  value: StartPoint | null;
  radiusMiles: number | null;
  onChange: (point: StartPoint | null) => void;
  onRadiusChange: (miles: number | null) => void;
}

type Status = 'idle' | 'looking' | 'none' | 'choose' | 'error' | 'locating' | 'noDevice';

const field = {
  padding: '11px 14px', borderRadius: 10, border: `2px solid ${color.border}`, fontSize: text.base,
  minHeight: 44, boxSizing: 'border-box' as const, backgroundColor: color.bg, color: color.text,
};
const button = { ...field, fontWeight: weight.semibold, cursor: 'pointer' };

/**
 * "Near" on the search page (OpenSpec location-and-map, search-starting-point): a ZIP code, city
 * or county, looked up in the table the server holds. A starting point orders the list and hides
 * nothing; a radius is the user's choice.
 */
export function NearPlaceFilter({ value, radiusMiles, onChange, onRadiusChange }: Props) {
  const intl = useIntl();
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [matches, setMatches] = useState<Place[]>([]);
  const input = useRef<HTMLInputElement>(null);
  // Clear removes the button that had focus; the field is only there after the next render.
  const focusField = useRef(false);
  // Choosing a place removes the field and the buttons; focus goes to the line that names it.
  const chosen = useRef<HTMLSpanElement>(null);
  const focusChosen = useRef(false);
  const lookup = useRef(0);
  useEffect(() => {
    if (!value && focusField.current) {
      focusField.current = false;
      input.current?.focus();
    }
    if (value && focusChosen.current) {
      focusChosen.current = false;
      chosen.current?.focus();
    }
  }, [value]);

  const choose = (p: Place) => {
    focusChosen.current = true;
    onChange({ label: p.name, latitude: p.latitude, longitude: p.longitude });
    setMatches([]);
    setStatus('idle');
    setTyped('');
  };

  const find = async () => {
    const q = typed.trim();
    if (q.length < 2 || status === 'looking') return;
    const mine = ++lookup.current;
    setStatus('looking');
    try {
      const data = await api.post<{ places: Place[] }>('/api/v1/queries/places', { q });
      // the text changed while this was looked up: the answer is for something else
      if (mine !== lookup.current) return;
      const found = data?.places ?? [];
      if (found.length === 0) {
        setMatches([]);
        setStatus('none');
      } else if (found.length === 1) {
        choose(found[0]);
      } else {
        setMatches(found);
        setStatus('choose');
      }
    } catch {
      if (mine !== lookup.current) return;
      setMatches([]);
      setStatus('error');
    }
  };

  // Only ever called from the button: the device is not asked on its own (L4).
  const locateDevice = async () => {
    if (status === 'locating') return;
    lookup.current++;
    setMatches([]);
    setStatus('locating');
    const here = await askDeviceLocation();
    if (here) {
      focusChosen.current = true;
      onChange({ label: intl.formatMessage({ id: 'search.near.myLocation' }), ...here });
      setStatus('idle');
      setTyped('');
    } else {
      setStatus('noDevice');
      input.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void find();
    }
  };

  const clear = () => {
    onChange(null);
    onRadiusChange(null);
    setStatus('idle');
    focusField.current = true;
  };

  return (
    <div data-testid="near-filter" style={{ marginBottom: 20 }}>
      {value ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span ref={chosen} tabIndex={-1} data-testid="near-chosen" style={{ fontSize: text.base, fontWeight: weight.semibold, color: color.text }}>
            <FormattedMessage id="search.near.chosen" values={{ place: value.label }} />
          </span>
          <select
            data-testid="near-radius"
            aria-label={intl.formatMessage({ id: 'search.near.radiusLabel' })}
            value={radiusMiles ?? ''}
            onChange={(e) => onRadiusChange(e.target.value ? Number(e.target.value) : null)}
            style={{ ...field, cursor: 'pointer' }}
          >
            <option value="">{intl.formatMessage({ id: 'search.near.anyDistance' })}</option>
            {RADIUS_CHOICES.map((m) => (
              <option key={m} value={m}>{intl.formatMessage({ id: 'search.near.within' }, { miles: m })}</option>
            ))}
          </select>
          <button type="button" data-testid="near-clear" onClick={clear} style={button}>
            <FormattedMessage id="search.near.clear" />
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label htmlFor="near-input" style={{ fontSize: text.base, fontWeight: weight.semibold, color: color.text }}>
            <FormattedMessage id="search.near.label" />
          </label>
          <input
            id="near-input"
            ref={input}
            data-testid="near-input"
            type="text"
            inputMode="text"
            autoComplete="off"
            maxLength={60}
            value={typed}
            onChange={(e) => { setTyped(e.target.value); lookup.current++; if (status !== 'idle') setStatus('idle'); }}
            onKeyDown={onKeyDown}
            placeholder={intl.formatMessage({ id: 'search.near.placeholder' })}
            style={{ ...field, flex: '1 1 180px' }}
          />
          <button
            type="button"
            data-testid="near-find"
            onClick={() => void find()}
            disabled={status === 'looking' || typed.trim().length < 2}
            style={status === 'looking' || typed.trim().length < 2
              ? { ...button, color: color.textMuted, backgroundColor: color.bgTertiary, cursor: 'not-allowed' }
              : button}
          >
            <FormattedMessage id="search.near.find" />
          </button>
          <button
            type="button"
            data-testid="near-use-device"
            onClick={() => void locateDevice()}
            disabled={status === 'locating'}
            style={button}
          >
            <FormattedMessage id="search.near.useDevice" />
          </button>
        </div>
      )}

      {status === 'choose' && (
        <div
          role="group"
          aria-label={intl.formatMessage({ id: 'search.near.chooseLabel' })}
          data-testid="near-matches"
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}
        >
          {matches.map((p) => (
            <button
              key={`${p.kind}-${p.name}-${p.latitude}`}
              type="button"
              data-testid="near-match"
              onClick={() => choose(p)}
              style={button}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      <p role="status" data-testid="near-status" style={{ margin: '8px 0 0', fontSize: text.sm, color: color.textSecondary, minHeight: 0 }}>
        {(status === 'looking' || status === 'locating') && <FormattedMessage id="search.near.looking" />}
        {status === 'noDevice' && <FormattedMessage id="search.near.noDevice" />}
        {status === 'none' && <FormattedMessage id="search.near.none" />}
        {status === 'error' && <FormattedMessage id="search.near.error" />}
        {status === 'choose' && <FormattedMessage id="search.near.choose" />}
      </p>
    </div>
  );
}
