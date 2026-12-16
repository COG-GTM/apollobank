export type TransferAuditAction = "TRANSFER_DEBIT" | "TRANSFER_CREDIT" | "TRANSFER_FAILED";

export interface TransferAuditEntry {
	userId: string;
	accountId: number;
	action: TransferAuditAction;
	reasonCode: string | null;
	amount?: number;
	currency?: string;
}

const MAX_REASON_CODE_LENGTH = 64;

/**
 * Strips control and line-separator characters (log injection), collapses whitespace and caps the length.
 * Returns null when nothing meaningful is left.
 */
export const sanitizeReasonCode = (reasonCode: string | null | undefined): string | null => {
	if (typeof reasonCode !== "string") {
		return null;
	}

	const sanitized = reasonCode
		.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_REASON_CODE_LENGTH);

	return sanitized.length > 0 ? sanitized : null;
};

/**
 * Reg E audit trail: one structured JSON line per transfer state change. Never include PII or secrets.
 */
export const logTransferAudit = (entry: TransferAuditEntry): void => {
	console.log(
		JSON.stringify({
			event: "reg_e_audit",
			userId: entry.userId,
			accountId: entry.accountId,
			action: entry.action,
			timestamp: new Date().toISOString(),
			reasonCode: entry.reasonCode,
			amount: entry.amount,
			currency: entry.currency,
		})
	);
};
