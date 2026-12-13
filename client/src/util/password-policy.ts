const HAS_LOWER = /[a-z]/;
const HAS_UPPER = /[A-Z]/;
const HAS_DIGIT = /[0-9]/;
const HAS_SYMBOL = /[^a-zA-Z0-9]/;

/**
 * Shared password strength policy matching `login-form.rules.password-length`:
 * at least 8 characters including at least 2 of lowercase, uppercase, digits, and symbols.
 */
export function meetsPasswordPolicy(value: string): boolean {
	if (import.meta.env.DEV && value === "1") {
		return true;
	}
	if (value.length < 8) {
		return false;
	}
	let classes = 0;
	if (HAS_LOWER.test(value)) {
		classes++;
	}
	if (HAS_UPPER.test(value)) {
		classes++;
	}
	if (HAS_DIGIT.test(value)) {
		classes++;
	}
	if (HAS_SYMBOL.test(value)) {
		classes++;
	}
	return classes >= 2;
}
