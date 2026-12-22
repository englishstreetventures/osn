/** The handle field's standing hint: the rule, and what typing does to what breaks it. */
export const HANDLE_HINT =
  "Up to 30 lowercase letters, numbers and underscores. Capitals become lowercase as you type, and anything else is left out.";

/**
 * The standing hint of every "Email or @handle" field. An account scheduled
 * for deletion has given up its handle, so only its address still finds it.
 */
export const IDENTIFIER_HINT = "Account scheduled for deletion? Sign in with its email address.";

/** The refusal for a handle past the limit. */
export const HANDLE_TOO_LONG = "Use 30 characters or fewer.";
