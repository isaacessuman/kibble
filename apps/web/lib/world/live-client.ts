import type { Participant, RemoteParticipant, RemoteTrack, RemoteTrackPublication, Room } from "livekit-client";
import type { WorldApi } from "./engine";
import { MAX_TALK_MS, UNSUBSCRIBE_AT, decodePose, decodeRaceMsg, encodePose, encodeRaceMsg, petFromMeta, volumeAt, wantVoice, type RaceMsg } from "./live";
import type { WorldPet } from "./engine";

/* The live connection, loaded only when someone presses Go online. Who a player is comes from what the server signed into their
   token, never from what their browser says. The microphone is captured only while Talk is held and is released in between. */

export type LivePlayer = { id: string; name: string; talking: boolean; muted: boolean; /** the pet they walk as (from the token the server signed) */ pet: WorldPet | null };
export type LiveEvents = {
  onPlayers: (l: LivePlayer[]) => void; onEnded: (why: string) => void; onNote: (t: string) => void; onMic: (on: boolean) => void;
  /** a question or an answer about racing a pet, from that player (never from one who is muted) */ onRace?: (from: string, m: RaceMsg) => void;
  /** a live race's own talk (lib/world/race-net.ts): karts' positions, and the rest */ onData?: (topic: "kart" | "gp", from: string, data: Uint8Array) => void;
};
export type LiveSession = {
  talk: (on: boolean) => void; setMuted: (id: string, on: boolean) => void; leave: () => void; /** who this player is to the others */ id: string;
  /** to one player only */ race: (to: string, m: RaceMsg) => void;
  /** a live race's talk, to the players in it only: positions unreliably and often, the rest reliably */ send: (topic: "kart" | "gp", to: string[], data: Uint8Array<ArrayBuffer>) => void;
};

const MUTED = "kibble.isles.muted", IDLE_MS = 15 * 60_000;
const readMuted = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(MUTED) ?? "[]")); } catch { return new Set<string>(); } };

