import { sign } from "jsonwebtoken";
import { isAuth } from "./middleware";
import { MyContext } from "./MyContext";

const SECRET = "test-access-token-secret";

const runIsAuth = (authorization?: string) => {
	const context = { req: { headers: { authorization } } } as unknown as MyContext;
	const next = jest.fn().mockResolvedValue("next-result");
	const call = () => isAuth({ context } as any, next);
	return { context, next, call };
};

describe("isAuth", () => {
	beforeAll(() => {
		process.env.ACCESS_TOKEN_SECRET = SECRET;
	});

	beforeEach(() => {
		jest.spyOn(console, "log").mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("sets the payload and calls next for a valid bearer token", async () => {
		const { context, next, call } = runIsAuth(`Bearer ${sign({ userId: 7 }, SECRET)}`);

		await expect(call()).resolves.toBe("next-result");
		expect(next).toHaveBeenCalledTimes(1);
		expect(context.payload).toMatchObject({ userId: 7 });
	});

	it.each([
		["missing", undefined],
		["malformed", "Bearer"],
		["signed with the wrong secret", `Bearer ${sign({ userId: 7 }, "other")}`],
	])("throws UNAUTHENTICATED when the token is %s", (_label, authorization) => {
		const { next, call } = runIsAuth(authorization);

		expect(call).toThrow(
			expect.objectContaining({
				message: "Not authenticated",
				extensions: expect.objectContaining({ code: "UNAUTHENTICATED" }),
			})
		);
		expect(next).not.toHaveBeenCalled();
	});
});
