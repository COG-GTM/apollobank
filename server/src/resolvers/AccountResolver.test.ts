import "reflect-metadata";
import { ApolloServer } from "apollo-server-express";
import { buildSchema } from "type-graphql";
import { sign } from "jsonwebtoken";
import { GraphQLResponse } from "apollo-server-types";
import { AccountResolver } from "./AccountResolver";
import { UserResolver } from "./UserResolver";
import { TransactionResolver } from "./TransactionResolver";
import { CardResolver } from "./CardResolver";
import { Account } from "../entity/Account";
import { User } from "../entity/User";
import { MyContext } from "../MyContext";

const ACCESS_TOKEN_SECRET = "test-access-token-secret";
const CUSTOMER_ID = 1;
const OTHER_CUSTOMER_ID = 2;

const SET_NICKNAME = `
	mutation SetAccountNickname($accountId: ID!, $nickname: String) {
		setAccountNickname(accountId: $accountId, nickname: $nickname) {
			id
			currency
			nickname
		}
	}
`;

interface StoredAccount {
	id: number;
	ownerId: number;
	currency: string;
	nickname: string | null;
	balance?: number;
}

const buildAccount = ({ id, currency, nickname, balance = 1000 }: StoredAccount): Account =>
	Object.assign(new Account(), {
		id,
		currency,
		nickname,
		sortCode: "00-00-00",
		iban: `GB00TEST${id}`,
		bic: "TESTGB00",
		balance,
	});

