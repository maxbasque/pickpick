-- The catalogue, keyed by IMDb tconst. Milestone 1 has movies and their title
-- index; credits, genres and tags arrive with the ingest.
CREATE TABLE movie (
  id             INTEGER PRIMARY KEY,
  tconst         TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  original_title TEXT NOT NULL,
  year           INTEGER
) STRICT;

-- Trigrams match anywhere inside a word, so "godf" finds The Godfather.
CREATE VIRTUAL TABLE movie_fts USING fts5(
  title, original_title,
  content = 'movie', content_rowid = 'id',
  tokenize = 'trigram remove_diacritics 1'
);
