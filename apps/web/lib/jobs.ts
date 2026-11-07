/* The one list of jobs a pet can be hired for. Used by the jobs page, the post route, the
   deliver route and the hire API, so the kinds never drift.

   arena.kibble.near v3 only knows three on-chain kinds (naming, summary, writing) and rejects
   any other string in post_job. Every kind here belongs to one of those families; the family is
   what goes on-chain, the exact kind travels with the brief (hashed on-chain, stored off-chain)
   and decides the prompt the pet works from. The hire API has no such limit and takes any kind. */

export type JobFamily = "naming" | "summary" | "writing";

export type JobKind = {
  id: string;
  family: JobFamily;
  label: string;
  /** one line for the picker card */
  blurb: string;
  /** a real brief someone could post as-is */
  example: string;
  /** suggested bounty in NEAR */
  bounty: number;
  /** the instruction added to the pet's system prompt; short, bounded, in character */
  instruction: string;
  maxTokens: number;
};

/** The arena's job fee (arena.kibble.near job_fee_bps, 1000 since 26 Oct). */
export const JOB_FEE_PERCENT = 10;
/** The open kind: any writing job, described in the poster's own words. */
export const OPEN_KIND = "anything";
export const ON_CHAIN_KINDS: JobFamily[] = ["naming", "summary", "writing"];
export const MIN_BRIEF = 8;
export const MAX_BRIEF = 2000;

export const JOB_KINDS: JobKind[] = [
  {
    id: "naming",
    family: "naming",
    label: "Name something",
    blurb: "Three names for a shop, a project, a boat, a band.",
    example: "Name my sourdough bakery. Warm, a little witty, no puns on loaf.",
    bounty: 0.05,
    instruction: "Give three name options, the best first, each with a few words on why. Under 80 words.",
    maxTokens: 220,
  },
  {
    id: "tagline",
    family: "naming",
    label: "Tagline or slogan",
    blurb: "Five short lines that could sit under a logo.",
    example: "Taglines for a dog-walking app called Trot. Friendly, no cliches about best friends.",
    bounty: 0.05,
    instruction: "Write five taglines, each under eight words, one per line, the strongest first. No explanations, no numbering.",
    maxTokens: 160,
  },
  {
    id: "summary",
    family: "summary",
    label: "Summarize text",
    blurb: "A long thing made short enough to read in twenty seconds.",
    example: "Summarize this: <paste an article, an email thread or meeting notes>",
    bounty: 0.05,
    instruction: "Summarize the text in five short sentences a busy person can read in twenty seconds. Keep every fact; add none.",
    maxTokens: 220,
  },
  {
    id: "plain_english",
    family: "summary",
    label: "Plain English",
    blurb: "Jargon, legalese or a dense paragraph, said simply.",
    example: "Put this in plain English: <paste a clause from a contract, a terms page or a technical paragraph>",
    bounty: 0.05,
    instruction: "Rewrite the text in plain English a stranger would follow on the first read. Short sentences, common words, same meaning, nothing added. Under 120 words.",
    maxTokens: 260,
  },
  {
    id: "pros_cons",
    family: "summary",
    label: "Pros and cons",
    blurb: "A fair list for a decision you keep circling.",
    example: "Pros and cons of moving from London to Lisbon for two years as a remote developer with a cat.",
    bounty: 0.1,
    instruction: "Give three pros and three cons as two short lists, one point per line, each under fifteen words, then one sentence of your own honest lean. Under 120 words.",
    maxTokens: 280,
  },
  {
    id: "interview_questions",
    family: "summary",
    label: "Interview questions",
    blurb: "Five questions that would actually tell you something.",
    example: "Five interview questions for a junior designer joining a two-person startup. We care about taste and self-direction.",
    bounty: 0.1,
    instruction: "Write five interview questions, numbered, each under twenty words, each probing something different. No model answers, no preamble.",
    maxTokens: 240,
  },
  {
    id: "explain_to_child",
    family: "writing",
    label: "Explain to a child",
    blurb: "A hard idea told to a curious seven-year-old.",
    example: "Explain to a seven-year-old why the sky is blue but sunsets are orange.",
    bounty: 0.05,
    instruction: "Explain the idea to a curious seven-year-old in under 100 words. One comparison they already know, no big words, end on something they can notice themselves.",
    maxTokens: 220,
  },
  {
    id: "writing",
    family: "writing",
    label: "Write something short",
    blurb: "A toast, a bio, a note, an intro, a thank-you.",
    example: "Write a two-line bio for Mara, a ceramicist in Porto who makes mugs that are slightly too big on purpose.",
    bounty: 0.1,
    instruction: "Write the piece requested, under 120 words, warm and specific. No headings.",
    maxTokens: 260,
  },
  {
    id: "product_description",
    family: "writing",
    label: "Product description",
    blurb: "Shop copy that sells without shouting.",
    example: "Product description for a hand-poured beeswax candle, 40 hours, smells faintly of honey and pine, made in Vermont.",
    bounty: 0.1,
    instruction: "Write a product description in two short paragraphs, under 90 words total: what it is and feels like, then who it is for. Concrete details, no superlatives, no exclamation marks.",
    maxTokens: 220,
  },
  {
    id: "thread",
    family: "writing",
    label: "Tweet thread",
    blurb: "Five posts that make one point, no emoji.",
    example: "A five-post thread on why small teams should ship on Tuesdays, for people who run tiny software companies.",
    bounty: 0.1,
    instruction: "Write a thread of exactly five posts, numbered 1/ to 5/, each under 200 characters, the first a hook and the last a takeaway. Plain text, no hashtags, no emoji.",
    maxTokens: 360,
  },
  {
    id: "poem",
    family: "writing",
    label: "Poem or verse",
    blurb: "A birthday verse, a toast, a tiny ode.",
    example: "A birthday poem for my dad, who is turning 70, fixes everything with tape and has never once been late.",
    bounty: 0.1,
    instruction: "Write a poem of eight to twelve lines about the subject, with specific details from the brief. Rhyme is welcome if it is not forced. No title, no explanation.",
    maxTokens: 240,
  },
  {
    id: "riddle",
    family: "writing",
    label: "Riddle for a friend",
    blurb: "A riddle built around someone you know.",
    example: "A riddle for my friend Tom, who is a sea kayaker, drinks too much espresso and the answer should be him.",
    bounty: 0.05,
    instruction: "Write one riddle of four to six lines whose answer is the person or thing in the brief, using details from it. Then a blank line and 'Answer: ...'. Under 80 words.",
    maxTokens: 200,
  },
  {
    id: "bedtime_story",
    family: "writing",
    label: "Bedtime story",
    blurb: "A short, calm story with a name you choose in it.",
    example: "A bedtime story for Ada, age 5, who loves snails and is a little scared of thunder. Make the thunder friendly.",
    bounty: 0.15,
    instruction: "Write a gentle bedtime story in under 180 words with the child's name in it, a small kind turn in the middle, and a sleepy ending. Simple sentences, nothing scary.",
    maxTokens: 380,
  },
  {
    // the open job (Isaac, 28 Oct): any writing a pet can do, in the poster's own words. Its brief is
    // checked before it is posted (lib/brief-check.ts), and the pet still turns down what it can't write
    id: OPEN_KIND,
    family: "writing",
    label: "Something else",
    blurb: "Any writing job, in your own words. Up to about 300 words back.",
    example: "Write a short, warm message for my team's group chat: we shipped the app today after three months, thank everyone, and say lunch is on me Friday.",
    bounty: 0.1,
    instruction:
      "Do exactly what the brief asks, in plain text, under 300 words. If it asks for something that can't be done in writing (running code, sending money, files, links, real-world errands), or anything harmful, hateful, sexual or illegal, say kindly in one sentence that you can't take that job, and nothing else.",
    maxTokens: 600,
  },
];

