-- Homebrew character options join the library: races, subraces, classes, subclasses,
-- backgrounds and feats (src/lib/library.js LIBRARY_SECTIONS). SQLite can't change a
-- CHECK constraint in place, so the table is rebuilt with the wider list and its rows copied.

CREATE TABLE "library_section_new" (
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "section" text NOT NULL CHECK ("section" IN ('monsters', 'spells', 'items', 'races', 'subraces', 'classes', 'subclasses', 'backgrounds', 'feats')),
  "data" text NOT NULL, -- JSON array
  "version" integer NOT NULL,
  "updatedAt" integer NOT NULL,
  PRIMARY KEY ("userId", "section")
);

INSERT INTO "library_section_new" ("userId", "section", "data", "version", "updatedAt")
SELECT "userId", "section", "data", "version", "updatedAt" FROM "library_section";

DROP TABLE "library_section";

ALTER TABLE "library_section_new" RENAME TO "library_section";
