import { Bot, MapPin, PlusCircle, Send, Sparkles } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { resolveApiBase } from '@/api/baseUrl';
import { getApiClient } from '@/api/getClient';
import type { ChatMessage, Poi, RoutePlanRequest } from '@/api/types';
import { usePageMeta } from '@/hooks/usePageMeta';
import { cn } from '@/lib/utils';
import { useVibeMapStore } from '@/stores/vibemapStore';

function isoTime(ts: string) {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function renderMessageText(text: string) {
  const lines = text.split('\n');

  return lines.map((line, lineIndex) => {
    const parts = line.split(/(\*\*.*?\*\*)/g);

    return (
      <Fragment key={`${line}-${lineIndex}`}>
        {parts.map((part, partIndex) => {
          if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return <strong key={`${part}-${partIndex}`}>{part.slice(2, -2)}</strong>;
          }
          return <Fragment key={`${part}-${partIndex}`}>{part}</Fragment>;
        })}
        {lineIndex < lines.length - 1 ? <br /> : null}
      </Fragment>
    );
  });
}

function buildNamedDestination(poi: Poi) {
  return poi.address ?? poi.name;
}

function buildRouteSummary(origin: string, pois: Poi[]) {
  if (!pois.length) {
    return `I could not build a guided route from **${origin}** because there were no connected POIs.`;
  }

  const stopNames = pois.map((poi) => poi.name).join(' -> ');
  return `I planned your guided route from **${origin}** using these exact places: **${stopNames}**.`;
}

function buildFocusedPoiPrompt(poi: Poi) {
  const where = [poi.address, poi.city].filter(Boolean).join(', ');
  return `Vibe check this specific place: ${poi.name}${where ? ` (${where})` : ''}. Tell me what vibe it has, what to order or try first, best visit time, and why this place matches the vibe.`;
}

