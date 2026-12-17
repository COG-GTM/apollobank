import "reflect-metadata";
import * as typeorm from "typeorm";
import { sign } from "jsonwebtoken";
import { ApolloServer } from "apollo-server-express";
import { buildSchema } from "type-graphql";
import { GraphQLSchema } from "graphql";
import { Account } from "../entity/Account";
import { UserResolver } from "./UserResolver";
import { AccountResolver } from "./AccountResolver";
import { TransactionResolver } from "./TransactionResolver";
import { CardResolver } from "./CardResolver";
import { TransferResolver, TransferResult } from "./TransferResolver";
import { formatError } from "../utils/formatError";

const SECRET = "unit-test-access-secret";
const ALICE = 1;
const BOB = 2;

interface StoredAccount {
	id: number;
	ownerId: number;
	currency: string;
	balance: number;
}

type FailPoint = "find" | "update" | "save";

class FakeDb {
	accounts: StoredAccount[];
	transactions: any[] = [];
	findCalls: any[] = [];
	failAt: { point: FailPoint; call: number } | null = null;
	commits = 0;
	rollbacks = 0;

	constructor(accounts: StoredAccount[]) {
		this.accounts = accounts;
	}

	balanceOf(id: number) {
		return this.accounts.find((account) => account.id === id)!.balance;
	}

	connection() {
		return {
			transaction: async (work: (manager: any) => Promise<any>) => {
				const staged = this.accounts.map((account) => ({ ...account }));
				const stagedTransactions: any[] = [];
				const calls: Record<FailPoint, number> = { find: 0, update: 0, save: 0 };
				const maybeFail = (point: FailPoint) => {
					calls[point] += 1;
					if (this.failAt && this.failAt.point === point && this.failAt.call === calls[point]) {
						throw new Error('duplicate key value violates unique constraint "UQ_secret_internal_index" on relation transactions');
					}
				};
				const manager = {
					find: async (entity: any, options: any) => {
						maybeFail("find");
						this.findCalls.push({ entity, options });
						const ids: number[] = options.where.id.value;
						return staged
							.filter((account) => ids.includes(account.id) && account.ownerId === options.where.owner.id)
							.sort((a, b) => a.id - b.id)
							.map((account) => Object.assign(new Account(), { id: account.id, currency: account.currency, balance: account.balance }));
					},
					update: async (_entity: any, criteria: any, values: any) => {
						maybeFail("update");
						Object.assign(staged.find((account) => account.id === criteria.id)!, values);
					},
					create: (entity: any, values: any) => Object.assign(new entity(), values),
					save: async (entity: any) => {
						maybeFail("save");
						const saved = Object.assign(entity, { id: this.transactions.length + stagedTransactions.length + 1 });
						stagedTransactions.push(saved);
						return saved;
					},
				};
				try {
					const result = await work(manager);
					this.accounts = staged;
					this.transactions.push(...stagedTransactions);
					this.commits += 1;
					return result;
				} catch (error) {
					this.rollbacks += 1;
					throw error;
				}
			},
		};
	}
}

const MUTATION = `
	mutation Transfer($from: ID!, $to: ID!, $amount: Float!, $confirmed: Boolean, $reasonCode: String) {
		transferBetweenAccounts(fromAccountId: $from, toAccountId: $to, amount: $amount, confirmed: $confirmed, reasonCode: $reasonCode) {
			fromAccount { id currency balance }
			toAccount { id currency balance }
			debitTransaction { id transactionType amount }
			creditTransaction { id transactionType amount }
			amountDebited
			amountCredited
			exchangeRate
			message
		}
	}
`;

let schema: GraphQLSchema;
let server: ApolloServer;
let db: FakeDb;
let logSpy: jest.SpyInstance;
let errorSpy: jest.SpyInstance;
let currentHeaders: Record<string, string> = {};

const tokenFor = (userId: number) => `Bearer ${sign({ userId }, SECRET)}`;

