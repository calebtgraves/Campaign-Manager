-- Players join campaigns. A player is a campaign_member with the new 'player' role: they
-- never load the campaign itself, only the player view (worker/domain/players.js). Their
-- character's campaignId (migrations/0005) says which character plays in it.
-- SQLite can't change a CHECK constraint in place, so campaign_member is rebuilt.

CREATE TABLE "campaign_member_new" (
  "campaignId" text NOT NULL REFERENCES "campaign" ("id") ON DELETE CASCADE,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "role" text NOT NULL CHECK ("role" IN ('owner', 'editor', 'viewer', 'player')),
  "createdAt" integer NOT NULL,
  PRIMARY KEY ("campaignId", "userId")
);

INSERT INTO "campaign_member_new" ("campaignId", "userId", "role", "createdAt")
SELECT "campaignId", "userId", "role", "createdAt" FROM "campaign_member";

DROP TABLE "campaign_member";

ALTER TABLE "campaign_member_new" RENAME TO "campaign_member";

CREATE INDEX "campaign_member_userId_idx" ON "campaign_member" ("userId");

-- A campaign's invite: one code at a time, used both in the invite link and typed in.
-- Making a new code replaces the old one; deleting the row turns invites off.
CREATE TABLE "campaign_invite" (
  "campaignId" text NOT NULL PRIMARY KEY REFERENCES "campaign" ("id") ON DELETE CASCADE,
  "code" text NOT NULL UNIQUE,
  "createdAt" integer NOT NULL
);
