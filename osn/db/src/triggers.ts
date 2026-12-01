/**
 * The triggers on the OSN identity database, as the migrations create them.
 *
 * Drizzle cannot declare a trigger, so this list copies them for every
 * database built from the schema rather than from the migrations: each test
 * database (`./testing`) and the local file `db:push` builds
 * (`./push-triggers`). `tests/ddl-lockstep.test.ts` holds this list to the
 * migration chain. It compares SQL without case, so the exact text of each
 * trigger is held by the Miniflare D1 test that runs its migration itself:
 * `osn/api/tests/d1/organisation-member-role.test.ts`,
 * `osn/api/tests/d1/account-email-lower-case.test.ts`,
 * `osn/api/tests/d1/deletion-job-delete-everything.test.ts`,
 * `osn/api/tests/d1/sessions-restriction-known.test.ts` and
 * `osn/api/tests/d1/deletion-job-replay-hold.test.ts`.
 *
 * Each trigger is created only if absent, so every statement runs again
 * safely. Kept out of `./schema` so the Worker, which imports `./schema` and
 * `./service`, does not bundle it.
 */
export const TRIGGERS: readonly string[] = Object.freeze([
  // An organisation member's role is 'admin' or 'member'.
  `CREATE TRIGGER IF NOT EXISTS \`organisation_members_role_known\` BEFORE INSERT ON \`organisation_members\`
WHEN NEW.\`role\` NOT IN ('admin', 'member')
BEGIN
	SELECT RAISE(ABORT, 'organisation member role is not admin or member');
END;`,
  `CREATE TRIGGER IF NOT EXISTS \`organisation_members_role_known_update\` BEFORE UPDATE OF \`role\` ON \`organisation_members\`
WHEN NEW.\`role\` NOT IN ('admin', 'member')
BEGIN
	SELECT RAISE(ABORT, 'organisation member role is not admin or member');
END;`,
  // An account's email holds no capital letter A to Z.
  `CREATE TRIGGER IF NOT EXISTS \`accounts_email_lower_case\` BEFORE INSERT ON \`accounts\`
WHEN NEW.\`email\` <> lower(NEW.\`email\`)
BEGIN
	SELECT RAISE(ABORT, 'account email is not lower case');
END;`,
  `CREATE TRIGGER IF NOT EXISTS \`accounts_email_lower_case_update\` BEFORE UPDATE OF \`email\` ON \`accounts\`
WHEN NEW.\`email\` <> lower(NEW.\`email\`)
BEGIN
	SELECT RAISE(ABORT, 'account email is not lower case');
END;`,
  // A deletion job that deletes everything holds no stored answers.
  `CREATE TRIGGER IF NOT EXISTS \`deletion_jobs_delete_everything_no_choices\` BEFORE INSERT ON \`deletion_jobs\`
WHEN NEW.\`delete_everything\` = 1 AND NEW.\`choices\` IS NOT NULL
BEGIN
	SELECT RAISE(ABORT, 'a deletion job that deletes everything holds no choices');
END;`,
  `CREATE TRIGGER IF NOT EXISTS \`deletion_jobs_delete_everything_no_choices_update\` BEFORE UPDATE OF \`delete_everything\`, \`choices\` ON \`deletion_jobs\`
WHEN NEW.\`delete_everything\` = 1 AND NEW.\`choices\` IS NOT NULL
BEGIN
	SELECT RAISE(ABORT, 'a deletion job that deletes everything holds no choices');
END;`,
  // A session's restriction record is a known one, and only beside a deadline.
  `CREATE TRIGGER IF NOT EXISTS \`sessions_restriction_known\` BEFORE INSERT ON \`sessions\`
WHEN NEW.\`restricted_amr\` IS NOT NULL
  AND (NEW.\`restricted_until\` IS NULL OR NEW.\`restricted_amr\` NOT IN ('webauthn', 'otp', 'totp', 'signup'))
BEGIN
	SELECT RAISE(ABORT, 'session restriction record is not known or has no deadline');
END;`,
  `CREATE TRIGGER IF NOT EXISTS \`sessions_restriction_known_update\` BEFORE UPDATE OF \`restricted_until\`, \`restricted_amr\` ON \`sessions\`
WHEN NEW.\`restricted_amr\` IS NOT NULL
  AND (NEW.\`restricted_until\` IS NULL OR NEW.\`restricted_amr\` NOT IN ('webauthn', 'otp', 'totp', 'signup'))
BEGIN
	SELECT RAISE(ABORT, 'session restriction record is not known or has no deadline');
END;`,
  // A held deletion job has a 32-hex hold key, its restore point, and no purge begun.
  `CREATE TRIGGER IF NOT EXISTS \`deletion_jobs_replay_hold_shape\` BEFORE INSERT ON \`deletion_jobs\`
WHEN NEW.\`replay_hold\` IS NOT NULL AND (length(NEW.\`replay_hold\`) <> 32 OR NEW.\`replay_hold\` GLOB '*[^0-9a-f]*' OR NEW.\`replay_since\` IS NULL OR NEW.\`purge_started_at\` IS NOT NULL)
BEGIN
	SELECT RAISE(ABORT, 'a held deletion job needs a 32-hex hold key, its restore point, and no purge begun');
END;`,
  `CREATE TRIGGER IF NOT EXISTS \`deletion_jobs_replay_hold_shape_update\` BEFORE UPDATE OF \`replay_hold\`, \`replay_since\`, \`purge_started_at\` ON \`deletion_jobs\`
WHEN NEW.\`replay_hold\` IS NOT NULL AND (length(NEW.\`replay_hold\`) <> 32 OR NEW.\`replay_hold\` GLOB '*[^0-9a-f]*' OR NEW.\`replay_since\` IS NULL OR NEW.\`purge_started_at\` IS NOT NULL)
BEGIN
	SELECT RAISE(ABORT, 'a held deletion job needs a 32-hex hold key, its restore point, and no purge begun');
END;`,
]);
