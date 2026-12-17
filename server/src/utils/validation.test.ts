import { NICKNAME_MAX_LENGTH, normalizeNickname, parseAccountId } from "./validation";

describe("parseAccountId", () => {
	it.each([
		["1", 1],
		["42", 42],
		["2147483647", 2147483647],
	])("parses %s into %d", (input, expected) => {
		expect(parseAccountId(input)).toBe(expected);
	});

	it.each(["", "0", "-5", "abc", "1e3", "0x10", "2147483648"])(
		"rejects %p with BAD_USER_INPUT naming accountId",
		(input) => {
			expect(() => parseAccountId(input)).toThrow(
				expect.objectContaining({
					message: "Account ID must be a positive integer.",
					extensions: expect.objectContaining({ code: "BAD_USER_INPUT" }),
					invalidArgs: ["accountId"],
				})
			);
		}
	);
});

describe("normalizeNickname", () => {
	it.each([
		[null, null],
		[undefined, null],
		["", null],
		["   ", null],
		["  Rainy day  ", "Rainy day"],
	])("normalizes %p to %p", (input, expected) => {
		expect(normalizeNickname(input)).toBe(expected);
	});

	it("allows the max length and rejects one more character", () => {
		expect(normalizeNickname("x".repeat(NICKNAME_MAX_LENGTH))).toBe("x".repeat(40));
		expect(() => normalizeNickname("x".repeat(NICKNAME_MAX_LENGTH + 1))).toThrow(
			"Nickname must be 40 characters or fewer."
		);
	});

	it("counts characters rather than UTF-16 code units", () => {
		const emoji = "\u{1F4B0}";

		expect(normalizeNickname(emoji.repeat(40))).toBe(emoji.repeat(40));
		expect(() => normalizeNickname(emoji.repeat(41))).toThrow(
			"Nickname must be 40 characters or fewer."
		);
	});

	it.each(["a\uD800b", "\uDC00", "ab\uD83D"])(
		"rejects unpaired surrogate in %p with BAD_USER_INPUT naming nickname",
		(input) => {
			expect(() => normalizeNickname(input)).toThrow(
				expect.objectContaining({
					message: "Nickname must not contain invalid Unicode characters.",
					extensions: expect.objectContaining({ code: "BAD_USER_INPUT" }),
					invalidArgs: ["nickname"],
				})
			);
		}
	);

	it.each(["a\u0000b", "a\rb", "a\u2028b", "\u0007bell"])(
		"rejects control character in %p with BAD_USER_INPUT naming nickname",
		(input) => {
			expect(() => normalizeNickname(input)).toThrow(
				expect.objectContaining({
					message: "Nickname must not contain control characters.",
					extensions: expect.objectContaining({ code: "BAD_USER_INPUT" }),
					invalidArgs: ["nickname"],
				})
			);
		}
	);
});
