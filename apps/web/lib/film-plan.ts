/* A fight film's plan (Isaac, 6 Nov): the arena's fight record (lib/fight.ts) turned into five key frames and
   the four 5-second shots between them, plus the HUD timeline the duel page plays over the shots
   (components/fight-film.tsx). Pure: no network, so the same fight always plans the same film.

   The story of every film:
     frame 0  face-off               shot 1  the loser's best blow lands on the winner (or the winner's first hit)
     frame 1  impact (setback)       shot 2  the hit pet is knocked back and recovers, powering up
     frame 2  recovery               shot 3  the winner's special (if it landed) and the finishing blow
     frame 3  impact (finisher)      shot 4  the knockout (or the loser running out of steam) and the win
     frame 4  the result
   Each shot starts on one frame and ends on the next, so every blow is drawn at the moment it lands rather
   than guessed by the video model. Pet A is always on the left, pet B on the right. */

import { CRIT, HEAVY, SPECIAL, SPECIAL_NAMES, STRIKE, COMBO, type Bout, type Fighter, type Step } from "./fight";

export type FilmPet = { name: string; fighter: Fighter };
export type Beat = {
  /** shot 0-3; `at` is seconds into that shot (5 s each); "end" holds the shot's last frame (hit-stop) */
  shot: number;
  at: number | "end";
  hp?: [number, number];
  call?: string;
  /** a white or gold flash and a shake on an impact */
  impact?: "hit" | "big";
  /** slow motion until this many seconds into the shot */
  slowUntil?: number;
  ko?: boolean;
};
export type FilmPlan = { frames: string[]; shots: string[]; beats: Beat[]; maxHp: [number, number]; winner: 0 | 1; knockout: boolean };

const SPECIES_WORDS: Record<string, string> = {
  cat: "orange tabby cat with a cream muzzle and belly, huge glossy brown eyes, rosy cheeks and a striped tail",
  pup: "coral-salmon puppy with a cream muzzle, chest and ear tips, short floppy dog ears hanging down (never long or upright), glossy navy eyes and a black nose",
  frog: "mint-green frog with a cream belly and chin, big glossy brown eyes on top of its head, rosy cheeks and a wide smile",
  owl: "lilac owl with a paler face, little ear tufts, huge glossy purple eyes, a small golden beak and stubby wing-arms",
  bot: "sky-blue robot with a round helmet head, a cream face with glossy brown eyes and rosy cheeks, a little antenna and chunky panelled arms",
  blob: "butterscotch-orange jelly blob with a pointed top, a glossy smooth body, a paler belly, big glossy brown eyes and stubby arms",
};
const TRAIT_WORDS: Record<string, string> = {
  crown: "wearing a small golden crown",
  halo: "with a soft glowing golden halo floating above its head",
  shades: "wearing cool black sunglasses",
  sparkle: "surrounded by tiny twinkling sparkles",
  comet: "with a glowing little comet mark on its forehead",
};
const ARENA =
  "SETTING (identical in every frame): a cosy miniature fighting arena, round padded purple mat ringed with a glowing warm orange light strip, " +
  "soft warm spotlights from above, a blurred cheering crowd of tiny toy animals behind, shallow depth of field, cinematic 16:9 side-on shot at the " +
  "pets' eye level, glossy chibi vinyl-toy 3D render, no text, no UI, no blood.";

function who(p: FilmPet): string {
  const trait = TRAIT_WORDS[p.fighter.rare];
  return `the ${SPECIES_WORDS[p.fighter.species] ?? `little ${p.fighter.species}`}${trait ? `, ${trait}` : ""}`;
}
const landed = (s: Step) => (s.outcome === 0 || s.outcome === CRIT) && s.dmg > 0;
const blow = (s: Step) => (s.mv === HEAVY ? "a huge swinging haymaker" : s.mv === SPECIAL ? "its special move" : s.mv === COMBO ? "a rapid punch combo" : s.mv === STRIKE ? "a sharp straight punch" : "a punch");

