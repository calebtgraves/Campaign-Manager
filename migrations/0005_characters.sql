-- Player characters: each belongs to the player who made it (not to a campaign), so a
-- player keeps a roster of as many as they like. One versioned JSON row per character,
-- like world and campaign_section. campaignId is the one campaign it's playing in, if any.

CREATE TABLE "character" (
  "id" text NOT NULL PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "data" text NOT NULL, -- JSON: src/lib/character.js
  "version" integer NOT NULL,
  "campaignId" text REFERENCES "campaign" ("id") ON DELETE SET NULL,
  "createdAt" integer NOT NULL,
  "updatedAt" integer NOT NULL
);
CREATE INDEX "character_ownerId_idx" ON "character" ("ownerId");
CREATE INDEX "character_campaignId_idx" ON "character" ("campaignId");
