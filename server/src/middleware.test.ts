import { sign } from "jsonwebtoken";
import { AuthenticationError } from "apollo-server-express";
import { isAuth } from "./middleware";
import { MyContext } from "./MyContext";

const SECRET = "middleware-test-secret";

const runIsAuth = (authorization?: string) => {
	const context = { req: { headers: authorization ? { authorization } : {} } } as unknown as MyContext;
	const next = jest.fn().mockResolvedValue("next-result");
	const call = () => isAuth({ context } as any, next);
	return { context, next, call };
};

describe("isAuth", () => {
	beforeAll(() => {
		process.env.ACCESS_TOKEN_SECRET = SECRET;
	});

	it("throws an UNAUTHENTICATED error when the authorization header is missing", () => {
		const { call, next } = runIsAuth();

		expect(call).toThrow(AuthenticationError);
		expect(call).toThrow("Not authenticated");
		expect(next).not.toHaveBeenCalled();
	});

	it("throws an UNAUTHENTICATED error when the token is invalid", () => {
		const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
		const { call } = runIsAuth("Bearer not-a-jwt");

		try {
			call();
			fail("expected isAuth to throw");
		} catch (error) {
			expect(error).toBeInstanceOf(AuthenticationError);
			expect((error as AuthenticationError).extensions.code).toBe("UNAUTHENTICATED");
		}
		logSpy.mockRestore();
	});

	it("sets the payload and calls next for a valid token", async () => {
		const { call, context, next } = runIsAuth(`Bearer ${sign({ userId: "1" }, SECRET)}`);

		await expect(call()).resolves.toBe("next-result");
		expect(context.payload).toMatchObject({ userId: "1" });
		expect(next).toHaveBeenCalledTimes(1);
	});
});