export function filmPlan(a: FilmPet, b: FilmPet, bout: Bout): FilmPlan {
  const pets = [a, b] as const;
  const W = bout.winner, L = (1 - W) as 0 | 1;
  const steps = bout.steps;
  const side = (i: 0 | 1) => (i === 0 ? "on the left" : "on the right");
  const looks =
    `CHARACTERS (keep exactly, chibi vinyl-toy 3D with big heads and short limbs): ${pets[0].name}, ${who(pets[0])}, stands ${side(0)}; ` +
    `${pets[1].name}, ${who(pets[1])}, stands ${side(1)}. The first reference image is ${pets[0].name}'s design, the second is ${pets[1].name}'s. `;

  // the setback: the loser's best landed blow on the winner, else the winner's first landed blow
  const byL = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.actor === L && landed(s));
  const byW = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.actor === W && landed(s));
  const setback = byL.length ? byL.reduce((x, y) => (y.s.dmg > x.s.dmg ? y : x)) : byW[0];
  const special = byW.find(({ s, i }) => s.mv === SPECIAL && i > (setback?.i ?? -1));
  const finisher = byW[byW.length - 1];
  const hitter = setback ? setback.s.actor : W, hit = (1 - hitter) as 0 | 1;
  const specialName = special ? SPECIAL_NAMES[pets[W].fighter.rare] ?? "Big Pounce" : null;

  const frames = [
    `${looks}They face each other in boxing stances two body-lengths apart, eyes locked, determined but adorable. ${ARENA}`,
    `${looks}FROZEN IMPACT MOMENT, like a fighting-game hit frame: ${pets[hitter].name} lands ${setback ? blow(setback.s) : "a punch"} squarely on ` +
      `${pets[hit].name}'s cheek, the fist visibly pressed into the soft squashed cheek, ${pets[hit].name}'s head snapping sideways, eyes squeezed shut, ` +
      `body tilting back off balance, a bright white-yellow impact starburst exactly at the contact point, shockwave rings and speed lines. Unmistakable contact. ${ARENA}`,
    `${looks}Mid-fight: ${pets[hit].name} has been knocked back and is landing on its back foot, wobbling but recovering; ` +
      `${pets[W].name} ${special ? "glows with gathering power" : "squares up, ready"}; a fading spark between them. ${ARENA}`,
    `${looks}FROZEN IMPACT MOMENT, a fighting-game finishing blow: ${pets[W].name} drives a powerful uppercut into ${pets[L].name}'s soft tummy, ` +
      `the belly squashed around the fist, ${pets[L].name} lifted a little off its feet and bent over the punch, eyes wide, a big golden impact ` +
      `starburst at the contact point, shockwave rings, speed lines, a puff of dust from the mat. Unmistakable contact. ${ARENA}`,
    bout.knockout
      ? `${looks}${pets[W].name} stands in a proud victory pose with one paw raised and golden sparkles around it; ${pets[L].name} lies flat on its back ` +
        `on the mat, knocked out, swirly cartoon dizzy stars circling its head, cute and unharmed. ${ARENA}`
      : `${looks}${pets[W].name} stands in a proud victory pose with one paw raised; ${pets[L].name} sits on the mat out of breath, exhausted but unharmed, ` +
        `the fight won on points. ${ARENA}`,
  ];
  const keep = "One continuous shot, no cuts, same arena, camera and crowd throughout; both characters keep their exact look and colours. ";
  const shots = [
    `${keep}The two bounce on their toes and circle once; ${pets[0].name} throws a quick jab that ${pets[1].name} slips, then ${pets[hitter].name} plants its ` +
      `feet, winds back and lands ${setback ? blow(setback.s) : "a punch"} squarely on ${pets[hit].name}'s cheek, the fist sinking in, ${pets[hit].name}'s head ` +
      `snapping sideways. Real weight and follow-through. Sound: footsteps on the mat, a whoosh, a loud meaty punch impact.`,
    `${keep}Right after the blow: ${pets[hit].name} is knocked backwards, stumbles and skids across the mat, shakes its head, then plants its back foot ` +
      `and steadies itself${special ? `, while ${pets[W].name} starts to glow with power` : ""}. Sound: a skid on the mat, the crowd gasps.`,
    `${keep}${special ? `${pets[W].name} unleashes its special move "${specialName}": it leaps up and slams down, a golden shockwave ring bursting across the mat and knocking ${pets[L].name} off balance. ` : ""}` +
      `${pets[L].name} swings wildly and misses as ${pets[W].name} ducks under it, then ${pets[W].name} explodes upward with a powerful uppercut that drives ` +
      `deep into ${pets[L].name}'s tummy, lifting it off its feet. Real weight and impact. Sound: ${special ? "a deep boom, " : ""}a whiff on the miss, a huge punch impact.`,
    bout.knockout
      ? `${keep}The uppercut launches ${pets[L].name} up into the air in slow motion; it spins backwards, crashes flat on its back onto the mat, bounces once ` +
        `and lies still with cartoon dizzy stars circling its head, knocked out. ${pets[W].name} lands and raises one paw in victory as sparkles fall and ` +
        `the crowd erupts. Sound: a whoosh, a heavy thud, a bell ringing three times, a roaring crowd.`
      : `${keep}${pets[L].name} staggers back and sits down on the mat, out of breath; the bell rings and ${pets[W].name} raises one paw in victory as the ` +
        `crowd cheers. Sound: a bell, a cheering crowd.`,
  ];

  // the HUD: health from the record at each beat
  const hpAt = (i: number | undefined): [number, number] => (i === undefined || i < 0 ? [bout.max_hp[0], bout.max_hp[1]] : steps[i].hp);
  const beforeSetback = setback ? setback.i - 1 : -1;
  const beats: Beat[] = [
    { shot: 0, at: 0, hp: hpAt(beforeSetback) },
    { shot: 0, at: "end", hp: hpAt(setback?.i), impact: setback?.s.outcome === CRIT ? "big" : "hit", call: setback?.s.outcome === CRIT ? "CRITICAL!" : undefined },
    { shot: 1, at: 4.5, hp: hpAt((special?.i ?? finisher?.i ?? steps.length) - 1) },
    ...(special ? [{ shot: 2, at: 1.2, call: `${specialName!.toUpperCase()}!`, hp: hpAt(special.i), impact: "hit" as const }] : []),
    { shot: 2, at: "end", hp: hpAt(finisher?.i), impact: "big" },
    bout.knockout ? { shot: 3, at: 2.4, ko: true, call: "K.O.!", slowUntil: 2.0 } : { shot: 3, at: 2.4, call: "TIME!" },
    { shot: 3, at: 3.6, call: `${pets[W].name.toUpperCase()} WINS!` },
  ];
  return { frames, shots, beats, maxHp: bout.max_hp, winner: W, knockout: bout.knockout };
}
