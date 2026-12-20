import type { Movie } from "../db/catalogue.ts";
import { html, type Safe, url } from "./html.ts";

export function page(title: string, body: Safe): string {
  return html`
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${title}</title>
        <link rel="icon" href="/static/icon.svg" type="image/svg+xml">
        <link rel="stylesheet" href="/static/style.css">
        <script src="/static/app.js" defer></script>
      </head>
      <body>
    ${body}
      </body>
    </html>
  `.value;
}

export function home(q: string, movies: Movie[], total: number): string {
  return page(
    "PickPick",
    html`
      <header>
        <h1>PickPick</h1>
      </header>
      <main>
        <form id="search" action="/" role="search">
          <input name="q" type="search" value="${q}" placeholder="Search a title" aria-label="Search a title"
            autocomplete="off" autofocus>
        </form>
        <p class="note">Demo catalogue: ${total} movies. The real one comes with the ingest.</p>
        <section id="results" aria-live="polite">${results(q, movies)}</section>
      </main>
    `,
  );
}

// results is the fragment app.js swaps in as you type.
export function results(q: string, movies: Movie[]): Safe {
  if (q === "") return html``;
  if (movies.length === 0) return html`<p class="empty">No title matches “${q}”.</p>`;
  return html`<ul class="movies">${
    movies.map((m) =>
      html`<li><a href="${
        url(`https://www.imdb.com/title/${m.tconst}/`)
      }" target="_blank" rel="noreferrer">${m.title}</a>
<span class="year">${m.year}</span>${
        m.originalTitle !== m.title && html`<span class="original">${m.originalTitle}</span>`
      }</li>`
    )
  }</ul>`;
}
