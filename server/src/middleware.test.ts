import "reflect-metadata";
import { sign } from "jsonwebtoken";
import { AuthenticationError } from "apollo-server-express";
import { isAuth } from "./middleware";
import { MyContext } from "./MyContext";

const ACCESS_SECRET = "test-access-secret";

const runMiddleware = (authorization?: string) => {
	const context = { req: { headers: { authorization } }, res: {} } as unknown as MyContext;
	const next = jest.fn().mockResolvedValue("next-result");
	const call = () => isAuth({ context, root: {}, args: {}, info: {} as any }, next);
	return { context, next, call };
};

describe("isAuth middleware", () => {
	beforeAll(() => {
		process.env.ACCESS_TOKEN_SECRET = ACCESS_SECRET;
	});

	beforeEach(() => {
		jest.spyOn(console, "log").mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("sets the verified payload on the context and calls next for a valid token", async () => {
		const token = sign({ userId: 7 }, ACCESS_SECRET);
		const { context, next, call } = runMiddleware(`Bearer ${token}`);

		await expect(call()).resolves.toBe("next-result");

		expect(next).toHaveBeenCalledTimes(1);
		expect(context.payload).toMatchObject({ userId: 7 });
	});

	it("throws UNAUTHENTICATED when the authorization header is missing", () => {
		const { next, call } = runMiddleware(undefined);

		expect(call).toThrow(AuthenticationError);
		expect(call).toThrow("Not authenticated");
		expect(next).not.toHaveBeenCalled();
	});

	it("throws UNAUTHENTICATED when the token is signed with the wrong secret", () => {
		const token = sign({ userId: 7 }, "some-other-secret");
		const { next, call } = runMiddleware(`Bearer ${token}`);

		expect(call).toThrow(AuthenticationError);
		expect(next).not.toHaveBeenCalled();
	});

	it("throws UNAUTHENTICATED when the token has no userId claim", () => {
		const token = sign({ role: "customer" }, ACCESS_SECRET);
		const { context, next, call } = runMiddleware(`Bearer ${token}`);

		expect(call).toThrow(AuthenticationError);
		expect(next).not.toHaveBeenCalled();
		expect(context.payload).toBeUndefined();
	});

	it("throws UNAUTHENTICATED when the token has a null userId claim", () => {
		const token = sign({ userId: null }, ACCESS_SECRET);
		const { next, call } = runMiddleware(`Bearer ${token}`);

		expect(call).toThrow(AuthenticationError);
		expect(next).not.toHaveBeenCalled();
	});

	it("reports the UNAUTHENTICATED error code", () => {
		const { call } = runMiddleware(undefined);

		try {
			call();
			throw new Error("expected isAuth to throw");
		} catch (err) {
			expect((err as AuthenticationError).extensions.code).toBe("UNAUTHENTICATED");
		}
	});
});
