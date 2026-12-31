import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router-dom';
import enMessages from '../i18n/en.json';
import esMessages from '../i18n/es.json';
import { useAuth } from '../auth/useAuth';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useActiveCounties } from '../hooks/useActiveCounties';
import { buildGrammar } from './parser/parser';
import type { Lang } from './parser/intents';
import { POPULATION_LABEL_KEYS } from './lexicon/lexicon';
import { initialState, reduce } from './dialogue/reducer';
import type { Context, DialogueState, Effect, Event } from './dialogue/types';
import { askDeviceLocation } from '../utils/deviceLocation';
import { fetchActiveSurge, fetchSurgeNow, findPlaces, fetchMyHolds, fetchMyShelters, fetchSnapshots, runAction } from './actions/actions';
import { reportTurn, toTurnReport } from './telemetry';

/**
 * Host for the dialogue reducer: owns the state, runs effects (REST actions,
 * telemetry, navigation) and keeps the reducer context in step with auth,
 * locale, connectivity and the active-county list. The reducer itself stays pure.
 */
export function useChatDialogue({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const { isOnline } = useOnlineStatus();
  const intl = useIntl();
  const navigate = useNavigate();
  const { counties } = useActiveCounties();

  const locale: Lang = intl.locale.startsWith('es') ? 'es' : 'en';
  const roles = useMemo(() => user?.roles ?? [], [user]);
  const dvAccess = Boolean(user?.dvAccess);
  const userId = user?.userId ?? '';
  const populations = useMemo(
    () => Object.keys(POPULATION_LABEL_KEYS).filter((p) => p !== 'DV_SURVIVOR' || dvAccess),
    [dvAccess],
  );
  const grammar = useMemo(
    () => buildGrammar({ en: enMessages as Record<string, string>, es: esMessages as Record<string, string>, counties }),
    [counties],
  );
  const grammarRef = useRef(grammar);
  grammarRef.current = grammar;

  const stateRef = useRef<DialogueState>(
    initialState({ userId, roles, dvAccess, locale, online: isOnline, lastResults: [], myHolds: [], myShelters: [], snapshots: {}, counties, populations }),
  );
  const [state, setState] = useState<DialogueState>(stateRef.current);
  const [busy, setBusy] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dispatchRef = useRef<(e: Event) => void>(() => undefined);

  const runEffects = useCallback((effects: Effect[]) => {
    for (const ef of effects) {
      if (ef.type === 'metric') {
        void reportTurn(toTurnReport(ef));
      } else if (ef.type === 'openForm') {
        onCloseRef.current();
        navigate(ef.url);
      } else if (ef.type === 'loadCounts') {
        setBusy(true);
        // whether a surge is active decides if temporary beds can be changed; unknown when it cannot be read
        const surge = fetchActiveSurge().then((a) => a !== null, () => undefined);
        void Promise.all([fetchSnapshots(ef.shelterId), surge])
          .then(([snapshots, active]): Event => ({ type: 'counts', shelterId: ef.shelterId, snapshots, ...(active === undefined ? {} : { surge: active }) }), (): Event => ({ type: 'countsFailed', shelterId: ef.shelterId }))
          .then((ev) => { setBusy(false); dispatchRef.current(ev); });
      } else if (ef.type === 'loadSurge') {
        setBusy(true);
        void fetchActiveSurge()
          .then((active): Event => ({ type: 'surge', active }), (): Event => ({ type: 'surge', active: null, failed: true }))
          .then((ev) => { setBusy(false); dispatchRef.current(ev); });
      } else if (ef.type === 'checkSurge') {
        setBusy(true);
        void fetchSurgeNow()
          .then((surge): Event => ({ type: 'surgeNow', surge }), (): Event => ({ type: 'surgeNow', surge: null, failed: true }))
          .then((ev) => { setBusy(false); dispatchRef.current(ev); });
      } else if (ef.type === 'findPlace') {
        setBusy(true);
        void findPlaces(ef.q)
          .then((places): Event => ({ type: 'places', key: ef.key, places }), (): Event => ({ type: 'places', key: ef.key, places: [], failed: true }))
          .then((ev) => { setBusy(false); dispatchRef.current(ev); });
      } else if (ef.type === 'locate') {
        // reached only from the Use my location button (location-and-map L4)
        setBusy(true);
        void askDeviceLocation().then((point) => {
          setBusy(false);
          dispatchRef.current({ type: 'located', key: ef.key, point, at: new Date().toISOString() });
        });
      } else if (ef.type === 'execute') {
        setBusy(true);
        void runAction(ef.intent, ef.slots, stateRef.current.ctx).then((ev) => {
          setBusy(false);
          dispatchRef.current(ev);
        });
      }
    }
  }, [navigate]);

  const dispatch = useCallback((event: Event) => {
    const step = reduce(stateRef.current, event, { grammar: grammarRef.current });
    stateRef.current = step.state;
    setState(step.state);
    runEffects(step.effects);
  }, [runEffects]);
  dispatchRef.current = dispatch;

  // Keep the reducer's view of the world current while the sheet is open.
  useEffect(() => {
    if (!open) return;
    dispatch({ type: 'context', patch: { userId, roles, dvAccess, locale, online: isOnline, counties, populations } });
  }, [open, userId, roles, dvAccess, locale, isOnline, counties, populations, dispatch]);

  // On open: greet, then load the lists the user can refer to by name.
  useEffect(() => {
    if (!open) return undefined;
    dispatch({ type: 'open' });
    let cancelled = false;
    const canUpdate = roles.some((r) => /COORDINATOR|COC_ADMIN/.test(r));
    void (async () => {
      const [myHolds, myShelters] = await Promise.all([
        fetchMyHolds().catch(() => [] as Context['myHolds']),
        canUpdate ? fetchMyShelters().catch(() => [] as Context['myShelters']) : Promise.resolve([] as Context['myShelters']),
      ]);
      if (cancelled) return;
      dispatch({ type: 'context', patch: { myHolds, myShelters } });
    })();
    // closing clears the conversation at once, so the next opening never renders the old one (#370)
    return () => { cancelled = true; dispatch({ type: 'close' }); };
    // roles is stable for a session; re-running on every roles identity change would re-greet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dispatch]);

  return { state, busy, dispatch, locale, navigate };
}
