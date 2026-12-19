-- Scoring power is no longer a stat on robot (team) cards: cleared from every card, and no longer
-- shown. (The Madtown Throwdown values were set in 20261128030 / 20261128040 if it ever comes back;
-- the old match functions read a missing one as 0.)
UPDATE tcg_cards SET scoring_power = NULL WHERE scoring_power IS NOT NULL;