function generatedPoiImage(poi: Poi) {
  const title = poi.name.trim() || 'Suggested place';
  const subtitle = poi.city?.trim() || 'Ho Chi Minh City';
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#dbeafe" />
          <stop offset="55%" stop-color="#c7d2fe" />
          <stop offset="100%" stop-color="#bfdbfe" />
        </linearGradient>
        <linearGradient id="glow" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#1d4ed8" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#0f766e" stop-opacity="0.18" />
        </linearGradient>
      </defs>
      <rect width="1200" height="675" fill="url(#bg)" />
      <circle cx="180" cy="120" r="120" fill="#ffffff" fill-opacity="0.35" />
      <circle cx="1030" cy="110" r="150" fill="#ffffff" fill-opacity="0.25" />
      <circle cx="960" cy="560" r="200" fill="#ffffff" fill-opacity="0.2" />
      <rect x="72" y="88" width="1056" height="499" rx="36" fill="url(#glow)" />
      <rect x="104" y="126" width="148" height="148" rx="28" fill="#ffffff" fill-opacity="0.82" />
      <path d="M178 170c-25.4 0-46 20.6-46 46 0 35.7 46 84 46 84s46-48.3 46-84c0-25.4-20.6-46-46-46zm0 63.3c-9.6 0-17.3-7.8-17.3-17.3 0-9.6 7.8-17.3 17.3-17.3 9.6 0 17.3 7.8 17.3 17.3 0 9.6-7.8 17.3-17.3 17.3z" fill="#1d4ed8"/>
      <text x="104" y="382" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="700" fill="#0f172a">Kompas Pick</text>
      <text x="104" y="418" font-family="Segoe UI, Arial, sans-serif" font-size="20" fill="#475569">Image unavailable</text>
      <text x="318" y="290" font-family="Segoe UI, Arial, sans-serif" font-size="54" font-weight="700" fill="#0f172a">${title}</text>
      <text x="318" y="348" font-family="Segoe UI, Arial, sans-serif" font-size="28" fill="#334155">${subtitle}</text>
      <text x="318" y="418" font-family="Segoe UI, Arial, sans-serif" font-size="24" fill="#475569">Preview artwork is temporarily unavailable.</text>
      <text x="318" y="456" font-family="Segoe UI, Arial, sans-serif" font-size="24" fill="#475569">You can still route to this place.</text>
    </svg>
  `;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

const assistantApiBase =
  resolveApiBase(import.meta.env.VITE_AI_API_BASE_URL as string | undefined) ||
  resolveApiBase(import.meta.env.VITE_API_BASE_URL as string | undefined);

function resolvePoiImageUrl(raw?: string) {
  const value = (raw ?? '').trim();
  if (!value) return '';
  const lower = value.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('data:')) {
    return value;
  }
  if (value.startsWith('/data/images/')) {
    return assistantApiBase ? `${assistantApiBase}${value}` : value;
  }
  if (value.startsWith('data/images/')) {
    const normalized = `/${value}`;
    return assistantApiBase ? `${assistantApiBase}${normalized}` : normalized;
  }
  if (value.startsWith('/assets/images/')) {
    const normalized = value.replace(/^\/assets/, '');
    return assistantApiBase ? `${assistantApiBase}${normalized}` : normalized;
  }
  if (value.startsWith('assets/images/')) {
    const normalized = `/${value.replace(/^assets\//, '')}`;
    return assistantApiBase ? `${assistantApiBase}${normalized}` : normalized;
  }
  if (value.startsWith('/images/')) {
    const normalized = `/data${value}`;
    return assistantApiBase ? `${assistantApiBase}${normalized}` : normalized;
  }
  if (value.startsWith('images/')) {
    const normalized = `/data/${value}`;
    return assistantApiBase ? `${assistantApiBase}${normalized}` : normalized;
  }
  const normalized = `/data/images/${value.replace(/^\/+/, '')}`;
  return assistantApiBase ? `${assistantApiBase}${normalized}` : normalized;
}

type AssistantFocusState = {
  source?: string;
  focusPoi?: Poi;
};

export default function AiAssistant() {
  usePageMeta({
    title: 'Kompas - AI Assistant',
    description: 'Ask for places and routes by vibe.',
  });

  const navigate = useNavigate();
  const location = useLocation();
  const prefs = useVibeMapStore((s) => s.preferences);
  const lastPlanRequest = useVibeMapStore((s) => s.lastPlanRequest);
  const setLastPlan = useVibeMapStore((s) => s.setLastPlanRequest);
  const setRoute = useVibeMapStore((s) => s.setRoute);
  const assistant = useVibeMapStore((s) => s.assistant);
  const setAssistantState = useVibeMapStore((s) => s.setAssistantState);
  const replaceAssistantFromResponse = useVibeMapStore((s) => s.replaceAssistantFromResponse);

  const threadId = 'default';
  const [mode, setMode] = useState<'poi' | 'route'>('poi');
  const [input, setInput] = useState('');
  const [origin, setOrigin] = useState(lastPlanRequest?.origin ?? '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planningKey, setPlanningKey] = useState<string | null>(null);
  const [poiImageErrors, setPoiImageErrors] = useState<Record<string, boolean>>({});
  const handledFocusKeyRef = useRef<string>('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const messages = assistant.messages;
  const suggestedPois = assistant.suggestedPois;
  const suggestedPlan = assistant.suggestedPlan;
  const followUps = assistant.followUps;
  const isRouteSuggestion = mode === 'route' || Boolean(suggestedPlan);

  const placeholder = useMemo(
    () => (mode === 'poi' ? 'Where to next, explorer?' : 'Plan a route: date vibe, budget, and mood'),
    [mode]
  );
  const suggestionAnchorIndex = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === 'assistant') return index;
    }
    return -1;
  }, [messages]);
  const focusState = (location.state as AssistantFocusState | null) ?? null;
  const focusedPoiFromState = focusState?.focusPoi;

  useEffect(() => {
    if (messages.length) return;
    setAssistantState({
      messages: [
        {
          id: 'seed',
          role: 'assistant',
          text: 'Tell me your vibe. In Ask POI mode I will recommend one place and route you there. In Plan Route mode I will suggest a destination vibe and the route planner will fill in stops between your start and end points.',
          createdAt: new Date().toISOString(),
        },
      ],
    });
  }, [messages.length, setAssistantState]);

  useEffect(() => {
    if (!focusedPoiFromState) return;
    const key = `${focusedPoiFromState.id}|${focusedPoiFromState.name}|${focusedPoiFromState.address ?? ''}`;
    if (handledFocusKeyRef.current === key) return;
    handledFocusKeyRef.current = key;

    setMode('poi');
    const prompt = buildFocusedPoiPrompt(focusedPoiFromState);
    void send(prompt, { focusPoi: focusedPoiFromState, forceMode: 'poi' });
    navigate('/assistant', { replace: true, state: null });
  }, [focusedPoiFromState, navigate]);

  useEffect(() => {
    const el = messagesEndRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, suggestedPois.length, sending, planningKey, error, mode]);

  async function send(text: string, options?: { focusPoi?: Poi; forceMode?: 'poi' | 'route' }) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const activeMode = options?.forceMode ?? mode;
    const focusedPoi = options?.focusPoi;

    setSending(true);
    setError(null);
    setInput('');

    const optimisticMessage: ChatMessage = {
      id: `local_${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    setAssistantState({ messages: [...messages, optimisticMessage] });

    try {
      const api = getApiClient();
      const outbound =
        focusedPoi
          ? `The user wants a vibe check for this exact place only. POI name: ${focusedPoi.name}. Address: ${focusedPoi.address ?? 'unknown'}. City: ${focusedPoi.city ?? 'Ho Chi Minh City'}. Focus your answer on this POI and do not switch to other places unless the user explicitly asks for alternatives. User request: ${trimmed}`
          : activeMode === 'route'
          ? `Suggest a destination and route vibe for this request. The backend planner will create stops between the user's start and destination: ${trimmed}`
          : `Recommend the single best matching place for this request and explain why: ${trimmed}`;

      const resp = await api.sendAssistantMessage(threadId, outbound);
      const suggestedPois = focusedPoi
        ? [focusedPoi, ...(resp.suggestedPois ?? []).filter((poi) => poi.id !== focusedPoi.id)]
        : resp.suggestedPois;

      replaceAssistantFromResponse({
        ...resp,
        suggestedPois,
        suggestedPlan:
          focusedPoi
            ? null
            : activeMode === 'route'
            ? resp.suggestedPlan ?? {
                origin,
                destination: resp.suggestedPois?.[resp.suggestedPois.length - 1]?.name,
                timeBudgetMinutes: prefs.defaultTimeBudgetMinutes,
                transportMode: prefs.defaultTransportMode,
                includeTrending: true,
              }
            : null,
      });
    } catch (err) {
      setAssistantState({ messages });
      setError(err instanceof Error ? err.message : 'Could not reach the assistant service.');
    } finally {
      setSending(false);
    }
  }

  async function routeToSinglePoi(poi: Poi) {
    const trimmedOrigin = origin.trim();
    if (!trimmedOrigin) {
      setError('Please enter your starting location first.');
      return;
    }

    setPlanningKey(poi.id);
    setError(null);

    try {
      const api = getApiClient();
      const request: RoutePlanRequest = {
        origin: trimmedOrigin,
        destination: buildNamedDestination(poi),
        timeBudgetMinutes: prefs.defaultTimeBudgetMinutes,
        transportMode: prefs.defaultTransportMode,
        includeTrending: true,
      };
      const route = await api.planNormalRoute(request);
      const directRoute = {
        ...route,
        destination: {
          name: poi.name,
          location: route.destination?.location ?? poi.location,
        },
        // Ask POI "show route there" is direct A→B; keep POI list empty so map only shows Start/End pins.
        pois: [],
      };
      setLastPlan(request);
      setRoute(directRoute);
      navigate(`/results/${encodeURIComponent(directRoute.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the route to this place.');
    } finally {
      setPlanningKey(null);
    }
  }

  async function planSuggestedRoute() {
    const trimmedOrigin = origin.trim();
    const exactPoiIds = suggestedPlan?.requiredPoiIds?.length
      ? suggestedPlan.requiredPoiIds
      : suggestedPois.map((poi) => poi.id);

    if (!trimmedOrigin) {
      setError('Please enter your starting location first.');
      return;
    }
    if (!exactPoiIds.length) {
      setError('I do not have enough suggested places to build this route yet.');
      return;
    }

    setPlanningKey('itinerary');
    setError(null);

    try {
      const api = getApiClient();
      const selectedPois = suggestedPois.slice(0, 3);
      const request = {
        origin: trimmedOrigin,
        transportMode: suggestedPlan?.transportMode ?? prefs.defaultTransportMode,
        includeTrending: suggestedPlan?.includeTrending ?? true,
        poiIds: exactPoiIds.slice(0, 3),
        poiNames: selectedPois.map((poi) => poi.name),
      };
      const route = await api.connectPoisRoute(request);
      const plannedMessage: ChatMessage = {
        id: `planned_${Date.now()}`,
        role: 'assistant',
        text: buildRouteSummary(request.origin, route.pois),
        createdAt: new Date().toISOString(),
      };

      setAssistantState({
        messages: [...messages, plannedMessage],
        suggestedPois: route.pois,
        suggestedPlan: {
          origin: request.origin,
          transportMode: request.transportMode,
          includeTrending: request.includeTrending,
          requiredPoiIds: request.poiIds,
        },
      });
      setLastPlan({
        origin: request.origin,
        destination: route.pois[route.pois.length - 1]?.name ?? 'Guided Route',
        timeBudgetMinutes: prefs.defaultTimeBudgetMinutes,
        transportMode: request.transportMode,
        includeTrending: request.includeTrending,
        requiredPoiIds: request.poiIds,
      });
      setRoute(route);
      navigate(`/results/${encodeURIComponent(route.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the suggested route.');
    } finally {
      setPlanningKey(null);
    }
  }

  return (
    <div className="h-full w-full overflow-hidden relative">
      <div className="absolute inset-0">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_25%,rgba(0,75,227,0.20),transparent_40%),radial-gradient(circle_at_60%_55%,rgba(185,0,55,0.14),transparent_45%),radial-gradient(circle_at_35%_85%,rgba(0,103,99,0.12),transparent_55%)]" />
        <div className="absolute inset-0 bg-gradient-to-b from-white/50 via-white/20 to-background" />
      </div>

      <div className="relative z-10 h-full flex flex-col justify-end">
        <div className="bg-surface-container-low/95 backdrop-blur-2xl rounded-t-lg mx-2 shadow-ambient border-t border-white/20 h-[94vh] lg:h-[96vh] flex flex-col">
          <div className="flex flex-col items-center pt-1 pb-3">
            <div className="w-10 h-1 bg-surface-container-highest rounded-full mb-5" />
            <div className="bg-surface-container-highest/60 p-1 rounded-full flex gap-1 w-[92%] max-w-2xl">
              <button
                type="button"
                onClick={() => setMode('poi')}
                className={cn(
                  'flex-1 py-2.5 rounded-full text-sm font-semibold flex items-center justify-center gap-2 transition-colors',
                  mode === 'poi' ? 'bg-white text-primary shadow-float' : 'text-on-surface-variant hover:bg-surface-container-high'
                )}
              >
                <Bot className="h-4 w-4" />
                Ask POI
              </button>
              <button
                type="button"
                onClick={() => setMode('route')}
                className={cn(
                  'flex-1 py-2.5 rounded-full text-sm font-semibold flex items-center justify-center gap-2 transition-colors',
                  mode === 'route' ? 'bg-white text-primary shadow-float' : 'text-on-surface-variant hover:bg-surface-container-high'
                )}
              >
                <Sparkles className="h-4 w-4" />
                Plan Route
              </button>
            </div>

            <div className="w-[92%] max-w-2xl mt-4">
              <div className="flex items-center gap-3 rounded-2xl bg-white/80 border border-white/60 px-4 py-3 shadow-float">
                <MapPin className="h-4 w-4 text-primary" />
                <input
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                  placeholder="Starting from..."
                  className="w-full bg-transparent border-none focus:ring-0 text-sm font-medium text-on-surface placeholder:text-on-surface-variant/70"
                />
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 lg:px-6 space-y-6 pb-40">
            {messages.map((m, messageIndex) => (
              <Fragment key={m.id}>
                <div className={cn('flex', m.role === 'assistant' ? 'justify-start' : 'justify-end')}>
                  <div
                    className={cn(
                      'max-w-[94%] lg:max-w-[76%] rounded-lg p-5 shadow-float border border-surface-container',
                      m.role === 'assistant' ? 'bg-white rounded-tl-sm' : 'bg-primary text-white border-transparent rounded-tr-sm'
                    )}
                  >
                    <div
                      className={cn(
                        'text-[15px] leading-relaxed whitespace-pre-wrap',
                        m.role === 'assistant' ? 'text-on-surface' : 'text-white'
                      )}
                    >
                      {renderMessageText(m.text)}
                    </div>
                    <div className={cn('mt-3 text-[10px] font-bold opacity-70', m.role === 'assistant' ? 'text-outline' : 'text-white')}>
                      {isoTime(m.createdAt)}
                    </div>
                  </div>
                </div>

                {messageIndex === suggestionAnchorIndex && suggestedPois.length > 0 && (
                  <div className="space-y-4">
                    <div className="px-1">
                      <div className="text-[11px] font-bold uppercase tracking-[0.24em] text-outline">
                        {isRouteSuggestion ? 'Planned route stops' : 'Suggested places'}
                      </div>
                    </div>

                    <div className={cn('grid gap-3', isRouteSuggestion ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3')}>
                      {suggestedPois.slice(0, isRouteSuggestion ? 4 : 3).map((p, idx) => (
                        <div
                          key={p.id}
                          className="bg-white rounded-2xl overflow-hidden shadow-float border border-surface-container"
                        >
                          <div className="relative h-48 md:h-64 bg-surface-container-low">
                            <img
                              src={poiImageErrors[p.id] ? generatedPoiImage(p) : resolvePoiImageUrl(p.imageUrl) || generatedPoiImage(p)}
                              alt={p.name}
                              className="h-full w-full object-cover object-center"
                              loading="lazy"
                              onError={(event) => {
                                if (poiImageErrors[p.id]) return;
                                setPoiImageErrors((prev) => ({ ...prev, [p.id]: true }));
                                event.currentTarget.src = generatedPoiImage(p);
                              }}
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/35 to-transparent" />
                            {p.badges?.[0] && (
                              <div className="absolute top-2 left-2 bg-secondary-container text-on-secondary-container px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-widest">
                                {p.badges[0]}
                              </div>
                            )}
                          </div>
                          <div className="p-3">
                            <div className="flex items-start justify-between gap-3">
                              <h3 className="font-headline font-bold text-base text-on-surface truncate">{p.name}</h3>
                              {isRouteSuggestion && (
                                <span className="rounded-full bg-surface-container-low px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em] text-primary">
                                  Stop {idx + 1}
                                </span>
                              )}
                            </div>
                            <p className="text-on-surface-variant text-xs mt-1 truncate">
                              {p.category ?? 'Curated'}
                              {p.rating ? ` - ${p.rating.toFixed(1)}⭐` : ''}
                            </p>
                            {(p.address || p.city) && (
                              <p className="text-on-surface-variant text-xs mt-2 truncate">
                                {[p.address, p.city].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            {!isRouteSuggestion && (
                              <button
                                type="button"
                                onClick={() => void routeToSinglePoi(p)}
                                disabled={planningKey !== null}
                                className="w-full mt-3 py-2 rounded-full bg-primary text-white font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition-transform disabled:opacity-70"
                              >
                                <Send className="h-3.5 w-3.5" />
                                {planningKey === p.id ? 'Routing there...' : 'Show route there'}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {isRouteSuggestion && (
                      <button
                        type="button"
                        onClick={() => void planSuggestedRoute()}
                        disabled={planningKey !== null}
                        className="w-full bg-gradient-to-r from-primary to-primary-container text-white py-4 rounded-full font-headline font-extrabold shadow-float active:scale-95 transition-transform disabled:opacity-70"
                      >
                        {planningKey === 'itinerary' ? 'Building route...' : 'Show route for this plan'}
                      </button>
                    )}
                  </div>
                )}
              </Fragment>
            ))}

            {sending && (
              <div className="flex justify-start">
                <div className="max-w-[94%] lg:max-w-[76%] rounded-lg rounded-tl-sm p-5 shadow-float border border-surface-container bg-white">
                  <div className="text-[15px] leading-relaxed text-on-surface-variant">
                    Searching reviews and composing a reply...
                  </div>
                </div>
              </div>
            )}

            {error && (
              <div className="flex justify-start">
                <div className="max-w-[94%] lg:max-w-[76%] rounded-lg rounded-tl-sm p-5 shadow-float border border-red-200 bg-red-50">
                  <div className="text-[15px] leading-relaxed text-red-700">{error}</div>
                </div>
              </div>
            )}

            {mode === 'route' && (
              <div className="rounded-2xl bg-surface-container-low px-4 py-3 text-sm text-on-surface-variant">
                Route mode uses the backend multi-stop planner between your typed start location and the final AI destination. After planning, the cards above switch to the actual connected stops from that route.
              </div>
            )}

            {followUps.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {followUps.slice(0, 4).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => void send(f)}
                    className="px-4 py-2 rounded-full border border-outline-variant/30 text-sm font-semibold text-on-surface-variant bg-surface-container-lowest active:scale-95 transition-transform"
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="absolute bottom-0 left-0 right-0 p-4 pb-8 bg-gradient-to-t from-surface-container-low via-surface-container-low to-transparent">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
              className="max-w-2xl mx-auto"
            >
              <div className="bg-surface-container-lowest rounded-full p-2 flex items-center gap-2 shadow-float border border-white">
                <button
                  type="button"
                  className="w-10 h-10 flex items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high transition-colors"
                  aria-label="Add"
                >
                  <PlusCircle className="h-5 w-5" />
                </button>
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  className="flex-1 bg-transparent border-none focus:ring-0 text-on-surface placeholder:text-on-surface-variant/60 font-semibold"
                  placeholder={placeholder}
                />
                <button
                  type="submit"
                  disabled={sending || planningKey !== null}
                  className={cn(
                    'w-10 h-10 bg-primary text-white rounded-full flex items-center justify-center shadow-float active:scale-90 transition-transform',
                    sending || planningKey !== null ? 'opacity-80' : 'opacity-100'
                  )}
                  aria-label="Send"
                >
                  <Send className="h-5 w-5" />
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
