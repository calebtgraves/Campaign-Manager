-- Each DM's homebrew library: stat blocks, spells and items they can use in any of
-- their campaigns. One JSON row per kind (src/lib/library.js LIBRARY_SECTIONS), with a
-- version that guards against lost updates, exactly like campaign_section.

CREATE TABLE "library_section" (
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "section" text NOT NULL CHECK ("section" IN ('monsters', 'spells', 'items')),
  "data" text NOT NULL, -- JSON array
  "version" integer NOT NULL,
  "updatedAt" integer NOT NULL,
  PRIMARY KEY ("userId", "section")
);
