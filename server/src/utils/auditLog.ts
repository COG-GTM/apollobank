export type TransferAuditAction = "TRANSFER_DEBIT" | "TRANSFER_CREDIT" | "TRANSFER_FAILED";

export interface TransferAuditEntry {
	userId: string;
	accountId: number;
	action: TransferAuditAction;
	reasonCode: string | null;
	amount?: number;
	currency?: string;
}

export const REASON_CODE_PATTERN = /^[A-Z0-9_]{1,32}$/;

/**
 * Returns the trimmed reason code, null when it is missing or blank, or undefined when it is not an approved
 * code format (so free text, PII or log-injection payloads never reach the audit log).
 */
export const parseReasonCode = (reasonCode: string | null | undefined): string | null | undefined => {
	const trimmed = typeof reasonCode === "string" ? reasonCode.trim() : "";
	if (!trimmed) {
		return null;
	}
	return REASON_CODE_PATTERN.test(trimmed) ? trimmed : undefined;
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