const transfer = async (variables: Record<string, unknown>, authorization: string | null = tokenFor(ALICE)) => {
	currentHeaders = authorization ? { authorization } : {};
	const response = await server.executeOperation({ query: MUTATION, variables });
	return {
		data: response.data ? (response.data.transferBetweenAccounts as TransferResult | null) : null,
		error: response.errors ? response.errors[0] : undefined,
		errors: response.errors,
	};
};

const auditRecords = () =>
	logSpy.mock.calls
		.map((call) => call[0])
		.filter((line) => typeof line === "string" && line.includes("REG_E_AUDIT"))
		.map((line) => JSON.parse(line));

const expectRejected = async (variables: Record<string, unknown>, code: string, message?: string | RegExp) => {
	const before = JSON.stringify(db.accounts);
	const { data, error } = await transfer(variables);
	expect(data).toBeNull();
	expect(error).toBeDefined();
	expect(error!.extensions!.code).toBe(code);
	if (message) {
		expect(error!.message).toMatch(message);
	}
	expect(JSON.stringify(db.accounts)).toBe(before);
	expect(db.transactions).toHaveLength(0);
	expect(auditRecords().filter((record) => record.action !== "TRANSFER_FAILED")).toHaveLength(0);
	return error!;
};

beforeAll(async () => {
	process.env.ACCESS_TOKEN_SECRET = SECRET;
	schema = await buildSchema({
		resolvers: [UserResolver, AccountResolver, TransactionResolver, CardResolver, TransferResolver],
	});
	server = new ApolloServer({ schema, context: () => ({ req: { headers: currentHeaders }, res: {} }), formatError });
});

beforeEach(() => {
	db = new FakeDb([
		{ id: 1, ownerId: ALICE, currency: "EUR", balance: 50000 },
		{ id: 2, ownerId: ALICE, currency: "USD", balance: 50000 },
		{ id: 3, ownerId: ALICE, currency: "GBP", balance: 50000 },
		{ id: 4, ownerId: BOB, currency: "EUR", balance: 50000 },
		{ id: 5, ownerId: ALICE, currency: "JPY", balance: 50000 },
		{ id: 6, ownerId: ALICE, currency: "EUR", balance: 100 },
	]);
	jest.spyOn(typeorm, "getConnection").mockImplementation(() => db.connection() as any);
	logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
	errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
	jest.restoreAllMocks();
});

describe("schema", () => {
	it("keeps every existing query and mutation and adds transferBetweenAccounts", () => {
		const queries = Object.keys(schema.getQueryType()!.getFields());
		const mutations = Object.keys(schema.getMutationType()!.getFields());
		expect(queries).toEqual(expect.arrayContaining(["accounts", "account", "transactions", "cards", "me"]));
		expect(mutations).toEqual(
			expect.arrayContaining([
				"addMoney",
				"exchange",
				"createAccount",
				"deleteAccount",
				"createTransaction",
				"createCard",
				"register",
				"login",
				"logout",
				"updatePassword",
				"destroyAccount",
				"transferBetweenAccounts",
			])
		);
		const field = schema.getMutationType()!.getFields().transferBetweenAccounts;
		expect(String(field.type)).toBe("TransferResult!");
		expect(field.args.map((arg) => `${arg.name}: ${arg.type}`).sort()).toEqual(
			["fromAccountId: ID!", "toAccountId: ID!", "amount: Float!", "confirmed: Boolean", "reasonCode: String"].sort()
		);
	});
});

