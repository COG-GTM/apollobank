import { logTransferAudit, parseReasonCode } from "./auditLog";

describe("parseReasonCode", () => {
	it("returns null for missing or blank reason codes", () => {
		expect(parseReasonCode(undefined)).toBeNull();
		expect(parseReasonCode(null)).toBeNull();
		expect(parseReasonCode("   \n\t ")).toBeNull();
	});

	it.each(["RENT", "HOUSE_DEPOSIT", "A", "CODE_123", "A".repeat(32)])("accepts the approved code %p", (code) => {
		expect(parseReasonCode(code)).toBe(code);
	});

	it("trims surrounding whitespace from an approved code", () => {
		expect(parseReasonCode("  RENT ")).toBe("RENT");
	});

	it.each([
		"rent",
		"House deposit",
		"A".repeat(33),
		"JOHN SMITH",
		"jane@example.com",
		"RENT-2026",
		'RENT\n{"action":"FORGED"}',
		"RENT\u0000",
	])("rejects the non-approved code %p", (code) => {
		expect(parseReasonCode(code)).toBeUndefined();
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
