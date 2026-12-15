-- Cards a player no longer has (exchanged, or the card itself deleted) come straight out of
-- their decks, rather than leaving the deck with problems: each deck keeps, in order, only as many
-- copies of a card as the player still owns.

CREATE OR REPLACE FUNCTION public.tcg_trim_decks(p_user uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH trimmed AS (
    SELECT d.id,
      COALESCE((
        SELECT array_agg(x.card_id ORDER BY x.ord)
        FROM (
          SELECT u.card_id, u.ord, ROW_NUMBER() OVER (PARTITION BY u.card_id ORDER BY u.ord) AS copy
          FROM unnest(d.card_ids) WITH ORDINALITY AS u(card_id, ord)
        ) x
        JOIN user_tcg_cards o ON o.user_id = d.user_id AND o.card_id = x.card_id
        WHERE x.copy <= o.count
      ), '{}') AS card_ids
    FROM tcg_decks d
    WHERE d.user_id = p_user
  )
  UPDATE tcg_decks d SET card_ids = t.card_ids
  FROM trimmed t
  WHERE d.id = t.id AND d.card_ids IS DISTINCT FROM t.card_ids;
$function$;

REVOKE ALL ON FUNCTION public.tcg_trim_decks(uuid) FROM PUBLIC, anon, authenticated;

-- Whenever a player loses copies of a card (fewer left, or none)
CREATE OR REPLACE FUNCTION public.tcg_trim_decks_on_lost_cards()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM tcg_trim_decks(OLD.user_id);
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS user_tcg_cards_trim_decks_update ON user_tcg_cards;
CREATE TRIGGER user_tcg_cards_trim_decks_update AFTER UPDATE OF count ON user_tcg_cards
  FOR EACH ROW WHEN (NEW.count < OLD.count) EXECUTE FUNCTION tcg_trim_decks_on_lost_cards();

DROP TRIGGER IF EXISTS user_tcg_cards_trim_decks_delete ON user_tcg_cards;
CREATE TRIGGER user_tcg_cards_trim_decks_delete AFTER DELETE ON user_tcg_cards
  FOR EACH ROW EXECUTE FUNCTION tcg_trim_decks_on_lost_cards();

-- Decks that already hold cards their player has lost
SELECT tcg_trim_decks(user_id) FROM (SELECT DISTINCT user_id FROM tcg_decks) u;
