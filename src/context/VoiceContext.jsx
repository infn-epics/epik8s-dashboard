import { useAuth } from './AuthContext.jsx';
import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useApp } from './AppContext.jsx';
import VoiceRoomClient, { listVoiceModels, modelsAddress } from '../services/voiceRoom.js';
import { useAiModel } from '../hooks/useAiModel.js';
import { resolveVoiceModel } from '../voice/resolveModel.js';

const VoiceContext = createContext(null);

/**
 * VoiceProvider — owns the single VoiceRoomClient instance for the session.
 *
 * Intentionally thin: only connection status, not transcript/highlight
 * state, so components that only care whether the room is connected (e.g.
 * a status dot) don't re-render on every data-channel message. Always
 * mounts so useVoice()/useVoiceHighlight() never throw, but no-ops
 * (no connect(), no client work) when voiceConfig.enabled is false.
 */
export function VoiceProvider({ children }) {
  const { voiceConfig } = useApp();
  const clientRef = useRef(null);
  const [connectionStatus, setConnectionStatus] = useState('idle');
  const [selectedModel, setSelectedModel] = useAiModel();
  const [offer, setOffer] = useState(null); // { models, default }: null until the voice service or the values said
  // Keycloak mode: the token service needs the login, so wait for it (and
  // depend on the boolean only - a 5-minute token refresh must not reconnect).
  const { oidc, isAuthenticated } = useAuth();
  const authReady = !oidc || isAuthenticated;

  if (!clientRef.current) {
    clientRef.current = new VoiceRoomClient({});
  }

  useEffect(() => {
    const client = clientRef.current;
    const unsub = client.onStatusChange(setConnectionStatus);
    return unsub;
  }, []);

  // The models are those the voice service offers now. The list in the values files is for services that cannot say:
  // it once named only models the AI gateway had dropped, and every question failed.
  const { enabled, tokenEndpoint, models: listed, defaultModel } = voiceConfig || {};
  const refreshModels = useCallback(async () => {
    const written = { models: listed || [], default: defaultModel };
    if (!modelsAddress(tokenEndpoint)) { setOffer(written); return; }
    try {
      const now = await listVoiceModels(tokenEndpoint);
      setOffer({ models: now.models.map((id) => ({ id, label: listed?.find((m) => m.id === id)?.label })), default: now.default });
    } catch (e) {
      console.info('[Voice] models not listed by the voice service:', e.message);
      setOffer((before) => before || written);
    }
  }, [tokenEndpoint, listed, defaultModel]);
  useEffect(() => { if (enabled && authReady) refreshModels(); }, [enabled, authReady, refreshModels]);

  // The model in effect is derived, never written back to state from inside the
  // connect effect. It used to be: selectedModel starts as '', so the effect
  // called setSelectedModel(defaultModel), which changed a dependency and
  // re-ran the effect - connect, disconnect, connect on every page load. Each
  // connect POSTs /token, and the token service dispatches a voice agent per
  // request, so one page load started two agents that both answered every
  // message (the transcript and every tool result appeared twice or more).
  const model = resolveVoiceModel(offer?.models, offer?.default, selectedModel);
  const ready = authReady && offer !== null;

  useEffect(() => {
    const client = clientRef.current;
    client.disconnect();
    if (!voiceConfig?.enabled || !ready) return undefined;

    client.tokenEndpoint = voiceConfig.tokenEndpoint;
    client.serverUrl = voiceConfig.serverUrl;
    client.roomName = voiceConfig.roomName;
    client.identityPrefix = voiceConfig.identityPrefix || 'operator';
    client.model = model;
    client.connect();

    return () => client.disconnect();
  }, [voiceConfig?.enabled, voiceConfig?.tokenEndpoint, voiceConfig?.serverUrl, voiceConfig?.roomName, voiceConfig?.identityPrefix, model, ready]);

  const connect = useCallback(() => clientRef.current.reconnectNow(), []);
  const disconnect = useCallback(() => clientRef.current.disconnect(), []);
  const setModel = useCallback((model) => {
    if (!offer?.models?.some((entry) => entry.id === model)) return;
    setSelectedModel(model);
  }, [offer, setSelectedModel]);

  const value = {
    client: clientRef.current,
    connectionStatus,
    problem: clientRef.current.problem,
    enabled: !!voiceConfig?.enabled,
    connect,
    disconnect,
    models: offer?.models || [],
    refreshModels,
    selectedModel: model,
    setModel,
  };

  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}

export function useVoice() {
  const ctx = useContext(VoiceContext);
  if (!ctx) throw new Error('useVoice must be used within VoiceProvider');
  return ctx;
}
