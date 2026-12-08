-- Fork migration (PEGA-61): the Hub sends per card the slug of the first
-- column in which it is shown to users who follow the card (Paketweg), and
-- per user whether they follow it. Existing cards and users keep no limit
-- until the next push. IF NOT EXISTS keeps it safe if upstream renumbering
-- reruns it.
ALTER TABLE "pegasus_task_unit" ADD COLUMN IF NOT EXISTS "entry_column" text;--> statement-breakpoint
ALTER TABLE "pegasus_user_scope" ADD COLUMN IF NOT EXISTS "entry_from_card" boolean DEFAULT false NOT NULL;
