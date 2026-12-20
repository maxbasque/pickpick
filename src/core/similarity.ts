import ignored from "../../data/ignored-tags.json" with { type: "json" };
import { clamp, weights } from "./score.ts";

const ignore = new RegExp(`^(${ignored.patterns.join("|")})$`);
export const saysSomething = (tag: string) => !ignore.test(tag);

// TMDB also files a movie's tone as keywords ("biting", "commanding"). One
// such word is too vague to call two movies alike; the Tag Genome, which rates
// every movie on every mood, does that properly.
const tone = new Set(ignored.tone);
export const isTopic = (tag: string) => saysSomething(tag) && !tone.has(tag);

// Genome holds the Tag Genome's movies x tags table, prepared for two
// questions: how strongly does a tag apply, and how alike are two movies.
export class Genome {
  #row: Map<number, number>;
  #col: Map<string, number>;
  #mean: Float32Array;
  #high: Float32Array;
  #raw: Uint8Array;
  #vectors: Float32Array; // unit length, so a dot product is a cosine

  constructor(readonly tags: string[], movies: { id: number; scores: Uint8Array }[]) {
    const T = tags.length, N = movies.length;
    this.#row = new Map(movies.map((m, i) => [m.id, i]));
    this.#col = new Map(tags.map((t, i) => [t, i]));
    this.#raw = new Uint8Array(N * T);
    movies.forEach((m, i) => this.#raw.set(m.scores, i * T));

    this.#mean = new Float32Array(T);
    this.#high = new Float32Array(T);
    const weight = new Float32Array(T);
    for (let t = 0; t < T; t++) {
      const histogram = new Uint32Array(256);
      let sum = 0, squares = 0;
      for (let i = t; i < N * T; i += T) {
        const s = this.#raw[i];
        histogram[s]++;
        sum += s;
        squares += s * s;
      }
      const mean = sum / N;
      let high = 255;
      for (let above = 0; high > 0 && (above += histogram[high]) < N / 100; high--);
      this.#mean[t] = mean;
      this.#high[t] = Math.max(high, mean + 1, 90); // a tag that barely applies anywhere stays weak
      // common tags would drown out telling ones; dividing by the root of the
      // spread evens that out without letting the rarest take over
      const sd = Math.sqrt(Math.max(0, squares / N - mean * mean)) / 255;
      weight[t] = saysSomething(tags[t]) ? 1 / Math.sqrt(sd + 0.02) : 0;
    }

    this.#vectors = new Float32Array(N * T);
    for (let m = 0; m < N; m++) {
      let norm = 0;
      for (let t = 0, i = m * T; t < T; t++, i++) {
        const v = (this.#raw[i] - this.#mean[t]) * weight[t];
        this.#vectors[i] = v;
        norm += v * v;
      }
      norm = Math.sqrt(norm) || 1;
      for (let i = m * T; i < (m + 1) * T; i++) this.#vectors[i] /= norm;
    }
  }

  has(movie: number): boolean {
    return this.#row.has(movie);
  }
  knows(tag: string): boolean {
    return this.#col.has(tag);
  }

  // relevance is 0 for a tag's average movie and 1 for its top percent.
  relevance(movie: number, tag: string): number | undefined {
    const row = this.#row.get(movie), t = this.#col.get(tag);
    if (row === undefined || t === undefined) return undefined;
    return clamp((this.#raw[row * this.tags.length + t] - this.#mean[t]) / (this.#high[t] - this.#mean[t]));
  }

  // cosine runs from about -0.3 to 1; unrelated movies are near 0.
  cosine(a: number, b: number): number | undefined {
    const ra = this.#row.get(a), rb = this.#row.get(b);
    if (ra === undefined || rb === undefined) return undefined;
    const T = this.tags.length, v = this.#vectors;
    let sum = 0;
    for (let t = 0, i = ra * T, j = rb * T; t < T; t++, i++, j++) sum += v[i] * v[j];
    return sum;
  }

  // top lists the tags that set a movie apart, strongest first.
  top(movie: number, n: number): { name: string; weight: number }[] {
    const row = this.#row.get(movie);
    if (row === undefined) return [];
    const T = this.tags.length;
    return this.tags.map((name, t) => ({ name, weight: this.#vectors[row * T + t] }))
      .sort((a, b) => b.weight - a.weight).slice(0, n);
  }

  // shared lists the tags that contribute most to two movies' likeness.
  shared(a: number, b: number, n: number): string[] {
    const ra = this.#row.get(a), rb = this.#row.get(b);
    if (ra === undefined || rb === undefined) return [];
    const T = this.tags.length, v = this.#vectors;
    return this.tags.map((name, t) => {
      const x = v[ra * T + t], y = v[rb * T + t];
      return { name, weight: x > 0 && y > 0 ? x * y : 0 };
    }).filter((s) => s.weight > 0).sort((x, y) => y.weight - x.weight).slice(0, n).map((s) => s.name);
  }
}

// userTagStrength turns "n people used this tag" into 0 to 1.
export const userTagStrength = (users: number) => 1 - Math.exp(-users / 1.5);

// genreOverlap is a weighted Jaccard index over genre confidences.
export function genreOverlap(a: Map<string, number>, b: Map<string, number>): number {
  let both = 0, either = 0;
  for (const g of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(g) ?? 0, y = b.get(g) ?? 0;
    both += Math.min(x, y);
    either += Math.max(x, y);
  }
  return either ? both / either : 0;
}

export interface Crew {
  director: Set<number>;
  writer: Set<number>;
  actor: Set<number>;
}

export function crewOverlap(a: Crew, b: Crew): number {
  const shared = (r: keyof Crew) => [...a[r]].filter((p) => b[r].has(p)).length;
  return Math.max(shared("director") ? 1 : 0, shared("writer") ? 0.6 : 0, Math.min(1, shared("actor") / 3) * 0.7);
}

export type Parts = Partial<Record<keyof typeof weights.similar, number>>;

// likeness merges the parts that could be compared.
export function likeness(parts: Parts): number {
  let sum = 0, of = 0;
  for (const [k, w] of Object.entries(weights.similar)) {
    const v = parts[k as keyof Parts];
    if (v === undefined) continue;
    sum += w * clamp(v);
    of += w;
  }
  return of ? sum / of : 0;
}
