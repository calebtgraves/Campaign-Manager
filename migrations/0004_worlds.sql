-- Worlds: a step up from campaigns, so several campaigns can be set in one world.
-- A world holds what its campaigns share (for now the calendar layout and seasons),
-- as one versioned JSON row, like campaign_section. Each campaign keeps its own date.
-- Campaigns made before worlds have no worldId; worker/domain/worlds.js puts them in
-- worlds (one per distinct calendar) the first time their owner loads them.

CREATE TABLE "world" (
  "id" text NOT NULL PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "data" text NOT NULL, -- JSON: { calendar }
  "version" integer NOT NULL,
  "createdAt" integer NOT NULL,
  "updatedAt" integer NOT NULL
);
CREATE INDEX "world_ownerId_idx" ON "world" ("ownerId");

ALTER TABLE "campaign" ADD COLUMN "worldId" text REFERENCES "world" ("id") ON DELETE SET NULL;
CREATE INDEX "campaign_worldId_idx" ON "campaign" ("worldId");
