import { type Ref, ref, type ComputedRef, onUnmounted } from "vue";

export function useCopyFromTextbox(
	text: Ref<string> | ComputedRef<string>,
	textboxComponent: Ref<any>,
) {
	let copySuccessTimeoutId: ReturnType<typeof setTimeout> | null = null;
	let copyErrorTimeoutId: ReturnType<typeof setTimeout> | null = null;
	const copySuccess = ref(false);
	const copyError = ref(false);

	function clearTimers() {
		if (copySuccessTimeoutId) {
			clearTimeout(copySuccessTimeoutId);
			copySuccessTimeoutId = null;
		}
		if (copyErrorTimeoutId) {
			clearTimeout(copyErrorTimeoutId);
			copyErrorTimeoutId = null;
		}
	}

	onUnmounted(clearTimers);

	function selectField(): HTMLInputElement | HTMLTextAreaElement | null {
		const root = textboxComponent.value?.$el as HTMLElement | undefined;
		const textfield = root?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
			"input, textarea",
		);
		if (!textfield) {
			return null;
		}
		textfield.focus();
		textfield.select();
		return textfield;
	}

	function markError() {
		clearTimers();
		copySuccess.value = false;
		copyError.value = true;
		selectField();
		copyErrorTimeoutId = setTimeout(() => {
			copyError.value = false;
		}, 5000);
	}

	function markSuccess() {
		clearTimers();
		copyError.value = false;
		copySuccess.value = true;
		copySuccessTimeoutId = setTimeout(() => {
			copySuccess.value = false;
		}, 3000);
	}

	async function copy(): Promise<void> {
		let copied = false;
		if (navigator.clipboard?.writeText) {
			try {
				await navigator.clipboard.writeText(text.value);
				copied = true;
			} catch (err) {
				console.error("Failed to copy via Clipboard API, falling back to execCommand", err);
			}
		}
		if (!copied) {
			const textfield = selectField();
			if (!textfield) {
				console.error("failed to copy link: input not found");
				markError();
				return;
			}
			try {
				copied = typeof document.execCommand === "function" && document.execCommand("copy");
			} catch (err) {
				console.error("failed to copy link via execCommand", err);
				copied = false;
			}
			if (!copied) {
				console.error("failed to copy link: execCommand returned false");
				markError();
				return;
			}
			textfield.blur();
		}
		markSuccess();
	}

	return {
		copySuccess,
		copyError,
		copy,
	};
}