describe("happy paths", () => {
	it("transfers same-currency funds 1:1 and records a transaction on both accounts", async () => {
		db.accounts.push({ id: 7, ownerId: ALICE, currency: "EUR", balance: 10 });

		const { data, errors } = await transfer({ from: "1", to: "7", amount: 250 });

		expect(errors).toBeUndefined();
		expect(data).toMatchObject({
			fromAccount: { id: 1, currency: "EUR", balance: 49750 },
			toAccount: { id: 7, currency: "EUR", balance: 260 },
			debitTransaction: { transactionType: "transfer out", amount: "250" },
			creditTransaction: { transactionType: "transfer in", amount: "250" },
			amountDebited: 250,
			amountCredited: 250,
			exchangeRate: 1,
			message: "The transfer was successfully completed.",
		});
		expect(db.balanceOf(1)).toBe(49750);
		expect(db.balanceOf(7)).toBe(260);
		expect(db.transactions).toHaveLength(2);
		expect(db.transactions[0].account.id).toBe(1);
		expect(db.transactions[1].account.id).toBe(7);
		expect(db.transactions[1].date.getTime()).toBe(db.transactions[0].date.getTime() + 1);
		expect(db.commits).toBe(1);
	});

	it("converts cross-currency transfers with floored integer credits", async () => {
		const eurToUsd = await transfer({ from: "1", to: "2", amount: 100 });
		expect(eurToUsd.data).toMatchObject({ amountDebited: 100, amountCredited: 111, exchangeRate: 1.11 });
		expect(db.balanceOf(1)).toBe(49900);
		expect(db.balanceOf(2)).toBe(50111);

		const usdToEur = await transfer({ from: "2", to: "1", amount: 9 });
		expect(usdToEur.data).toMatchObject({ amountDebited: 9, amountCredited: 8, exchangeRate: 0.89 });

		const gbpToEur = await transfer({ from: "3", to: "1", amount: 50 });
		expect(gbpToEur.data).toMatchObject({ amountCredited: 56, exchangeRate: 1.12 });
		expect(gbpToEur.data!.creditTransaction.amount).toBe("56");
		expect(gbpToEur.data!.debitTransaction.amount).toBe("50");
	});

	it("locks both accounts with pessimistic_write in id order, scoped to the signed-in owner", async () => {
		await transfer({ from: "2", to: "1", amount: 10 });

		expect(db.findCalls).toHaveLength(1);
		const { entity, options } = db.findCalls[0];
		expect(entity).toBe(Account);
		expect(options.lock).toEqual({ mode: "pessimistic_write" });
		expect(options.order).toEqual({ id: "ASC" });
		expect(options.where.owner).toEqual({ id: ALICE });
		expect(options.where.id.value).toEqual([2, 1]);
	});

	it("emits zero-PII Reg E audit logs for both debit and credit", async () => {
		await transfer({ from: "1", to: "2", amount: 20000, confirmed: true, reasonCode: "SAVINGS_MOVE" });

		const records = auditRecords();
		expect(records).toHaveLength(2);
		expect(records[0]).toMatchObject({ userId: "1", accountId: 1, action: "TRANSFER_DEBIT", amount: 20000, currency: "EUR", reasonCode: "SAVINGS_MOVE" });
		expect(records[1]).toMatchObject({ userId: "1", accountId: 2, action: "TRANSFER_CREDIT", amount: 22200, currency: "USD", reasonCode: "SAVINGS_MOVE" });
		records.forEach((record) => {
			expect(Object.keys(record).sort()).toEqual(
				["accountId", "action", "amount", "currency", "event", "reasonCode", "timestamp", "userId"].sort()
			);
			expect(typeof record.timestamp).toBe("string");
		});
		expect(JSON.stringify(records)).not.toMatch(/iban|email|firstName|lastName|address/i);
	});

	it("logs reasonCode as null when none is supplied", async () => {
		await transfer({ from: "1", to: "2", amount: 10 });
		expect(auditRecords().map((record) => record.reasonCode)).toEqual([null, null]);
	});
});

