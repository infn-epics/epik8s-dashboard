/**
 * LiveKit room client for the experimental voice assistant.
 *
 * Mirrors the shape of PvwsClient (src/services/pvws.js): explicit
 * connect()/disconnect(), a _shouldReconnect guard, and status pub/sub via
 * onStatusChange(). Two deliberate differences from that convention:
 *
 *   - Reconnects use a capped backoff (computeBackoffDelay) instead of a
 *     flat delay, since WebRTC/SFU reconnects benefit from it. This is
 *     isolated to this class and does not change pvws.js/backendWs.js.
 *   - The microphone is NEVER opened by connect()/_open(). Only
 *     startTalking()/stopTalking() touch getUserMedia/publishTrack, and
 *     stopTalking() always calls track.stop() so the browser's mic
 *     indicator actually turns off (not just muted).
 *
 * Being in the room is not enough to get an answer: the agent has to be there too. So `connected` means
 * both, and the states before and beside it say what is missing (see STATUS).
 *
 * Data channel payloads are JSON objects matching the schemas in
 * src/voice/events.js (highlight, transcript, confirm_request). Outbound
 * events (confirm_action) are sent via sendData().
 */
import { getAccessToken } from './oidc.js';
import { DisconnectReason, Room, RoomEvent, Track, createLocalAudioTrack } from 'livekit-client';
import { computeBackoffDelay, MAX_RECONNECT_ATTEMPTS } from '../voice/events.js';

/**
 * idle        not in the room
 * connecting  asking for a token and joining
 * waiting     in the room, the agent is not there yet
 * connected   the agent is there and can be asked
 * silent      the agent did not come, also when asked again
 * replaced    the same person opened ARGUS in another window, which has it now
 * error       no connection; `problem` says why
 */
const AGENT_WAIT_MS = 20000; // longer than the token service ignores a repeated request for an agent (15 s)

const isAgent = (p) => Boolean(p?.isAgent || p?.identity?.startsWith('agent-'));

/** Address of the list of models beside the token address, or '' when there is none. */
export const modelsAddress = (tokenEndpoint) => (/\/token\/?$/.test(tokenEndpoint || '') ? tokenEndpoint.replace(/token\/?$/, 'models') : '');

