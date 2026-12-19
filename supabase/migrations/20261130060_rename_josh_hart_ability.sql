-- Josh Hart's ability is now called "Think about Thinking" (it works the same; the engine and the
-- turn log read the name from the card). Finished rounds keep the name they were played with.
UPDATE tcg_cards SET ability_name = 'Think about Thinking' WHERE id = 'mttd26-m-josh-hart';
