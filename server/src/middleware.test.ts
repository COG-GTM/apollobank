import { sign } from "jsonwebtoken";
import { AuthenticationError } from "apollo-server-express";
import { isAuth } from "./middleware";

const SECRET = "unit-test-access-secret";

const run = (authorization?: string) => {
	const context: any = { req: { headers: authorization ? { authorization } : {} } };
	const next = jest.fn().mockResolvedValue("next");
	const result = () => isAuth({ context } as any, next);
	return { context, next, result };
};

describe("isAuth", () => {
	beforeAll(() => {
		process.env.ACCESS_TOKEN_SECRET = SECRET;
	});

	it("throws UNAUTHENTICATED without an authorization header", () => {
		const { result, next } = run();
		expect(result).toThrow(AuthenticationError);
		expect(next).not.toHaveBeenCalled();
	});

	it("throws UNAUTHENTICATED with an invalid token", () => {
		const spy = jest.spyOn(console, "log").mockImplementation(() => undefined);
		const { result } = run("Bearer not-a-token");
		try {
			result();
			throw new Error("expected isAuth to throw");
		} catch (error) {
			expect(error).toBeInstanceOf(AuthenticationError);
			expect((error as AuthenticationError).extensions.code).toBe("UNAUTHENTICATED");
			expect((error as AuthenticationError).message).toBe("Not authenticated");
		}
		spy.mockRestore();
	});

	it("sets the payload and calls next with a valid token", async () => {
		const { result, next, context } = run(`Bearer ${sign({ userId: 5 }, SECRET)}`);
		await expect(result()).resolves.toBe("next");
		expect(next).toHaveBeenCalled();
		expect(context.payload.userId).toBe(5);
	});
});