describe("high-value guardrail ($10,000 USD equivalent)", () => {
	it.each([
		["USD 10,000", "2", 10000],
		["GBP 8,000 (= $10,000)", "3", 8000],
		["EUR 9,009 (= $9,999.99)", "1", 9009],
	])("allows exactly/under the threshold without confirmation: %s", async (_label, from, amount) => {
		const to = from === "1" ? "2" : "1";
		const { data, errors } = await transfer({ from, to, amount });
		expect(errors).toBeUndefined();
		expect(data!.amountDebited).toBe(amount);
	});

	it.each([
		["USD 10,001", "2", 10001],
		["GBP 8,001 (= $10,001.25)", "3", 8001],
		["EUR 9,010 (= $10,001.10)", "1", 9010],
	])("requires confirmed and reasonCode strictly over the threshold: %s", async (_label, from, amount) => {
		const to = from === "1" ? "2" : "1";
		await expectRejected({ from, to, amount }, "BAD_USER_INPUT", /over \$10,000/);
		await expectRejected({ from, to, amount, confirmed: true }, "BAD_USER_INPUT", /over \$10,000/);
		await expectRejected({ from, to, amount, reasonCode: "SAVINGS" }, "BAD_USER_INPUT", /over \$10,000/);
		await expectRejected({ from, to, amount, confirmed: false, reasonCode: "SAVINGS" }, "BAD_USER_INPUT", /over \$10,000/);

		const { data, errors } = await transfer({ from, to, amount, confirmed: true, reasonCode: "SAVINGS" });
		expect(errors).toBeUndefined();
		expect(data!.amountDebited).toBe(amount);
	});

	it.each(["", "savings", "HAS SPACE", "A".repeat(33), "DROP;TABLE", "JOHN@EXAMPLE.COM", "ÄBC"])(
		"rejects invalid reasonCode %p",
		async (reasonCode) => {
			await expectRejected({ from: "1", to: "2", amount: 20000, confirmed: true, reasonCode }, "BAD_USER_INPUT", /reasonCode/);
			await expectRejected({ from: "1", to: "2", amount: 10, reasonCode }, "BAD_USER_INPUT", /reasonCode/);
		}
	);

	it("accepts a 32-character reasonCode", async () => {
		const { errors } = await transfer({ from: "1", to: "2", amount: 20000, confirmed: true, reasonCode: "A_1".repeat(10) + "ZZ" });
		expect(errors).toBeUndefined();
	});
});