/** Models the voice service offers now: { models, default }. Rejects when the service cannot say. */
export async function listVoiceModels(tokenEndpoint, fetchFn = (...a) => fetch(...a)) {
  const access = getAccessToken();
  const res = await fetchFn(modelsAddress(tokenEndpoint), { headers: access ? { Authorization: `Bearer ${access}` } : {}, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`The voice service answered ${res.status}`);
  const body = await res.json();
  const models = (Array.isArray(body?.models) ? body.models : []).filter((m) => typeof m === 'string' && m);
  if (!models.length) throw new Error('The voice service offers no model');
  return { models, default: models.includes(body.default) ? body.default : models[0] };
}

export default class VoiceRoomClient {
  constructor({ tokenEndpoint, serverUrl, roomName, identityPrefix = 'operator', model = '' } = {}) {
    this.tokenEndpoint = tokenEndpoint;
    this.serverUrl = serverUrl;
    this.roomName = roomName;
    this.identityPrefix = identityPrefix;
    this.model = model;

    this._room = null;
    this._micTrack = null;
    this._micStarting = false;
    this._micGeneration = 0; // invalidates superseded startTalking() attempts, see startTalking()
    this._audioEl = null;

    this._statusListeners = new Set();
    this._dataListeners = new Set();
    this._status = 'idle';
    this.problem = ''; // why the last attempt failed
    this._agentTimer = null;
    this._agentAsked = 0; // rooms joined in a row in which no agent came

    this._shouldReconnect = false;
    this._reconnectAttempt = 0;
    this._reconnectTimer = null;
    this._generation = 0; // invalidates superseded _open() attempts, see _open()
  }

  get status() {
    return this._status;
  }

  get connected() {
    return this._status === 'connected';
  }

  onStatusChange(cb) {
    this._statusListeners.add(cb);
    return () => this._statusListeners.delete(cb);
  }

  onData(cb) {
    this._dataListeners.add(cb);
    return () => this._dataListeners.delete(cb);
  }

  _setStatus(status) {
    this._status = status;
    for (const cb of this._statusListeners) cb(status);
  }

  _emitData(msg) {
    for (const cb of this._dataListeners) cb(msg);
  }

  /* ---- connect / disconnect (room + data channel only, no mic) ---- */

  async connect() {
    if (this._room || !this.tokenEndpoint || !this.serverUrl || !this.roomName) return;
    this._shouldReconnect = true;
    this._reconnectAttempt = 0;
    this._agentAsked = 0;
    await this._open();
  }

  disconnect() {
    this._generation += 1; // invalidate any in-flight _open() started before this call
    this._shouldReconnect = false;
    clearTimeout(this._reconnectTimer);
    clearTimeout(this._agentTimer);
    this.stopTalking();
    if (this._room) {
      this._room.disconnect();
      this._room = null;
    }
    this._detachRemoteAudio();
    this._setStatus('idle');
  }

  /**
   * Opens a room connection. Guarded by a generation counter rather than
   * `this._room` alone: `this._room` is only assigned after the async token
   * fetch resolves, so two overlapping _open() calls (e.g. React 18
   * StrictMode double-invoking the connect effect in dev, or any other
   * connect()/disconnect() race) would otherwise both pass the earlier
   * `if (this._room) return` guard in connect() and end up as two live
   * Room connections both feeding _emitData — duplicating every
   * data-channel event. Each _open() captures its own generation and bails
   * (disconnecting its room if one was created) if a newer call has
   * superseded it by the time an await resolves.
   */
  async _open() {
    const gen = (this._generation += 1);
    clearTimeout(this._agentTimer);
    this.problem = '';
    this._setStatus('connecting');
    let room;
    try {
      const token = await this._fetchToken();
      if (gen !== this._generation) return;

      room = new Room();

      room.on(RoomEvent.DataReceived, (payload) => {
        let msg;
        try { msg = JSON.parse(new TextDecoder().decode(payload)); } catch { return; }
        this._emitData(msg);
      });

      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Audio) this._attachRemoteAudio(track);
      });

      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === Track.Kind.Audio) this._detachRemoteAudio();
      });

      room.on(RoomEvent.Disconnected, (reason) => {
        if (gen !== this._generation) return; // stale room, already superseded/torn down
        clearTimeout(this._agentTimer);
        this._room = null;
        // One login has one place in the room. Joining again would throw out the other window, which
        // would do the same: neither would ever get an answer.
        if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
          this._shouldReconnect = false;
          this.stopTalking();
          this._detachRemoteAudio();
          this._setStatus('replaced');
          return;
        }
        this._setStatus('idle');
        this._scheduleReconnect();
      });

      const look = () => { if (gen === this._generation && this._room === room) this._lookForAgent(room); };
      room.on(RoomEvent.ParticipantConnected, look);
      room.on(RoomEvent.ParticipantDisconnected, look);

      await room.connect(this.serverUrl, token);
      if (gen !== this._generation) { room.disconnect(); return; }

      this._room = room;
      this._reconnectAttempt = 0;
      this._lookForAgent(room);
    } catch (err) {
      if (gen !== this._generation) return;
      console.warn('[VoiceRoom] connect failed:', err);
      this._room = null;
      this.problem = err?.message || '';
      this._setStatus('error');
      this._scheduleReconnect();
    }
  }

  /** Follow whether the agent is in the room; when it does not come, ask for one more, once. */
  _lookForAgent(room) {
    if ([...(room.remoteParticipants?.values() || [])].some(isAgent)) {
      clearTimeout(this._agentTimer);
      this._agentAsked = 0;
      if (this._status !== 'connected') this._setStatus('connected');
      return;
    }
    if (this._status === 'waiting' || this._status === 'silent') return;
    this._setStatus('waiting');
    clearTimeout(this._agentTimer);
    this._agentTimer = setTimeout(() => {
      if (this._room !== room) return;
      this._agentAsked += 1;
      if (this._agentAsked > 1) { this._setStatus('silent'); return; }
      this._generation += 1; // this room is left on purpose: no reconnect from its Disconnected event
      this._room = null;
      room.disconnect();
      this._open();
    }, AGENT_WAIT_MS);
  }

  async _fetchToken() {
    const identity = `${this.identityPrefix}-${Math.random().toString(36).slice(2, 8)}`;
    // Keycloak login: the token service authorises on this and hands back the
    // operator's private room (the server also fixes the identity).
    const access = getAccessToken();
    const res = await fetch(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(access ? { Authorization: `Bearer ${access}` } : {}) },
      body: JSON.stringify({ room: this.roomName, identity, model: this.model || undefined }),
    });
    if (res.status === 401) throw new Error('Accedi per usare ARGUS');
    if (res.status === 403) throw new Error('Il tuo account non può usare ARGUS su questa beamline');
    if (!res.ok) throw new Error(res.status === 400 ? 'Il servizio vocale non offre il modello richiesto' : `Il servizio vocale ha risposto ${res.status}`);
    const body = await res.json();
    if (!body?.token) throw new Error('Token endpoint response missing "token"');
    return body.token;
  }

  _scheduleReconnect() {
    if (!this._shouldReconnect) return;
    if (this._reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      this._setStatus('error');
      return;
    }
    const delay = computeBackoffDelay(this._reconnectAttempt);
    this._reconnectAttempt += 1;
    this._reconnectTimer = setTimeout(() => this._open(), delay);
  }

  /** Manual retry after the reconnect budget is exhausted (surfaced by the UI). */
  reconnectNow() {
    clearTimeout(this._reconnectTimer);
    clearTimeout(this._agentTimer);
    this._reconnectAttempt = 0;
    this._agentAsked = 0;
    this._shouldReconnect = true;
    this._generation += 1;
    this._room?.disconnect();
    this._room = null;
    this._open();
  }

  /**
   * ---- push-to-talk: the only methods that touch the microphone ----
   *
   * `createLocalAudioTrack()` can take an arbitrarily long time (it waits
   * on the native mic-permission prompt), so a quick press-release —
   * releasing the FAB before the permission prompt is even answered — can
   * land `stopTalking()`'s `if (!this._micTrack) return` guard *before*
   * `startTalking()` has assigned `this._micTrack`, letting the mic
   * publish proceed in the background with no way to stop it from the UI.
   * `_micGeneration` guards against this: stopTalking() always bumps it
   * immediately (synchronously), and startTalking() checks it at every
   * checkpoint after an await, tearing down whatever it just created
   * (track and/or published track) the moment it finds itself superseded.
   */

  async startTalking() {
    if (this._micTrack) return true;
    if (this._micStarting || !this._room) return false;
    this._micStarting = true;
    const gen = (this._micGeneration += 1);
    let track = null;
    try {
      track = await createLocalAudioTrack();
      if (gen !== this._micGeneration) { track.stop(); return false; } // released before mic was ready

      await this._room.localParticipant.publishTrack(track);
      if (gen !== this._micGeneration) {
        // released while the publish was in flight — tear down immediately
        if (this._room) { try { await this._room.localParticipant.unpublishTrack(track); } catch { /* ignore */ } }
        track.stop();
        return false;
      }
      this._micTrack = track;
      return true;
    } catch (err) {
      console.warn('[VoiceRoom] mic publish failed:', err);
      track?.stop();
      return false;
    } finally {
      this._micStarting = false;
    }
  }

  async stopTalking() {
    this._micGeneration += 1; // invalidate any in-flight startTalking()
    if (!this._micTrack) return false;
    const track = this._micTrack;
    this._micTrack = null;
    try {
      if (this._room) await this._room.localParticipant.unpublishTrack(track);
    } catch { /* room may already be gone */ }
    track.stop(); // releases the OS mic indicator, not just mutes
    return true;
  }

  get isTalking() {
    return !!this._micTrack;
  }

  /* ---- outbound data channel events ---- */

  sendData(obj) {
    if (!this._room) return;
    const payload = new TextEncoder().encode(JSON.stringify(obj));
    this._room.localParticipant.publishData(payload, { reliable: true });
  }

  /* ---- remote agent audio playback ---- */

  _attachRemoteAudio(track) {
    this._detachRemoteAudio();
    const el = track.attach();
    el.autoplay = true;
    el.style.display = 'none';
    document.body.appendChild(el);
    this._audioEl = el;
  }

  _detachRemoteAudio() {
    if (this._audioEl) {
      this._audioEl.remove();
      this._audioEl = null;
    }
  }
}
