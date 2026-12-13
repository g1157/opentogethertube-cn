const PASSWORD_LOWER_RE = /[a-z]/;
const PASSWORD_UPPER_RE = /[A-Z]/;
const PASSWORD_DIGIT_RE = /\d/;
const PASSWORD_SYMBOL_RE = /[^a-zA-Z0-9]/;

/**
 * Shared client-side password strength check matching the server registration/password rules:
 * at least 8 characters and at least 2 distinct character classes.
 */
export function meetsPasswordPolicy(password: string | null | undefined): boolean {
	if (!password || password.length < 8) {
		return false;
	}
	const classes =
		Number(PASSWORD_LOWER_RE.test(password)) +
		Number(PASSWORD_UPPER_RE.test(password)) +
		Number(PASSWORD_DIGIT_RE.test(password)) +
		Number(PASSWORD_SYMBOL_RE.test(password));
	return classes >= 2;
}
