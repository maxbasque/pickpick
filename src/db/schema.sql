-- The catalogue. Built whole by the ingest and then only read. Movies and
-- people are keyed by the number in their IMDb id: tt0113277 is 113277.

CREATE TABLE movie (
  id             INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  original_title TEXT NOT NULL,
  year           INTEGER,
  runtime        INTEGER,             -- minutes
  rating         REAL NOT NULL,       -- IMDb average
  votes          INTEGER NOT NULL,
  ml_id          INTEGER,
  poster         TEXT,                -- path on TMDB's image server
  overview       TEXT,
  language       TEXT                 -- ISO 639-1 of the original, from TMDB
) STRICT;
CREATE INDEX movie_language ON movie (language);

-- where a movie is from, ISO 3166-1, from TMDB
CREATE TABLE movie_country (
  movie_id INTEGER NOT NULL REFERENCES movie (id),
  country  TEXT NOT NULL,
  PRIMARY KEY (movie_id, country)
) STRICT, WITHOUT ROWID;
CREATE INDEX movie_country_country ON movie_country (country, movie_id);

CREATE TABLE person (
  id     INTEGER PRIMARY KEY,
  name   TEXT NOT NULL,
  weight INTEGER NOT NULL             -- total votes of their movies, for ranking
) STRICT;

CREATE TABLE credit (
  movie_id  INTEGER NOT NULL REFERENCES movie (id),
  person_id INTEGER NOT NULL REFERENCES person (id),
  role      TEXT NOT NULL CHECK (role IN ('actor', 'self', 'director', 'writer')),
  ord       INTEGER NOT NULL,         -- billing order within the role
  PRIMARY KEY (movie_id, role, person_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX credit_person ON credit (person_id, movie_id);

-- what each source says, in shared names
CREATE TABLE genre_source (
  movie_id INTEGER NOT NULL REFERENCES movie (id),
  source   TEXT NOT NULL,
  genre    TEXT NOT NULL,
  PRIMARY KEY (movie_id, source, genre)
) STRICT, WITHOUT ROWID;

-- the merged view of genre_source
CREATE TABLE movie_genre (
  movie_id   INTEGER NOT NULL REFERENCES movie (id),
  genre      TEXT NOT NULL,
  confidence REAL NOT NULL,
  PRIMARY KEY (movie_id, genre)
) STRICT, WITHOUT ROWID;

-- genome_col is the tag's position in genome.scores, NULL for tags only users
-- or TMDB use
CREATE TABLE tag (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  genome_col INTEGER UNIQUE,
  movies     INTEGER NOT NULL DEFAULT 0   -- how many movies users or TMDB gave it to
) STRICT;

-- tags people put on movies, with how many of them did
CREATE TABLE user_tag (
  movie_id INTEGER NOT NULL REFERENCES movie (id),
  tag_id   INTEGER NOT NULL REFERENCES tag (id),
  users    INTEGER NOT NULL,
  PRIMARY KEY (movie_id, tag_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX user_tag_tag ON user_tag (tag_id, movie_id);

-- TMDB's keywords, as tags
CREATE TABLE keyword (
  movie_id INTEGER NOT NULL REFERENCES movie (id),
  tag_id   INTEGER NOT NULL REFERENCES tag (id),
  PRIMARY KEY (movie_id, tag_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX keyword_tag ON keyword (tag_id, movie_id);

-- Tag Genome relevance, one byte (0-255) per tag in genome_col order
CREATE TABLE genome (
  movie_id INTEGER PRIMARY KEY REFERENCES movie (id),
  scores   BLOB NOT NULL
) STRICT;

CREATE TABLE source_date (source TEXT PRIMARY KEY, fetched_at TEXT NOT NULL) STRICT;

-- Trigrams match anywhere inside a word, so "godf" finds The Godfather.
CREATE VIRTUAL TABLE movie_fts USING fts5(
  title, original_title, content = 'movie', content_rowid = 'id', tokenize = 'trigram remove_diacritics 1'
);
CREATE VIRTUAL TABLE person_fts USING fts5(
  name, content = 'person', content_rowid = 'id', tokenize = 'trigram remove_diacritics 1'
);
