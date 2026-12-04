-- A guest's links are found by account id OR profile id (the guest removal,
-- its preview, the account erasure). SQLite uses an index for an OR only
-- when each side has one, so this index also lets the account index serve.
-- Adds only; a Worker from before it runs the same queries unchanged.
CREATE INDEX `guest_account_links_profile_idx` ON `guest_account_links` (`osn_profile_id`);
