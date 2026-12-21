import type { Engine, Pick } from "../engine.ts";
import { readRequest, type Request } from "./query.ts";

// Surprise me: a few quick questions, then a few picks drawn at random from
// the best matches, so the same answers don't always give the same movies.

export interface Choice {
  value: string;
  text: string;
  hint: string;
  params: Record<string, string>; // what it adds to an ordinary request
}

export interface Question {
  name: string;
  text: string;
  choices: Choice[];
}

export const questions: Question[] = [
  {
    name: "mood",
    text: "What kind of night is it?",
    choices: [
      { value: "cozy", text: "Cozy", hint: "blanket, tea, nothing bad happens", params: { vibe: "cozy" } },
      { value: "good", text: "Feel good", hint: "leave smiling", params: { vibe: "feel-good" } },
      { value: "funny", text: "Make me laugh", hint: "comedy first", params: { vibe: "funny" } },
      { value: "absurd", text: "Gloriously silly", hint: "absurd and deadpan", params: { vibe: "absurd" } },
      { value: "love", text: "Romance", hint: "falling for someone", params: { vibe: "romantic" } },
      { value: "cry", text: "A good cry", hint: "bittersweet", params: { vibe: "bittersweet" } },
      { value: "tense", text: "Edge of my seat", hint: "suspense and nerves", params: { vibe: "tense" } },
      { value: "scary", text: "Scare me", hint: "lights off", params: { vibe: "scary" } },
      { value: "rush", text: "Pure adrenaline", hint: "fast and loud", params: { vibe: "adrenaline" } },
      { value: "heist", text: "A clever heist", hint: "the plan, the crew, the twist", params: { vibe: "heist" } },
      { value: "dark", text: "Dark and gritty", hint: "crime, grime, consequences", params: { vibe: "gritty" } },
      { value: "noir", text: "Stylish", hint: "neon, shadows, cool", params: { vibe: "stylish" } },
      { value: "mind", text: "Bend my mind", hint: "twists and big ideas", params: { vibe: "mind-bending" } },
      { value: "think", text: "Make me think", hint: "big questions", params: { vibe: "thought-provoking" } },
      { value: "slow", text: "Slow and beautiful", hint: "atmosphere over plot", params: { vibe: "atmospheric" } },
      { value: "strange", text: "Something strange", hint: "dreamlike and weird", params: { vibe: "surreal" } },
      { value: "epic", text: "Something epic", hint: "big, sweeping, grand", params: { vibe: "epic" } },
      { value: "future", text: "Bleak futures", hint: "dystopias and cyberpunk", params: { vibe: "dystopian" } },
      { value: "young", text: "Growing up", hint: "coming of age", params: { vibe: "coming of age" } },
      { value: "road", text: "Hit the road", hint: "road trips", params: { vibe: "road trip" } },
    ],
  },
  {
    name: "length",
    text: "How long have you got?",
    choices: [
      { value: "quick", text: "A quick one", hint: "90 minutes tops", params: { max: "90" } },
      { value: "short", text: "Not long", hint: "under 1 h 40", params: { max: "100" } },
      { value: "evening", text: "An evening", hint: "two hours or so", params: { max: "135" } },
      { value: "long", text: "All night", hint: "2 h 20 and up", params: { min: "140" } },
      { value: "any", text: "Doesn't matter", hint: "", params: {} },
    ],
  },
  {
    name: "era",
    text: "Old or new?",
    choices: [
      { value: "golden", text: "Black and white days", hint: "before 1960", params: { to: "1959" } },
      { value: "classic", text: "60s and 70s", hint: "1960–1979", params: { from: "1960", to: "1979" } },
      { value: "80s", text: "The 80s", hint: "1980–1989", params: { from: "1980", to: "1989" } },
      { value: "90s", text: "The 90s", hint: "1990–1999", params: { from: "1990", to: "1999" } },
      { value: "00s", text: "The 2000s", hint: "2000–2009", params: { from: "2000", to: "2009" } },
      { value: "10s", text: "The 2010s", hint: "2010–2019", params: { from: "2010", to: "2019" } },
      { value: "recent", text: "Brand new", hint: "2020 on", params: { from: "2020" } },
      { value: "any", text: "Any time", hint: "", params: {} },
    ],
  },
  {
    name: "fame",
    text: "Famous or forgotten?",
    choices: [
      { value: "known", text: "A crowd-pleaser", hint: "everyone's seen it but me", params: { fame: "known" } },
      { value: "hidden", text: "A hidden gem", hint: "well liked, little known", params: { fame: "hidden" } },
      { value: "acclaimed", text: "Highly rated", hint: "IMDb 7.5 and up", params: { rating: "7.5" } },
      { value: "any", text: "Either", hint: "", params: {} },
    ],
  },
  {
    name: "place",
    text: "From where?",
    choices: [
      { value: "english", text: "In English", hint: "no subtitles", params: { lang: "en" } },
      { value: "subtitles", text: "Subtitles welcome", hint: "anything but English", params: { lang: "-en" } },
      { value: "notus", text: "Not Hollywood", hint: "anywhere but the US", params: { country: "-US" } },
      { value: "fr", text: "France", hint: "", params: { country: "FR" } },
      { value: "jp", text: "Japan", hint: "", params: { country: "JP" } },
      { value: "kr", text: "Korea", hint: "", params: { country: "KR" } },
      { value: "in", text: "India", hint: "", params: { country: "IN" } },
      { value: "any", text: "Anywhere", hint: "", params: {} },
    ],
  },
];

// POOL is how many of the best matches the draw is from.
export const POOL = 40;
export const DRAWN = 5;

export interface Answers {
  chosen: Choice[]; // one per question, in order
  unseen: boolean;
  seed: number;
}

// readAnswers takes the answers from the address; undefined until all are in.
export function readAnswers(p: URLSearchParams): Answers | undefined {
  const chosen = questions.map((q) => q.choices.find((c) => c.value === p.get(q.name)));
  if (chosen.some((c) => c === undefined)) return undefined;
  const seed = Number(p.get("seed"));
  return {
    chosen: chosen as Choice[],
    unseen: p.get("new") !== "0",
    seed: Number.isInteger(seed) && seed > 0 ? seed : 1,
  };
}

// asRequest is the ordinary request the answers stand for: what "See them
// all" opens.
export function asParams(a: Answers): URLSearchParams {
  const p = new URLSearchParams();
  for (const c of a.chosen) for (const [k, v] of Object.entries(c.params)) p.set(k, v);
  if (a.unseen) p.set("mode", "new");
  return p;
}

export function surprise(a: Answers, engine: Engine): { request: Request; picks: Pick[] } {
  const p = asParams(a);
  p.set("n", String(POOL));
  const request = readRequest(p, engine);
  return { request, picks: draw(engine.recommend(request.query), DRAWN, a.seed) };
}

// draw takes n at random, the better matches more likely: weight is the
// score cubed, so a 90% match is about twice as likely as a 70% one.
export function draw(picks: Pick[], n: number, seed: number): Pick[] {
  const rand = mulberry32(seed);
  const left = [...picks], out: Pick[] = [];
  while (out.length < n && left.length > 0) {
    const weights = left.map((p) => Math.max(0.001, p.scores.total) ** 3);
    let r = rand() * weights.reduce((a, b) => a + b, 0);
    let i = 0;
    while (i < left.length - 1 && (r -= weights[i]) > 0) i++;
    out.push(left.splice(i, 1)[0]);
  }
  return out;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const newSeed = () => 1 + Math.floor(Math.random() * 2 ** 31);
