-- Invites sent to a player's email address. There's no email sending yet: the invite shows in
-- the top bar of whoever signs in with that address (now or after they make an account), and
-- they join with it like an invite code. token is what the join page takes (12 characters, so
-- it never looks like a campaign's 8-character code). Joining or declining removes the row.
CREATE TABLE "campaign_email_invite" (
  "token" text NOT NULL PRIMARY KEY,
  "campaignId" text NOT NULL REFERENCES "campaign" ("id") ON DELETE CASCADE,
  "email" text NOT NULL, -- lower case
  "invitedBy" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "createdAt" integer NOT NULL,
  UNIQUE ("campaignId", "email")
);

CREATE INDEX "campaign_email_invite_email_idx" ON "campaign_email_invite" ("email");