describe("AccountResolver nickname", () => {
	let server: ApolloServer;
	let authorization: string | undefined;
	let store: StoredAccount[];
	let findOneSpy: jest.SpyInstance;
	let updateSpy: jest.SpyInstance;

	const execute = (variables: Record<string, unknown>, query: string = SET_NICKNAME) =>
		server.executeOperation({ query, variables }) as Promise<GraphQLResponse>;

	const firstError = (response: GraphQLResponse) => {
		expect(response.errors).toHaveLength(1);
		const [error] = response.errors!;
		return { message: error.message, code: error.extensions?.code, path: error.path };
	};

	beforeAll(async () => {
		process.env.ACCESS_TOKEN_SECRET = ACCESS_TOKEN_SECRET;
		const schema = await buildSchema({
			resolvers: [UserResolver, AccountResolver, TransactionResolver, CardResolver],
		});
		server = new ApolloServer({
			schema,
			debug: false,
			context: () => ({ req: { headers: { authorization } }, res: {} }),
		});
	});

	beforeEach(() => {
		authorization = `Bearer ${sign({ userId: CUSTOMER_ID }, ACCESS_TOKEN_SECRET)}`;
		store = [
			{ id: 10, ownerId: CUSTOMER_ID, currency: "EUR", nickname: null },
			{ id: 11, ownerId: CUSTOMER_ID, currency: "USD", nickname: "Holiday fund" },
			{ id: 20, ownerId: OTHER_CUSTOMER_ID, currency: "GBP", nickname: null },
		];

		findOneSpy = jest.spyOn(Account, "findOne").mockImplementation((async (options: any) => {
			const { id, owner } = options.where;
			const match = store.find((a) => a.id === id && a.ownerId === Number(owner.id));
			return match ? buildAccount(match) : undefined;
		}) as any);

		updateSpy = jest.spyOn(Account, "update").mockImplementation((async (
			criteria: any,
			changes: any
		) => {
			store.filter((a) => a.id === criteria.id).forEach((a) => Object.assign(a, changes));
			return { affected: 1 };
		}) as any);

		jest.spyOn(console, "error").mockImplementation(() => undefined);
		jest.spyOn(console, "log").mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("setting and updating", () => {
		it("sets a trimmed nickname on the customer's own account and returns the updated account", async () => {
			const response = await execute({ accountId: "10", nickname: "  Everyday spending  " });

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname).toEqual({
				id: 10,
				currency: "EUR",
				nickname: "Everyday spending",
			});
			expect(store[0].nickname).toBe("Everyday spending");
			expect(updateSpy).toHaveBeenCalledWith({ id: 10 }, { nickname: "Everyday spending" });
		});

		it("scopes the account lookup to the signed-in customer", async () => {
			await execute({ accountId: "10", nickname: "Bills" });

			expect(findOneSpy).toHaveBeenCalledWith({ where: { id: 10, owner: { id: CUSTOMER_ID } } });
		});

		it("updates an existing nickname", async () => {
			const response = await execute({ accountId: "11", nickname: "Travel" });

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname.nickname).toBe("Travel");
			expect(store[1].nickname).toBe("Travel");
		});

		it("allows duplicate nicknames across the customer's own accounts", async () => {
			const first = await execute({ accountId: "10", nickname: "Savings" });
			const second = await execute({ accountId: "11", nickname: "Savings" });

			expect(first.errors).toBeUndefined();
			expect(second.errors).toBeUndefined();
			expect(store.filter((a) => a.nickname === "Savings").map((a) => a.id)).toEqual([10, 11]);
		});

		it("accepts a nickname of exactly 40 characters after trimming", async () => {
			const nickname = "a".repeat(40);

			const response = await execute({ accountId: "10", nickname: `   ${nickname}   ` });

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname.nickname).toBe(nickname);
		});

		it("accepts an integer literal account ID", async () => {
			const response = await execute(
				{},
				`mutation { setAccountNickname(accountId: 10, nickname: "Bills") { id nickname } }`
			);

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname).toEqual({ id: 10, nickname: "Bills" });
		});
	});

	describe("clearing", () => {
		it.each([
			["null", null],
			["an empty string", ""],
			["a whitespace-only string", " \t\n  "],
		])("clears the nickname when given %s", async (_label, nickname) => {
			const response = await execute({ accountId: "11", nickname });

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname.nickname).toBeNull();
			expect(store[1].nickname).toBeNull();
			expect(updateSpy).toHaveBeenCalledWith({ id: 11 }, { nickname: null });
		});

		it("clears the nickname when the argument is omitted", async () => {
			const response = await execute({ accountId: "11" });

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname.nickname).toBeNull();
		});
	});

	describe("reading nickname on Account", () => {
		it("returns the saved nickname or null from the accounts query", async () => {
			jest.spyOn(User, "findOne").mockResolvedValue(Object.assign(new User(), { id: CUSTOMER_ID }));
			jest
				.spyOn(Account, "find")
				.mockResolvedValue(store.filter((a) => a.ownerId === CUSTOMER_ID).map(buildAccount));

			const response = await execute({}, `query { accounts { id nickname } }`);

			expect(response.errors).toBeUndefined();
			expect(response.data?.accounts).toEqual([
				{ id: 10, nickname: null },
				{ id: 11, nickname: "Holiday fund" },
			]);
		});

		it("returns the nickname from the single account query", async () => {
			jest.spyOn(User, "findOne").mockResolvedValue(Object.assign(new User(), { id: CUSTOMER_ID }));
			jest.spyOn(Account, "findOne").mockResolvedValue(buildAccount(store[1]));

			const response = await execute({}, `query { account(currency: "USD") { currency nickname } }`);

			expect(response.errors).toBeUndefined();
			expect(response.data?.account).toEqual({ currency: "USD", nickname: "Holiday fund" });
		});
	});

	describe("nickname validation", () => {
		it("rejects a nickname of 41 characters with BAD_USER_INPUT", async () => {
			const response = await execute({ accountId: "10", nickname: "a".repeat(41) });

			expect(firstError(response)).toEqual({
				message: "Nickname must be 40 characters or fewer.",
				code: "BAD_USER_INPUT",
				path: ["setAccountNickname"],
			});
			expect(response.data).toBeNull();
			expect(findOneSpy).not.toHaveBeenCalled();
			expect(updateSpy).not.toHaveBeenCalled();
		});

		it.each([
			["a null byte", "Bills\u0000"],
			["a newline", "Bills\nfund"],
			["a tab", "Bills\tfund"],
			["an escape character", "\u001b[31mBills"],
			["a delete character", "Bills\u007f"],
			["a C1 control character", "Bills\u0085fund"],
		])("rejects a nickname containing %s with BAD_USER_INPUT", async (_label, nickname) => {
			const response = await execute({ accountId: "10", nickname });

			expect(firstError(response)).toEqual({
				message: "Nickname must not contain control characters.",
				code: "BAD_USER_INPUT",
				path: ["setAccountNickname"],
			});
			expect(updateSpy).not.toHaveBeenCalled();
			expect(store[0].nickname).toBeNull();
		});
	});

	describe("account ID validation", () => {
		it.each([
			["empty", ""],
			["whitespace", "   "],
			["non-numeric", "abc"],
			["negative", "-1"],
			["zero", "0"],
			["decimal", "1.5"],
			["leading zero", "010"],
			["padded", " 10 "],
			["SQL-like", "10 OR 1=1"],
			["above the integer range", "2147483648"],
			["far above the integer range", "99999999999999999999"],
		])("rejects a %s account ID with BAD_USER_INPUT", async (_label, accountId) => {
			const response = await execute({ accountId, nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Account ID must be a positive integer.",
				code: "BAD_USER_INPUT",
				path: ["setAccountNickname"],
			});
			expect(findOneSpy).not.toHaveBeenCalled();
			expect(updateSpy).not.toHaveBeenCalled();
		});
	});

	describe("ownership and existence", () => {
		it("returns NOT_FOUND for a nonexistent account ID", async () => {
			const response = await execute({ accountId: "999", nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Account not found.",
				code: "NOT_FOUND",
				path: ["setAccountNickname"],
			});
			expect(response.data).toBeNull();
			expect(updateSpy).not.toHaveBeenCalled();
		});

		it("returns the identical NOT_FOUND error for another customer's account and leaves it untouched", async () => {
			const nonexistent = await execute({ accountId: "999", nickname: "Bills" });
			const otherCustomers = await execute({ accountId: "20", nickname: "Bills" });

			expect(otherCustomers.errors).toEqual(nonexistent.errors);
			expect(otherCustomers.data).toEqual(nonexistent.data);
			expect(firstError(otherCustomers).code).toBe("NOT_FOUND");
			expect(updateSpy).not.toHaveBeenCalled();
			expect(store[2].nickname).toBeNull();
		});

		it("returns NOT_FOUND when the account is deleted between lookup and update", async () => {
			updateSpy.mockResolvedValue({ affected: 0 });

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Account not found.",
				code: "NOT_FOUND",
				path: ["setAccountNickname"],
			});
			expect(response.data).toBeNull();
		});

		it("returns NOT_FOUND when the account is deleted right after the update", async () => {
			updateSpy.mockImplementation((async (criteria: any) => {
				store = store.filter((a) => a.id !== criteria.id);
				return { affected: 1 };
			}) as any);

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response).code).toBe("NOT_FOUND");
			expect(response.data).toBeNull();
		});

		it("returns the balance committed by a concurrent top-up, not the stale one", async () => {
			updateSpy.mockImplementation((async (criteria: any, changes: any) => {
				store
					.filter((a) => a.id === criteria.id)
					.forEach((a) => Object.assign(a, changes, { balance: 1500 }));
				return { affected: 1 };
			}) as any);

			const response = await execute(
				{ accountId: "10", nickname: "Bills" },
				`mutation SetAccountNickname($accountId: ID!, $nickname: String) {
					setAccountNickname(accountId: $accountId, nickname: $nickname) { id nickname balance }
				}`
			);

			expect(response.errors).toBeUndefined();
			expect(response.data?.setAccountNickname).toEqual({ id: 10, nickname: "Bills", balance: 1500 });
		});
	});

	describe("authentication", () => {
		it("returns UNAUTHENTICATED when no authorization header is sent", async () => {
			authorization = undefined;

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Not authenticated",
				code: "UNAUTHENTICATED",
				path: ["setAccountNickname"],
			});
			expect(findOneSpy).not.toHaveBeenCalled();
			expect(updateSpy).not.toHaveBeenCalled();
		});

		it("returns UNAUTHENTICATED for an invalid access token", async () => {
			authorization = `Bearer ${sign({ userId: CUSTOMER_ID }, "wrong-secret")}`;

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response).code).toBe("UNAUTHENTICATED");
			expect(updateSpy).not.toHaveBeenCalled();
		});

		it("throws UNAUTHENTICATED when the resolver runs without a payload", async () => {
			const resolver = new AccountResolver();

			await expect(
				resolver.setAccountNickname("10", "Bills", {} as MyContext)
			).rejects.toMatchObject({
				message: "Not authenticated",
				extensions: { code: "UNAUTHENTICATED" },
			});
		});
	});

	describe("backend failures", () => {
		const DB_ERROR = 'relation "accounts" does not exist at 10.0.0.5:5432';

		it("returns INTERNAL_SERVER_ERROR without DB internals when the lookup fails", async () => {
			findOneSpy.mockRejectedValue(new Error(DB_ERROR));

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Failed to update the account nickname. Please try again.",
				code: "INTERNAL_SERVER_ERROR",
				path: ["setAccountNickname"],
			});
			expect(JSON.stringify(response.errors)).not.toContain("accounts\\\" does not exist");
			expect(JSON.stringify(response.errors)).not.toContain("10.0.0.5");
			expect(updateSpy).not.toHaveBeenCalled();
			expect(console.error).toHaveBeenCalledWith(expect.objectContaining({ message: DB_ERROR }));
		});

		it("returns INTERNAL_SERVER_ERROR without DB internals when the update fails", async () => {
			updateSpy.mockRejectedValue(new Error(DB_ERROR));

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Failed to update the account nickname. Please try again.",
				code: "INTERNAL_SERVER_ERROR",
				path: ["setAccountNickname"],
			});
			expect(JSON.stringify(response.errors)).not.toContain("10.0.0.5");
			expect(response.data).toBeNull();
			expect(store[0].nickname).toBeNull();
		});

		it("returns INTERNAL_SERVER_ERROR without DB internals when re-reading the updated account fails", async () => {
			findOneSpy
				.mockImplementationOnce(async () => buildAccount(store[0]))
				.mockRejectedValueOnce(new Error(DB_ERROR));

			const response = await execute({ accountId: "10", nickname: "Bills" });

			expect(firstError(response)).toEqual({
				message: "Failed to update the account nickname. Please try again.",
				code: "INTERNAL_SERVER_ERROR",
				path: ["setAccountNickname"],
			});
			expect(JSON.stringify(response.errors)).not.toContain("10.0.0.5");
			expect(response.data).toBeNull();
		});
	});
});
