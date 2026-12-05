-- Campaigns. Each campaign's data is split into sections (src/lib/campaign.js SECTIONS),
-- one row each, so the app and the MCP server can change different sections at the
-- same time. `version` goes up by one on every write and guards against lost updates.

CREATE TABLE "campaign" (
  "id" text NOT NULL PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "createdAt" integer NOT NULL, -- ms since epoch, as in the app
  "updatedAt" integer NOT NULL
);
CREATE INDEX "campaign_ownerId_idx" ON "campaign" ("ownerId");

-- Who can open a campaign. The owner has a row too. Roles: owner, editor, viewer.
CREATE TABLE "campaign_member" (
  "campaignId" text NOT NULL REFERENCES "campaign" ("id") ON DELETE CASCADE,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "role" text NOT NULL CHECK ("role" IN ('owner', 'editor', 'viewer')),
  "createdAt" integer NOT NULL,
  PRIMARY KEY ("campaignId", "userId")
);
CREATE INDEX "campaign_member_userId_idx" ON "campaign_member" ("userId");

CREATE TABLE "campaign_section" (
  "campaignId" text NOT NULL REFERENCES "campaign" ("id") ON DELETE CASCADE,
  "section" text NOT NULL,
  "data" text NOT NULL, -- JSON
  "version" integer NOT NULL,
  "updatedAt" integer NOT NULL,
  PRIMARY KEY ("campaignId", "section")
);
