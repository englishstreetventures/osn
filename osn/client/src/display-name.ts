/**
 * The longest display name osn-api takes for a profile, in UTF-16 code units
 * (what an `<input>`'s `maxlength` and `String.length` count), counted before
 * osn-api trims the name. Profile create, the profile edit and sign-up all
 * refuse a longer one with `422`. `tests/profile-contract.test.ts` holds it to
 * the bound the routes declare.
 */
export const DISPLAY_NAME_MAX_LENGTH = 100;
