-- Raise API keys still on the old default (100 per 60 s) to the new default
-- of 1000. Keys with a custom limit or window are left alone. Databases that
-- ran it as 0068 run it once more after the 2026-12 renumbering; that only
-- touches keys created with API_KEY_RATE_LIMIT_MAX=100.
UPDATE "apikey" SET "rate_limit_max" = 1000 WHERE "rate_limit_max" = 100 AND "rate_limit_time_window" = 60000;