describe("input validation", () => {
	it.each([
		["zero", 0, /greater than 0/],
		["negative", -5, /greater than 0/],
		["fractional", 10.5, /whole number/],
		["tiny fractional", 0.4, /whole number/],
		["fractional over threshold", 10000.01, /whole number/],
		["over the max transfer cap", 1000001, /maximum/],
		["far over int4", 3000000000, /maximum/],
	])("rejects %s amounts", async (_label, amount, message) => {
		const error = await expectRejected({ from: "1", to: "2", amount, confirmed: true, reasonCode: "OK" }, "BAD_USER_INPUT", message);
		expect(error.path).toEqual(["transferBetweenAccounts"]);
		expect(db.findCalls).toHaveLength(0);
	});

	it("allows exactly the max transfer cap", async () => {
		db.accounts[0].balance = 1000000;
		const { errors } = await transfer({ from: "1", to: "2", amount: 1000000, confirmed: true, reasonCode: "OK" });
		expect(errors).toBeUndefined();
	});

	it.each([
		["NaN", NaN],
		["Infinity", Infinity],
		["-Infinity", -Infinity],
	])("rejects %s amounts with BAD_USER_INPUT", async (_label, amount) => {
		const { error } = await transfer({ from: "1", to: "2", amount });
		expect(error!.extensions!.code).toBe("BAD_USER_INPUT");
		expect(db.transactions).toHaveLength(0);
	});

	it.each([
		["NaN", NaN],
		["Infinity", Infinity],
		["-Infinity", -Infinity],
		["a non-number", "10" as unknown as number],
	])("rejects %s amounts when the resolver is called directly", async (_label, amount) => {
		await expect(
			new TransferResolver().transferBetweenAccounts("1", "2", amount, null, null, { req: {}, res: {}, payload: { userId: "1" } } as any)
		).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" }, message: "The transfer amount must be a finite number." });
		expect(db.findCalls).toHaveLength(0);
	});

	it.each([
		["text amount", { from: "1", to: "2", amount: "abc" }],
		["missing amount", { from: "1", to: "2" }],
		["null amount", { from: "1", to: "2", amount: null }],
		["missing account id", { to: "2", amount: 10 }],
	])("rejects variable coercion errors (%s) with BAD_USER_INPUT", async (_label, variables) => {
		const { error } = await transfer(variables);
		expect(error!.extensions!.code).toBe("BAD_USER_INPUT");
		expect(db.findCalls).toHaveLength(0);
	});

	it.each(["abc", "0", "01", "-1", "1.5", "1e3", " 1", "1 OR 1=1", "2147483648", "99999999999", ""])(
		"rejects malformed account id %p",
		async (id) => {
			await expectRejected({ from: id, to: "2", amount: 10 }, "BAD_USER_INPUT", /fromAccountId is not a valid account ID/);
			await expectRejected({ from: "1", to: id, amount: 10 }, "BAD_USER_INPUT", /toAccountId is not a valid account ID/);
			expect(db.findCalls).toHaveLength(0);
		}
	);

	it("accepts numeric ID literals for account ids", async () => {
		const { errors } = await transfer({ from: 1, to: 2, amount: 10 });
		expect(errors).toBeUndefined();
	});

	it("rejects same-account transfers", async () => {
		await expectRejected({ from: "1", to: "1", amount: 10 }, "BAD_USER_INPUT", /same account/);
		expect(db.findCalls).toHaveLength(0);
	});

	it("rejects transfers that would overdraft the source", async () => {
		await expectRejected({ from: "6", to: "2", amount: 101 }, "BAD_USER_INPUT", /sufficient funds/);
	});

	it("allows transfers that leave the source at exactly 0", async () => {
		const { data } = await transfer({ from: "6", to: "1", amount: 100 });
		expect(data!.fromAccount.balance).toBe(0);
	});

	it("rejects credits that would overflow the destination int4 balance", async () => {
		db.accounts[1].balance = 2147483647 - 110;
		await expectRejected({ from: "1", to: "2", amount: 100 }, "BAD_USER_INPUT", /destination account cannot hold/);

		const { data } = await transfer({ from: "1", to: "2", amount: 99 });
		expect(data!.toAccount.balance).toBe(2147483646);
	});

	it("rejects transfers whose converted credit rounds down to 0", async () => {
		await expectRejected({ from: "2", to: "3", amount: 1 }, "BAD_USER_INPUT", /too small/);
	});

	it("rejects unsupported currency pairs", async () => {
		await expectRejected({ from: "1", to: "5", amount: 10 }, "BAD_USER_INPUT", /not supported/);
		await expectRejected({ from: "5", to: "1", amount: 10 }, "BAD_USER_INPUT", /not supported/);
	});
});

describe("ownership and no existence leakage", () => {
	it("returns the same NOT_FOUND error for another customer's account and a nonexistent account", async () => {
		const otherSource = await expectRejected({ from: "4", to: "1", amount: 10 }, "NOT_FOUND");
		const missingSource = await expectRejected({ from: "999", to: "1", amount: 10 }, "NOT_FOUND");
		const otherDestination = await expectRejected({ from: "1", to: "4", amount: 10 }, "NOT_FOUND");
		const missingDestination = await expectRejected({ from: "1", to: "999", amount: 10 }, "NOT_FOUND");

		[otherSource, missingSource, otherDestination, missingDestination].forEach((error) => {
			expect(error.message).toBe("Account not found.");
			expect(error.extensions).toEqual(otherSource.extensions);
		});
		expect(db.balanceOf(4)).toBe(50000);
	});

	it("does not let another customer move this customer's funds", async () => {
		const { error } = await transfer({ from: "1", to: "4", amount: 10 }, tokenFor(BOB));
		expect(error!.extensions!.code).toBe("NOT_FOUND");
		expect(db.balanceOf(1)).toBe(50000);
	});

	it("checks ownership before revealing balance or high-value rules", async () => {
		await expectRejected({ from: "4", to: "1", amount: 900000 }, "NOT_FOUND");
	});
});

