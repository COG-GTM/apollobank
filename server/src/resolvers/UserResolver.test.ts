import "reflect-metadata";
import { ApolloServer } from "apollo-server-express";
import { buildSchema } from "type-graphql";
import { printSchema, GraphQLSchema } from "graphql";
import { Request, Response } from "express";
import { sign } from "jsonwebtoken";
import * as typeorm from "typeorm";
import { UserResolver } from "./UserResolver";
import { User } from "../entity/User";
import { createRefreshToken } from "../utils/auth";
import { refreshToken } from "../utils/refreshToken";
import { ErrorMessages } from "../utils/messages";

const ACCESS_SECRET = "test-access-secret";
const REFRESH_SECRET = "test-refresh-secret";

const SIGN_OUT_ALL_DEVICES = "mutation { signOutAllDevices }";
const REVOKE = "mutation Revoke($userId: Int!) { revokeRefreshTokensForUser(userId: $userId) }";

type MockRes = Response & { cookie: jest.Mock; status: jest.Mock; send: jest.Mock };

const createRes = (): MockRes => {
	const res: any = {};
	res.cookie = jest.fn().mockReturnValue(res);
	res.status = jest.fn().mockReturnValue(res);
	res.send = jest.fn().mockReturnValue(res);
	return res;
};

const bearer = (claims: object) => `Bearer ${sign(claims, ACCESS_SECRET, { expiresIn: "15m" })}`;

