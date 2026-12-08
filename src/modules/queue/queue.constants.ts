export const MAX_RETRIES = 3;
/** A job locked for longer than this was orphaned by a restart. */
export const STALE_LOCK_MS = 10 * 60 * 1000;
/** How long after the set time to wait before asking a platform whether its own scheduler published the post. */
export const CONFIRM_AFTER_MS = 10 * 60 * 1000;
