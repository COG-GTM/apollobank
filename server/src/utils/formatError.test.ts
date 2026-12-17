import { GraphQLError } from "graphql";
import { formatError } from "./formatError";

describe("formatError", () => {
	it("recodes variable coercion errors as BAD_USER_INPUT", () => {
		const error = new GraphQLError('Variable "$amount" got invalid value "abc".', undefined, undefined, undefined, undefined, undefined, {
			code: "INTERNAL_SERVER_ERROR",
		});

		const formatted = formatError(error);

		expect(formatted.message).toBe('Variable "$amount" got invalid value "abc".');
		expect(formatted.extensions).toEqual({ code: "BAD_USER_INPUT" });
	});

	it("leaves other errors untouched", () => {
		const internal = new GraphQLError("boom", undefined, undefined, undefined, undefined, undefined, { code: "INTERNAL_SERVER_ERROR" });
		const noExtensions = new GraphQLError("plain");

		expect(formatError(internal)).toBe(internal);
		expect(formatError(noExtensions)).toBe(noExtensions);

		const withoutExtensions = { message: 'Variable "$amount" got invalid value "abc".' } as GraphQLError;
		expect(formatError(withoutExtensions)).toBe(withoutExtensions);
	});
});