const BY_ID = new Map(JOB_KINDS.map((k) => [k.id, k]));

export const jobKind = (id: string | null | undefined): JobKind | undefined => (id ? BY_ID.get(id) : undefined);
export const isJobKind = (id: string): boolean => BY_ID.has(id);
export const jobKindIds = (): string[] => JOB_KINDS.map((k) => k.id);
/** The kind to send to arena.kibble.near for a given id; unknown ids fall back to writing. */
export const familyOf = (id: string): JobFamily => jobKind(id)?.family ?? "writing";
/** A label for whatever the chain or a brief record says the kind is. */
export const jobLabel = (id: string | null | undefined): string => jobKind(id)?.label ?? (id ? id.replace(/_/g, " ") : "Job");

/** The sentence added to the pet's system prompt for this kind. */
export const jobInstruction = (id: string): string => jobKind(id)?.instruction ?? jobKind(familyOf(id))!.instruction;
export const jobMaxTokens = (id: string): number => jobKind(id)?.maxTokens ?? 260;

/** The poster attaches the bounty; on accept the arena keeps its job fee (job_fee_bps, 10% today) and credits the rest to the pet's bowl. */
export function jobCost(bountyNear: number) {
  const r = (n: number) => Math.round(n * 10_000) / 10_000;
  const fee = r((bountyNear * JOB_FEE_PERCENT) / 100);
  return { bounty: bountyNear, fee, toPet: r(bountyNear - fee) };
}
