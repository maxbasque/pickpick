import type { Engine, Pick } from "../engine.ts";
import { readRequest, type Request } from "./query.ts";

// Surprise me: three quick questions, then a few picks drawn at random from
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
      { value: "funny", text: "Make me laugh", hint: "comedy first", params: { vibe: "funny" } },
      { value: "tense", text: "Edge of my seat", hint: "suspense and nerves", params: { vibe: "tense" } },
      { value: "scary", text: "Scare me", hint: "lights off", params: { vibe: "scary" } },
      { value: "mind", text: "Bend my mind", hint: "twists and big ideas", params: { vibe: "mind-bending" } },
      { value: "cry", text: "A good cry", hint: "bittersweet", params: { vibe: "bittersweet" } },
      { value: "rush", text: "Pure adrenaline", hint: "fast and loud", params: { vibe: "adrenaline" } },
      { value: "dark", text: "Dark and gritty", hint: "crime, grime, consequences", params: { vibe: "gritty" } },
      { value: "strange", text: "Something strange", hint: "dreamlike and weird", params: { vibe: "surreal" } },
    ],
  },
  {
    name: "length",
    text: "How long have you got?",
    choices: [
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
      { value: "classic", text: "A classic", hint: "before 1980", params: { to: "1979" } },
      { value: "middle", text: "80s to 2000s", hint: "1980–2009", params: { from: "1980", to: "2009" } },
      { value: "recent", text: "Something recent", hint: "2010 on", params: { from: "2010" } },
      { value: "any", text: "Surprise me", hint: "", params: {} },
    ],
  },
];

// POOL is how many of the best matches the draw is from.
export const POOL = 30;
export const DRAWN = 3;

export interface Answers {
  chosen: Choice[]; // one per question, in order
  unseen: boolean;
  stream: boolean; // only on the user's services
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
    stream: p.get("stream") === "1",
    seed: Number.isInteger(seed) && seed > 0 ? seed : 1,
  };
}

// asRequest is the ordinary request the answers stand for: what "See them
// all" opens.
export function asParams(a: Answers): URLSearchParams {
  const p = new URLSearchParams();
  for (const c of a.chosen) for (const [k, v] of Object.entries(c.params)) p.set(k, v);
  if (a.unseen) p.set("mode", "new");
  if (a.stream) p.set("stream", "1");
  return p;
}

export function surprise(
  a: Answers,
  engine: Engine,
  onMyServices?: () => Set<number> | undefined,
): { request: Request; picks: Pick[] } {
  const p = asParams(a);
  p.set("n", String(POOL));
  const request = readRequest(p, engine, onMyServices);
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
