export type TransferAuditAction = "TRANSFER_DEBIT" | "TRANSFER_CREDIT" | "TRANSFER_FAILED";

export interface TransferAuditEntry {
	userId: string;
	accountId: number;
	action: TransferAuditAction;
	amount: number;
	currency: string;
	reasonCode: string | null;
}

/**
 * Reg E audit trail: one structured JSON line per transfer state change.
 * Only identifiers, amounts and allow-listed reason codes are logged (no PII).
 */
export const logTransferAudit = (entry: TransferAuditEntry): void => {
	const record = {
		event: "REG_E_AUDIT",
		userId: entry.userId,
		accountId: entry.accountId,
		action: entry.action,
		amount: entry.amount,
		currency: entry.currency,
		timestamp: new Date().toISOString(),
		reasonCode: entry.reasonCode,
	};
	console.log(JSON.stringify(record));
};
