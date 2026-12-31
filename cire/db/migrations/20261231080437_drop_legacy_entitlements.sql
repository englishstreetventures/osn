-- The rows of the per-module packs that came before the plan tiers.
-- `weddings.tier` answers for the first four keys, `ai` never opened anything,
-- and no serving Worker reads any of the five. No tier is raised from a row: a
-- lowered wedding keeps its old rows. Payments stay on record in
-- `wedding_upgrade_purchases` and `platform_sales`.
DELETE FROM `wedding_entitlements` WHERE `entitlement` IN ('vendors', 'registry', 'capacity_500', 'capacity_1000', 'ai');
