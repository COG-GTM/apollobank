import { logTransferAudit, sanitizeReasonCode } from "./auditLog";

describe("sanitizeReasonCode", () => {
	it("returns null for missing or blank reason codes", () => {
		expect(sanitizeReasonCode(undefined)).toBeNull();
		expect(sanitizeReasonCode(null)).toBeNull();
		expect(sanitizeReasonCode("   \n\t ")).toBeNull();
	});

	it("strips control and line-separator characters to prevent log injection", () => {
		const sanitized = sanitizeReasonCode('SAVINGS\n{"action":"FORGED"}\r\u2028\u0000');

		expect(sanitized).toBe('SAVINGS {"action":"FORGED"}');
		expect(sanitized).not.toMatch(/[\r\n\u2028\u0000]/);
	});

	it("caps the reason code length at 64 characters", () => {
		expect(sanitizeReasonCode("A".repeat(100))).toHaveLength(64);
	});
});

describe("logTransferAudit", () => {
	it("writes one structured JSON line with the Reg E fields", () => {
		const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

		logTransferAudit({ userId: "7", accountId: 3, action: "TRANSFER_DEBIT", reasonCode: "RENT", amount: 5, currency: "EUR" });

		expect(logSpy).toHaveBeenCalledTimes(1);
		const line = logSpy.mock.calls[0][0] as string;
		expect(line).not.toContain("\n");
		const entry = JSON.parse(line);
		expect(entry).toEqual({
			event: "reg_e_audit",
			userId: "7",
			accountId: 3,
			action: "TRANSFER_DEBIT",
			timestamp: expect.any(String),
			reasonCode: "RENT",
			amount: 5,
			currency: "EUR",
		});
		expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
		logSpy.mockRestore();
	});
});
