-- Exchanging cards paid more than packs cost (about 200 points back per 100-point pack), so every
-- rarity's value is cut to 40%: a whole pack exchanged now averages about 82 points (ip26) / 72 (mttd26).
CREATE OR REPLACE FUNCTION public.tcg_exchange_value(p_rarity text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_rarity
    WHEN 'common' THEN 4
    WHEN 'uncommon' THEN 12
    WHEN 'rare' THEN 40
    WHEN 'double_rare' THEN 120
    WHEN 'ultra_rare' THEN 400
    WHEN 'secret_rare' THEN 4000
    ELSE 0
  END;
$function$;