export async function goLive(url: string, token: string, api: WorldApi, ev: LiveEvents): Promise<LiveSession> {
  const { ConnectionState, DisconnectReason, Room: LiveRoom, RoomEvent, Track } = await import("livekit-client");
  const room: Room = new LiveRoom({ webAudioMix: true, disconnectOnPageLeave: true, stopLocalTrackOnUnpublish: true, publishDefaults: { stopMicTrackOnMute: true }, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const muted = readMuted(), audioEls = new Map<string, HTMLMediaElement[]>();
  let speaking = new Set<string>(), ended = false;

  const players = () => ev.onPlayers([...room.remoteParticipants.values()].map((p) => { const pet = petFromMeta(p.metadata); return { id: p.identity, name: pet?.name ?? p.identity, talking: speaking.has(p.identity) && !muted.has(p.identity), muted: muted.has(p.identity), pet }; }));
  const add = (p: RemoteParticipant) => { const pet = petFromMeta(p.metadata); if (pet) api.addPlayer({ id: p.identity, pet }); players(); };
  const dropAudio = (id: string) => { for (const el of audioEls.get(id) ?? []) el.remove(); audioEls.delete(id); };

  room.on(RoomEvent.ParticipantConnected, add);
  room.on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => { api.removePlayer(p.identity); dropAudio(p.identity); speaking.delete(p.identity); players(); });
  room.on(RoomEvent.DataReceived, (data: Uint8Array, p?: RemoteParticipant, _k?: unknown, topic?: string) => {
    if (!p) return;
    if (topic === "race") { const m = decodeRaceMsg(data); if (m && !muted.has(p.identity)) ev.onRace?.(p.identity, m); return; }
    if (topic === "kart" || topic === "gp") { if (!muted.has(p.identity) && data.byteLength <= 96) ev.onData?.(topic, p.identity, data); return; }
    if (topic !== "pose") return;
    const pose = decodePose(data);
    if (pose) api.movePlayer(p.identity, pose.x, pose.z, pose.heading, pose.moving, pose.air, pose.kart);
  });
  room.on(RoomEvent.ActiveSpeakersChanged, (list: Participant[]) => {
    speaking = new Set(list.map((p) => p.identity));
    api.setTalking([...speaking].filter((id) => !muted.has(id)));
    players();
  });
  room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, p: RemoteParticipant) => {
    if (track.kind !== Track.Kind.Audio) return;
    const el = track.attach(); el.style.display = "none"; document.body.append(el);
    audioEls.set(p.identity, [...(audioEls.get(p.identity) ?? []), el]);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, p: RemoteParticipant) => {
    const gone = track.detach(); for (const el of gone) el.remove();
    audioEls.set(p.identity, (audioEls.get(p.identity) ?? []).filter((el) => !gone.includes(el)));
  });

  // browsers only start sound from a tap or key, and joining takes longer than that permission lasts
  const unlock = () => { if (!room.canPlaybackAudio) void room.startAudio().catch(() => undefined); };
  window.addEventListener("pointerdown", unlock); window.addEventListener("keydown", unlock);

  let timers: number[] = [];
  const stop = () => {
    ended = true;
    for (const t of timers) clearInterval(t);
    timers = [];
    window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock);
    for (const p of room.remoteParticipants.values()) api.removePlayer(p.identity);
    for (const id of [...audioEls.keys()]) dropAudio(id);
    ev.onMic(false); ev.onPlayers([]);
  };
  room.on(RoomEvent.Disconnected, (reason?: number) => {
    if (ended) return;
    stop();
    ev.onEnded(reason === DisconnectReason.DUPLICATE_IDENTITY ? "You went online in another tab, so this one left." : reason === DisconnectReason.PARTICIPANT_REMOVED ? "Several players reported you, so you're offline for a day." : "The connection dropped, so you're offline now.");
  });

  try { await room.connect(url, token, { autoSubscribe: false }); } catch (e) { stop(); await room.disconnect().catch(() => undefined); throw e; }
  unlock();
  // the voice server itself sends this player's voice only to players near their pet, not just each listener's own page
  // choosing to listen: a modified page can't hear anyone from across the map
  let allowed = "";
  const allow = (ids: string[]) => { const k = ids.sort().join("|"); if (k === allowed) return; allowed = k; try { room.localParticipant.setTrackSubscriptionPermissions(false, ids.map((participantIdentity) => ({ participantIdentity, allowAll: true }))); } catch { /* tried again on the next tick */ allowed = ""; } };
  allow([]);
  for (const p of room.remoteParticipants.values()) add(p);

  // Holding and letting go can overlap the mic switching on (the first press also shows the browser's permission box), so only the
  // latest wish counts and the switches run one at a time.
  let wanted = false, micOn = false, switching = false, heldSince = 0, lastActive = Date.now();
  const applyMic = async () => {
    if (switching) return;
    switching = true;
    try {
      while (micOn !== wanted && !ended) {
        const next = wanted;
        await room.localParticipant.setMicrophoneEnabled(next);
        micOn = next;
        ev.onMic(next);
      }
    } catch {
      wanted = false; micOn = false; ev.onMic(false);
      ev.onNote("Your browser didn't give Kibble the microphone. Allow it for this site, then hold Talk again.");
    }
    switching = false;
    // left while the mic was still switching on (say, on the browser's permission box): make sure it's off
    if (ended) { await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined); for (const t of room.localParticipant.audioTrackPublications.values()) t.track?.stop(); }
  };
  const talk = (on: boolean) => { if (ended || wanted === on) return; wanted = on; if (on) { heldSince = Date.now(); lastActive = heldSince; } void applyMic(); };

  // where this player is, about six times a second while moving and once a second standing still
  let sent = "", sentAt = 0, lastX = NaN, lastZ = NaN;
  timers.push(window.setInterval(() => {
    if (room.state !== ConnectionState.Connected) return;
    const s = api.stats(), key = `${s.x.toFixed(1)},${s.z.toFixed(1)},${s.heading.toFixed(2)},${s.moving},${s.flying ? s.y.toFixed(1) : ""},${s.driving || s.racing}`, now = Date.now();
    if (key === sent && now - sentAt < 1000) return;
    sent = key; sentAt = now;
    if (Math.hypot(s.x - lastX, s.z - lastZ) > 0.2 || Number.isNaN(lastX)) { lastX = s.x; lastZ = s.z; lastActive = now; }
    void room.localParticipant.publishData(encodePose({ x: s.x, z: s.z, heading: s.heading, moving: s.moving, air: s.flying ? s.y : null, kart: s.driving || s.racing }), { reliable: false, topic: "pose" }).catch(() => undefined);
  }, 160));

  // who can be heard from here, and how loud; an unheard player costs no audio at all
  const hear = () => {
    const s = api.stats(), near: string[] = [];
    for (const p of room.remoteParticipants.values()) {
      const spot = api.playerSpot(p.identity), d = spot ? Math.hypot(spot.x - s.x, spot.z - s.z) : Infinity;
      if (d < UNSUBSCRIBE_AT + 6) near.push(p.identity);
      const pub = p.getTrackPublication(Track.Source.Microphone) as RemoteTrackPublication | undefined;
      if (pub) { const want = !muted.has(p.identity) && wantVoice(d, pub.isDesired); if (want !== pub.isDesired) pub.setSubscribed(want); }
      p.setVolume(muted.has(p.identity) ? 0 : volumeAt(d), Track.Source.Microphone);
    }
    allow(near);
  };
  timers.push(window.setInterval(hear, 250));

  const leave = () => { if (ended) return; stop(); void room.disconnect().catch(() => undefined); };
  timers.push(window.setInterval(() => {
    const now = Date.now();
    if (wanted && now - heldSince > MAX_TALK_MS) talk(false);
    if (now - lastActive > IDLE_MS) { leave(); ev.onEnded("You stood still for 15 minutes, so you're offline now."); }
  }, 1000));

  players();
  return {
    talk, leave, id: room.localParticipant.identity,
    send: (topic, to, data) => { const live = to.filter((id) => room.remoteParticipants.has(id)); if (!ended && live.length) void room.localParticipant.publishData(data, { reliable: topic === "gp", topic, destinationIdentities: live }).catch(() => undefined); },
    race: (to, m) => { if (!ended && room.remoteParticipants.has(to)) void room.localParticipant.publishData(encodeRaceMsg(m), { reliable: true, topic: "race", destinationIdentities: [to] }).catch(() => undefined); },
    setMuted: (id, on) => {
      if (on) muted.add(id); else muted.delete(id);
      try { localStorage.setItem(MUTED, JSON.stringify([...muted])); } catch { /* muted for this visit */ }
      api.setTalking([...speaking].filter((x) => !muted.has(x)));
      hear(); players();
    },
  };
}
