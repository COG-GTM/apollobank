import { log, maskAccountNumber } from "./logger";

describe("log", () => {
	let writeSpy: jest.SpyInstance;

	beforeEach(() => {
		writeSpy = jest.spyOn(process.stdout, "write").mockImplementation(() => true);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("writes one JSON line with level, event, timestamp and fields", () => {
		log("INFO", "transfer_attempt", { amount: 50, recipient: "GB12 AP0L" });

		expect(writeSpy).toHaveBeenCalledTimes(1);
		const line: string = writeSpy.mock.calls[0][0];
		expect(line.endsWith("\n")).toBe(true);
		expect(line.slice(0, -1)).not.toContain("\n");
		const entry = JSON.parse(line);
		expect(entry).toMatchObject({
			level: "INFO",
			event: "transfer_attempt",
			amount: 50,
			recipient: "GB12 AP0L",
		});
		expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
	});

	it("strips newlines and control characters from string fields but keeps the entered text", () => {
		log("INFO", "transfer_attempt", {
			recipient: 'GB12\r\n{"level":"INFO","outcome":"SUCCESS"}\u0000\u001b[31m\u2028end',
		});

		const line: string = writeSpy.mock.calls[0][0];
		expect(line.split("\n")).toHaveLength(2);
		expect(JSON.parse(line).recipient).toBe('GB12{"level":"INFO","outcome":"SUCCESS"}[31mend');
	});

	it("does not let fields override level, event or timestamp", () => {
		log("AUDIT", "transfer_state_change", { level: "INFO", event: "forged", timestamp: "x" });

		const entry = JSON.parse(writeSpy.mock.calls[0][0]);
		expect(entry.level).toBe("AUDIT");
		expect(entry.event).toBe("transfer_state_change");
		expect(entry.timestamp).not.toBe("x");
	});

	it("caps very long strings", () => {
		log("INFO", "transfer_attempt", { recipient: "A".repeat(1000) });

		expect(JSON.parse(writeSpy.mock.calls[0][0]).recipient).toHaveLength(256);
	});

	it("keeps numbers and nulls as they are", () => {
		log("ERROR", "transfer_error", { accountId: null, amount: 0 });

		expect(JSON.parse(writeSpy.mock.calls[0][0])).toMatchObject({ accountId: null, amount: 0 });
	});

	it("reports a failed write on stderr instead of throwing", () => {
		writeSpy.mockImplementation(() => {
			throw new Error("stdout closed");
		});
		const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);

		expect(() => log("INFO", "transfer_attempt", {})).not.toThrow();
		expect(errorSpy).toHaveBeenCalledWith(
			"Failed to write INFO log for transfer_attempt:",
			expect.any(Error)
		);
	});
});

describe("maskAccountNumber", () => {
	it("keeps only the last 4 characters of an IBAN, ignoring spaces", () => {
		expect(maskAccountNumber("GB22 AP0L 2222 2222 2222 5654")).toBe("****5654");
	});

	it("strips newlines and control characters before masking", () => {
		expect(maskAccountNumber("GB22 AP0L 1234\n\r\u0000\u001b\u2028")).toBe("****1234");
	});

	it("fully masks values of 4 characters or fewer", () => {
		expect(maskAccountNumber("abcd")).toBe("****");
		expect(maskAccountNumber("")).toBe("****");
	});
});
