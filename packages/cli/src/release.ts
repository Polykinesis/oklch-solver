/**
 * The date this CLI version was released, UTC.
 *
 * `node scripts/version.ts set` writes it with the version, and `check --tag` refuses a tag
 * while it is in the future or more than 14 days old. A key covers this CLI when the key's
 * `exp` is on or after this date (key.ts), so the CLI never reads the clock.
 *
 * Its own file, so a release changes this one line and nothing in the key code.
 */
export const RELEASED = '2026-11-29';
