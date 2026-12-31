-- One-off capabilities the plan tiers replaced: `weddings.tier` answers for
-- each of these keys, and no serving Worker reads them. No tier is raised from
-- a row: a lowered wedding keeps its old rows. Payments stay on record in
-- `wedding_upgrade_purchases` and `platform_sales`.
DELETE FROM `wedding_entitlements` WHERE `entitlement` IN ('vendors', 'registry', 'capacity_500', 'capacity_1000', 'ai');
