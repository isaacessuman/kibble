import type { WorldApi, WorldPet } from "./engine";
import { decodePose, decodeRaceMsg, encodePose, encodeRaceMsg } from "./live";
import type { LiveEvents, LivePlayer, LiveSession } from "./live-client";

/* A stand-in for the live connection, for testing only (/town?debug&fakelive): two tabs of one browser see each other
   and can ask, answer and race as two players would, with no voice server, no sign-in and no microphone. Everything
   goes through the same encoders and the same checks as the real thing, a tenth of a second late, between tabs of
   this browser and nowhere else. It gives nobody anything they don't have: a pet shown as "yours" here is only a
   picture, and every server still asks who you really are. */

type Wire = { t: "hello"; id: string; pet: WorldPet } | { t: "bye"; id: string } | { t: "pose"; id: string; to?: string[]; data: number[] } | { t: "race"; id: string; to?: string[]; data: number[] } | { t: "kart"; id: string; to?: string[]; data: number[] } | { t: "gp"; id: string; to?: string[]; data: number[] };
export function goFake(api: WorldApi, ev: LiveEvents, pet: WorldPet): LiveSession {
  const id = `fake-${Math.random().toString(36).slice(2, 8)}`, ch = new BroadcastChannel("kibble-fake-live"), seen = new Map<string, WorldPet>(); let ended = false;
  const players = () => ev.onPlayers([...seen].map(([pid, p]): LivePlayer => ({ id: pid, name: p.name, talking: false, muted: false, pet: p })));
  const post = (m: Wire) => { if (!ended) ch.postMessage(m); };
  ch.onmessage = (e: MessageEvent<Wire>) => {
    const m = e.data; if (ended || !m || m.id === id) return;
    if (m.t === "hello") { if (!m.pet) return; const fresh = !seen.has(m.id); seen.set(m.id, m.pet); if (fresh) { api.addPlayer({ id: m.id, pet: m.pet }); post({ t: "hello", id, pet }); players(); } return; }
    if (m.t === "bye") { if (seen.delete(m.id)) { api.removePlayer(m.id); players(); } return; }
    if (!seen.has(m.id) || (m.to && !m.to.includes(id))) return;
    const data = Uint8Array.from(m.data);
    window.setTimeout(() => {
      if (ended) return;
      if (m.t === "pose") { const p = decodePose(data); if (p) api.movePlayer(m.id, p.x, p.z, p.heading, p.moving, p.air, p.kart); }
      else if (m.t === "race") { const r = decodeRaceMsg(data); if (r) ev.onRace?.(m.id, r); }
      else if (data.byteLength <= 96) ev.onData?.(m.t, m.id, data);
    }, 90);
  };
  post({ t: "hello", id, pet });
  const tick = window.setInterval(() => { const s = api.stats(); post({ t: "pose", id, data: [...encodePose({ x: s.x, z: s.z, heading: s.heading, moving: s.moving, air: s.flying ? s.y : null, kart: s.driving || s.racing })] }); }, 160);
  const leave = () => { if (ended) return; post({ t: "bye", id }); ended = true; clearInterval(tick); ch.close(); for (const pid of seen.keys()) api.removePlayer(pid); ev.onPlayers([]); };
  window.addEventListener("pagehide", leave, { once: true });
  return { id, talk: () => undefined, setMuted: () => undefined, leave, race: (to, m) => post({ t: "race", id, to: [to], data: [...encodeRaceMsg(m)] }), send: (topic, to, data) => post({ t: topic, id, to, data: [...data] }) };
}