describe("UserResolver session revocation", () => {
	let schema: GraphQLSchema;
	let users: Map<number, User>;
	let increment: jest.Mock;
	let getConnection: jest.SpyInstance;

	const execute = async (query: string, authorization?: string, variables?: object) => {
		const res = createRes();
		const server = new ApolloServer({
			schema,
			context: () => ({ req: { headers: { authorization } } as Request, res }),
		});
		const result = await server.executeOperation({ query, variables });
		return { result, res };
	};

	beforeAll(async () => {
		process.env.ACCESS_TOKEN_SECRET = ACCESS_SECRET;
		process.env.REFRESH_TOKEN_SECRET = REFRESH_SECRET;
		schema = await buildSchema({ resolvers: [UserResolver] });
	});

	beforeEach(() => {
		jest.spyOn(console, "log").mockImplementation(() => undefined);
		jest.spyOn(console, "error").mockImplementation(() => undefined);

		users = new Map<number, User>([
			[1, { id: 1, tokenVersion: 0 } as User],
			[2, { id: 2, tokenVersion: 5 } as User],
		]);

		increment = jest.fn(async (criteria: { id: number }, column: keyof User, value: number) => {
			const user = users.get(criteria.id);
			if (!user) {
				return { affected: 0, raw: [], generatedMaps: [] };
			}
			(user as any)[column] += value;
			return { affected: 1, raw: [], generatedMaps: [] };
		});

		getConnection = jest
			.spyOn(typeorm, "getConnection")
			.mockReturnValue({ getRepository: () => ({ increment }) } as any);
		jest.spyOn(User, "findOne").mockImplementation(
			async (criteria: any) => users.get(criteria.id) as any
		);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("schema", () => {
		it("exposes signOutAllDevices as a non-null Boolean mutation and keeps revokeRefreshTokensForUser", () => {
			const sdl = printSchema(schema);

			expect(sdl).toContain("signOutAllDevices: Boolean!");
			expect(sdl).toContain("revokeRefreshTokensForUser(userId: Int!): Boolean!");
			expect(sdl).toContain("logout: Boolean!");
			expect(sdl).toContain("me: User");
		});
	});

	describe("signOutAllDevices", () => {
		it("increments the signed-in user's tokenVersion and clears the refresh token cookie", async () => {
			const { result, res } = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));

			expect(result.errors).toBeUndefined();
			expect(result.data).toEqual({ signOutAllDevices: true });
			expect(increment).toHaveBeenCalledTimes(1);
			expect(increment).toHaveBeenCalledWith({ id: 1 }, "tokenVersion", 1);
			expect(users.get(1)!.tokenVersion).toBe(1);
			expect(users.get(2)!.tokenVersion).toBe(5);
			expect(res.cookie).toHaveBeenCalledWith("jid", "", {
				httpOnly: true,
				path: "/refresh_token",
			});
		});

		it("makes refresh tokens issued before the sign out fail with UNAUTHENTICATED on every device", async () => {
			const otherDeviceToken = createRefreshToken({ ...users.get(1)! } as User);
			const currentDeviceToken = createRefreshToken({ ...users.get(1)! } as User);

			await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));

			for (const token of [otherDeviceToken, currentDeviceToken]) {
				const res = createRes();
				await refreshToken({ cookies: { jid: token } } as unknown as Request, res);

				expect(res.status).toHaveBeenCalledWith(401);
				expect(res.send).toHaveBeenCalledWith({
					ok: false,
					accessToken: "",
					error: { code: "UNAUTHENTICATED", message: ErrorMessages.REFRESH_TOKEN_REVOKED },
				});
			}

			const freshRes = createRes();
			const freshToken = createRefreshToken(users.get(1)!);
			await refreshToken({ cookies: { jid: freshToken } } as unknown as Request, freshRes);
			expect(freshRes.send.mock.calls[0][0].ok).toBe(true);
		});

		it("is idempotent: repeated calls succeed and keep invalidating older tokens", async () => {
			const first = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));
			const tokenAfterFirst = createRefreshToken({ ...users.get(1)! } as User);
			const second = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));

			expect(first.result.data).toEqual({ signOutAllDevices: true });
			expect(second.result.data).toEqual({ signOutAllDevices: true });
			expect(second.result.errors).toBeUndefined();
			expect(users.get(1)!.tokenVersion).toBe(2);
			expect(second.res.cookie).toHaveBeenCalledWith("jid", "", expect.anything());

			const res = createRes();
			await refreshToken({ cookies: { jid: tokenAfterFirst } } as unknown as Request, res);
			expect(res.status).toHaveBeenCalledWith(401);
		});

		it.each([
			["no authorization header", undefined],
			["a malformed authorization header", "Bearer not-a-jwt"],
			["a token signed with another secret", `Bearer ${sign({ userId: 1 }, "other-secret")}`],
			["a token without a userId claim", bearer({ sub: "someone" })],
			["a token with a non-numeric userId claim", bearer({ userId: "abc" })],
			["a token with a non-positive userId claim", bearer({ userId: 0 })],
		])("rejects %s with UNAUTHENTICATED and revokes nothing", async (_label, authorization) => {
			const { result, res } = await execute(SIGN_OUT_ALL_DEVICES, authorization);

			expect(result.data).toBeNull();
			expect(result.errors).toHaveLength(1);
			expect(result.errors![0].message).toBe(ErrorMessages.NOT_AUTHENTICATED);
			expect(result.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
			expect(increment).not.toHaveBeenCalled();
			expect(res.cookie).not.toHaveBeenCalled();
		});

		it("rejects a valid token for a user that no longer exists with UNAUTHENTICATED", async () => {
			const { result, res } = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 404 }));

			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.NOT_AUTHENTICATED);
			expect(result.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
			expect(increment).toHaveBeenCalledWith({ id: 404 }, "tokenVersion", 1);
			expect(res.cookie).not.toHaveBeenCalled();
		});

		it("treats an update result without an affected count as a missing user", async () => {
			increment.mockResolvedValueOnce({ raw: [], generatedMaps: [] });

			const { result } = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));

			expect(result.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
		});

		it("returns INTERNAL_SERVER_ERROR without leaking details when the database update fails", async () => {
			increment.mockRejectedValueOnce(new Error('relation "users" does not exist at 10.0.0.12'));

			const { result, res } = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));

			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.SIGN_OUT_ALL_DEVICES);
			expect(result.errors![0].extensions!.code).toBe("INTERNAL_SERVER_ERROR");
			expect(JSON.stringify(result.errors)).not.toContain("10.0.0.12");
			expect(res.cookie).not.toHaveBeenCalled();
			expect(console.error).toHaveBeenCalled();
		});

		it("returns INTERNAL_SERVER_ERROR when no database connection is available", async () => {
			getConnection.mockImplementation(() => {
				throw new Error('Connection "default" was not found.');
			});

			const { result } = await execute(SIGN_OUT_ALL_DEVICES, bearer({ userId: 1 }));

			expect(result.errors![0].message).toBe(ErrorMessages.SIGN_OUT_ALL_DEVICES);
			expect(result.errors![0].extensions!.code).toBe("INTERNAL_SERVER_ERROR");
		});
	});

	describe("revokeRefreshTokensForUser", () => {
		it("lets a signed-in user revoke their own refresh tokens", async () => {
			const { result } = await execute(REVOKE, bearer({ userId: 1 }), { userId: 1 });

			expect(result.errors).toBeUndefined();
			expect(result.data).toEqual({ revokeRefreshTokensForUser: true });
			expect(users.get(1)!.tokenVersion).toBe(1);
		});

		it("rejects unauthenticated callers with UNAUTHENTICATED", async () => {
			const { result } = await execute(REVOKE, undefined, { userId: 2 });

			expect(result.data).toBeNull();
			expect(result.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
			expect(increment).not.toHaveBeenCalled();
			expect(users.get(2)!.tokenVersion).toBe(5);
		});

		it("rejects revoking another customer's tokens with FORBIDDEN (IDOR)", async () => {
			const { result } = await execute(REVOKE, bearer({ userId: 1 }), { userId: 2 });

			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.REVOKE_OTHER_USER);
			expect(result.errors![0].extensions!.code).toBe("FORBIDDEN");
			expect(increment).not.toHaveBeenCalled();
			expect(users.get(2)!.tokenVersion).toBe(5);
		});

		it("rejects a nonexistent target user id with FORBIDDEN without touching the database", async () => {
			const { result } = await execute(REVOKE, bearer({ userId: 1 }), { userId: 999 });

			expect(result.errors![0].extensions!.code).toBe("FORBIDDEN");
			expect(increment).not.toHaveBeenCalled();
		});

		it("rejects a self-revocation for a user that no longer exists with UNAUTHENTICATED", async () => {
			const { result } = await execute(REVOKE, bearer({ userId: 404 }), { userId: 404 });

			expect(result.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
		});

		it("returns INTERNAL_SERVER_ERROR when the database update fails", async () => {
			increment.mockRejectedValueOnce(new Error("deadlock detected"));

			const { result } = await execute(REVOKE, bearer({ userId: 1 }), { userId: 1 });

			expect(result.errors![0].message).toBe(ErrorMessages.SIGN_OUT_ALL_DEVICES);
			expect(result.errors![0].extensions!.code).toBe("INTERNAL_SERVER_ERROR");
			expect(JSON.stringify(result.errors)).not.toContain("deadlock");
		});
	});
});