describe("authentication", () => {
	it("returns UNAUTHENTICATED without a token", async () => {
		const { data, error } = await transfer({ from: "1", to: "2", amount: 10 }, null);
		expect(data).toBeNull();
		expect(error!.extensions!.code).toBe("UNAUTHENTICATED");
		expect(db.findCalls).toHaveLength(0);
	});

	it("returns UNAUTHENTICATED with an invalid token", async () => {
		const { error } = await transfer({ from: "1", to: "2", amount: 10 }, "Bearer forged.token.value");
		expect(error!.extensions!.code).toBe("UNAUTHENTICATED");
		expect(db.findCalls).toHaveLength(0);
	});

	it("returns UNAUTHENTICATED when the token has no userId", async () => {
		const { error } = await transfer({ from: "1", to: "2", amount: 10 }, `Bearer ${sign({}, SECRET)}`);
		expect(error!.extensions!.code).toBe("UNAUTHENTICATED");
		expect(db.findCalls).toHaveLength(0);
	});

	it("rejects calls without a payload when invoked directly", async () => {
		await expect(
			new TransferResolver().transferBetweenAccounts("1", "2", 10, null, null, { req: {}, res: {} } as any)
		).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
	});
});

describe("atomic rollback", () => {
	it.each([
		["locking the accounts", { point: "find" as FailPoint, call: 1 }],
		["debiting the source", { point: "update" as FailPoint, call: 1 }],
		["crediting the destination", { point: "update" as FailPoint, call: 2 }],
		["recording the debit transaction", { point: "save" as FailPoint, call: 1 }],
		["recording the credit transaction", { point: "save" as FailPoint, call: 2 }],
	])("rolls back everything when %s fails", async (_label, failAt) => {
		db.failAt = failAt;

		const { data, error } = await transfer({ from: "1", to: "2", amount: 100 });

		expect(data).toBeNull();
		expect(error!.extensions!.code).toBe("INTERNAL_SERVER_ERROR");
		expect(error!.message).toBe("The transfer could not be completed. No funds were moved.");
		expect(JSON.stringify(error)).not.toMatch(/duplicate|constraint|UQ_|relation/);
		expect(db.balanceOf(1)).toBe(50000);
		expect(db.balanceOf(2)).toBe(50000);
		expect(db.transactions).toHaveLength(0);
		expect(db.rollbacks).toBe(1);
		expect(db.commits).toBe(0);

		const records = auditRecords();
		expect(records).toHaveLength(1);
		expect(records[0]).toMatchObject({ action: "TRANSFER_FAILED", userId: "1", accountId: 1, amount: 100 });
		expect(errorSpy).toHaveBeenCalledWith("transferBetweenAccounts failed: Error");
		expect(JSON.stringify(errorSpy.mock.calls)).not.toMatch(/duplicate|constraint/);
	});

	it("rolls back and reports INTERNAL_SERVER_ERROR for non-Error failures", async () => {
		jest.spyOn(typeorm, "getConnection").mockImplementation(
			() => ({ transaction: () => Promise.reject("connection reset") } as any)
		);
		const { error } = await transfer({ from: "1", to: "2", amount: 100 });
		expect(error!.extensions!.code).toBe("INTERNAL_SERVER_ERROR");
		expect(errorSpy).toHaveBeenCalledWith("transferBetweenAccounts failed: UnknownError");
	});

	it("rolls back when a guardrail fails inside the transaction", async () => {
		await expectRejected({ from: "6", to: "2", amount: 101 }, "BAD_USER_INPUT");
		expect(db.rollbacks).toBe(1);
		expect(db.commits).toBe(0);
	});
});
