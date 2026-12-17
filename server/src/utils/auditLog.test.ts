import { logTransferAudit } from "./auditLog";

describe("logTransferAudit", () => {
	it("writes one zero-PII JSON line with every Reg E field", () => {
		const spy = jest.spyOn(console, "log").mockImplementation(() => undefined);

		logTransferAudit({ userId: "7", accountId: 3, action: "TRANSFER_DEBIT", amount: 50, currency: "EUR", reasonCode: null });

		expect(spy).toHaveBeenCalledTimes(1);
		const record = JSON.parse(spy.mock.calls[0][0]);
		expect(Object.keys(record).sort()).toEqual(
			["accountId", "action", "amount", "currency", "event", "reasonCode", "timestamp", "userId"].sort()
		);
		expect(record).toMatchObject({ event: "REG_E_AUDIT", userId: "7", accountId: 3, action: "TRANSFER_DEBIT", amount: 50, currency: "EUR", reasonCode: null });
		expect(new Date(record.timestamp).toISOString()).toBe(record.timestamp);
		spy.mockRestore();
	});
});
