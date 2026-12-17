import { GraphQLError } from "graphql";
import { formatError } from "./formatError";

const make = (message: string, code: string, path?: string[]) =>
	new GraphQLError(message, undefined, undefined, undefined, path, undefined, { code });

describe("formatError", () => {
	it("recodes variable coercion errors as BAD_USER_INPUT", () => {
		const formatted = formatError(make('Variable "$amount" got invalid value "abc"; Float cannot represent non numeric value: "abc"', "INTERNAL_SERVER_ERROR"));
		expect(formatted.extensions!.code).toBe("BAD_USER_INPUT");
		expect(formatted.message).toContain("$amount");
	});

	it("leaves resolver errors untouched", () => {
		const error = make('Variable "$x" looks like a variable error but has a path', "INTERNAL_SERVER_ERROR", ["transferBetweenAccounts"]);
		expect(formatError(error)).toBe(error);
	});

	it("leaves other codes and messages untouched", () => {
		const notFound = make("Account not found.", "NOT_FOUND");
		const internal = make("Something else", "INTERNAL_SERVER_ERROR");
		const noExtensions = new GraphQLError('Variable "$x" got invalid value');
		expect(formatError(notFound)).toBe(notFound);
		expect(formatError(internal)).toBe(internal);
		expect(formatError(noExtensions)).toBe(noExtensions);
	});
});
