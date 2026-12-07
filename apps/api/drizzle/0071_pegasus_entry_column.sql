-- Fork migration (PEGA-172): the Hub sends per member the slug of the first
-- column they see (Board-Einstieg); columns before it and their cards are
-- hidden from them. Existing scopes keep no limit until the next snapshot.
-- IF NOT EXISTS keeps it safe if upstream renumbering reruns it.
ALTER TABLE "pegasus_user_scope" ADD COLUMN IF NOT EXISTS "entry_column" text;
