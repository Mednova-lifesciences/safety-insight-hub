export const MIN_PASSWORD_LENGTH = 8;

/** Passwords long enough to pass but tried first by anyone guessing. */
const COMMON = [
  "password",
  "passw0rd",
  "password1",
  "password12",
  "password123",
  "qwertyui",
  "qwertyuiop",
  "qwerty123",
  "abcd1234",
  "abc12345",
  "admin123",
  "welcome1",
  "welcome123",
  "letmein1",
  "iloveyou",
  "changeme",
];

/** Why a new password is not acceptable, or null. The sign-up endpoint applies
 *  the same rule (_password_problem in server/routes/auth.py). */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (/^\d+$/.test(password)) return "Use letters as well as numbers.";
  if (/^(.)\1+$/.test(password) || COMMON.includes(password.toLowerCase()))
    return "That password is too easy to guess. Choose another.";
  return null;
}
