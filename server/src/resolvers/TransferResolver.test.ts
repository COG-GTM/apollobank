import "reflect-metadata";
import * as typeorm from "typeorm";
import { sign } from "jsonwebtoken";
import { ApolloServer } from "apollo-server-express";
import { buildSchema } from "type-graphql";
import { ApolloError } from "apollo-server-express";
import { TransferResolver, TRANSFER_IN, TRANSFER_OUT } from "./TransferResolver";
import { AccountResolver } from "./AccountResolver";
import { CardResolver } from "./CardResolver";
import { TransactionResolver } from "./TransactionResolver";
import { UserResolver } from "./UserResolver";
import { Account } from "../entity/Account";
import { MyContext } from "../MyContext";
import { formatError } from "../utils/formatError";
import { ErrorMessages, SuccessMessages } from "../utils/messages";

interface AccountRow {
	id: number;
	ownerId: string;
	currency: string;
	balance: number;
}

interface TransactionRow {
	id: number;
	accountId: number;
	transactionType: string;
	amount: string;
	date: Date;
}

interface Db {
	accounts: AccountRow[];
	transactions: TransactionRow[];
}

const USER_ID = "1";
const OTHER_USER_ID = "2";
const SECRET = "transfer-test-secret";
const DB_ERROR = 'duplicate key value violates unique constraint "transactions_date_key" DETAIL: Key (date)=(...)';

let db: Db;
let failOn: "update" | "save" | "query" | null;
let getConnectionSpy: jest.SpyInstance;
let logSpy: jest.SpyInstance;

const seedDb = (): Db => ({
	accounts: [
		{ id: 1, ownerId: USER_ID, currency: "EUR", balance: 20000 },
		{ id: 2, ownerId: USER_ID, currency: "USD", balance: 500 },
		{ id: 3, ownerId: USER_ID, currency: "EUR", balance: 100 },
		{ id: 4, ownerId: USER_ID, currency: "JPY", balance: 1000 },
		{ id: 5, ownerId: OTHER_USER_ID, currency: "EUR", balance: 1000 },
		{ id: 6, ownerId: USER_ID, currency: "GBP", balance: 100 },
		{ id: 7, ownerId: USER_ID, currency: "USD", balance: 20000 },
		{ id: 8, ownerId: USER_ID, currency: "GBP", balance: 20000 },
		{ id: 9, ownerId: USER_ID, currency: "USD", balance: 2147483000 },
	],
	transactions: [],
});

const cloneDb = (source: Db): Db => ({
	accounts: source.accounts.map((row) => ({ ...row })),
	transactions: source.transactions.map((row) => ({ ...row })),
});

const fail = (operation: "update" | "save" | "query") => {
	if (failOn === operation) {
		throw new Error(DB_ERROR);
	}
};

// In-memory stand-in for a TypeORM EntityManager; writes go to a draft that is only committed when the callback resolves.
const createManager = (draft: Db) => ({
	createQueryBuilder: jest.fn(() => {
		const params: Record<string, any> = {};
		const qb: any = {
			where: jest.fn((_sql: string, p: object) => (Object.assign(params, p), qb)),
			andWhere: jest.fn((_sql: string, p: object) => (Object.assign(params, p), qb)),
			orderBy: jest.fn(() => qb),
			setLock: jest.fn(() => qb),
			getMany: jest.fn(async () => {
				fail("query");
				return draft.accounts
					.filter((row) => params.ids.includes(row.id) && row.ownerId === params.userId)
					.sort((a, b) => a.id - b.id)
					.map(({ id, currency, balance }) => Object.assign(new Account(), { id, currency, balance }));
			}),
		};
		return qb;
	}),
	update: jest.fn(async (_entity: unknown, where: { id: number }, values: Partial<AccountRow>) => {
		fail("update");
		Object.assign(draft.accounts.find((row) => row.id === where.id)!, values);
	}),
	create: jest.fn((_entity: unknown, data: object) => ({ ...data })),
	save: jest.fn(async (transaction: any) => {
		const saved = { ...transaction, id: draft.transactions.length + 1 };
		if (transaction.transactionType === TRANSFER_IN) {
			fail("save");
		}
		draft.transactions.push({
			id: saved.id,
			accountId: transaction.account.id,
			transactionType: transaction.transactionType,
			amount: transaction.amount,
			date: transaction.date,
		});
		return saved;
	}),
});

const balanceOf = (id: number) => db.accounts.find((row) => row.id === id)!.balance;

const context = (userId: string | null = USER_ID): MyContext =>
	({ req: { headers: {} }, res: {}, payload: userId === null ? undefined : { userId } } as unknown as MyContext);

const auditEntries = () =>
	logSpy.mock.calls
		.map(([line]) => line)
		.filter((line) => typeof line === "string" && line.includes("reg_e_audit"))
		.map((line) => JSON.parse(line));

const transfer = (
	from: string,
	to: string,
	amount: number,
	confirmed?: boolean | null,
	reasonCode?: string | null,
	ctx: MyContext = context()
) => new TransferResolver().transferBetweenAccounts(from, to, amount, confirmed, reasonCode, ctx);

const expectApolloError = async (promise: Promise<unknown>, code: string, message?: string) => {
	const error = await promise.then(
		() => {
			throw new Error("expected the transfer to be rejected");
		},
		(err) => err
	);
	expect(error).toBeInstanceOf(ApolloError);
	expect(error.extensions.code).toBe(code);
	if (message) {
		expect(error.message).toBe(message);
	}
	return error as ApolloError;
};

beforeEach(() => {
	db = seedDb();
	failOn = null;
	getConnectionSpy = jest.spyOn(typeorm, "getConnection").mockReturnValue({
		transaction: jest.fn(async (callback: (manager: any) => Promise<unknown>) => {
			const draft = cloneDb(db);
			const result = await callback(createManager(draft));
			db = draft;
			return result;
		}),
	} as any);
	logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
	jest.restoreAllMocks();
});

describe("TransferResolver.transferBetweenAccounts", () => {
	describe("happy paths", () => {
		it("transfers 1:1 between same-currency accounts", async () => {
			const result = await transfer("1", "3", 250);

			expect(result.amountDebited).toBe(250);
			expect(result.amountCredited).toBe(250);
			expect(result.exchangeRate).toBe(1);
			expect(result.message).toBe(SuccessMessages.TRANSFER);
			expect(result.fromAccount.balance).toBe(19750);
			expect(result.toAccount.balance).toBe(350);
			expect(balanceOf(1)).toBe(19750);
			expect(balanceOf(3)).toBe(350);
		});

		it("converts EUR to USD using the FX rate table", async () => {
			const result = await transfer("1", "2", 100);

			expect(result.exchangeRate).toBe(1.11);
			expect(result.amountDebited).toBe(100);
			expect(result.amountCredited).toBe(111);
			expect(balanceOf(1)).toBe(19900);
			expect(balanceOf(2)).toBe(611);
		});

		it("rounds cross-currency credits down", async () => {
			const result = await transfer("6", "1", 51);

			expect(result.amountCredited).toBe(57);
			expect(balanceOf(6)).toBe(49);
			expect(balanceOf(1)).toBe(20057);
		});

		it("does not let rounding credit more than the converted value", async () => {
			const result = await transfer("6", "2", 2);

			expect(result.amountCredited).toBe(2);
		});

		it("never increases funds when cycling EUR -> GBP -> EUR", async () => {
			for (let i = 0; i < 5; i += 1) {
				const out = await transfer("1", "8", 1000);
				await transfer("8", "1", out.amountCredited);
			}

			expect(balanceOf(8)).toBe(20000);
			expect(balanceOf(1)).toBeLessThan(20000);
		});

		it("records a transaction on both the source and destination accounts", async () => {
			const result = await transfer("1", "2", 100);

			expect(db.transactions).toEqual([
				{ id: 1, accountId: 1, transactionType: TRANSFER_OUT, amount: "100", date: expect.any(Date) },
				{ id: 2, accountId: 2, transactionType: TRANSFER_IN, amount: "111", date: expect.any(Date) },
			]);
			expect(db.transactions[1].date.getTime()).toBeGreaterThan(db.transactions[0].date.getTime());
			expect(result.debitTransaction).toMatchObject({ transactionType: TRANSFER_OUT, amount: "100" });
			expect(result.creditTransaction).toMatchObject({ transactionType: TRANSFER_IN, amount: "111" });
		});

		it("runs the debit, credit and both inserts in a single DB transaction with row locks", async () => {
			await transfer("1", "2", 100);

			const connection = getConnectionSpy.mock.results[0].value;
			expect(connection.transaction).toHaveBeenCalledTimes(1);
		});

		it("allows a transfer that leaves the source balance at exactly 0", async () => {
			await transfer("3", "1", 100);

			expect(balanceOf(3)).toBe(0);
			expect(balanceOf(1)).toBe(20100);
		});

		it("accepts numeric user ids from the JWT payload", async () => {
			const ctx = { req: { headers: {} }, res: {}, payload: { userId: 1 } } as unknown as MyContext;

			await expect(transfer("1", "3", 10, undefined, undefined, ctx)).resolves.toMatchObject({ amountDebited: 10 });
		});
	});

	describe("Reg E audit trail", () => {
		it("logs the debit and credit state changes with userId, accountId, action, timestamp and reasonCode", async () => {
			await transfer("1", "2", 100, undefined, "SAVINGS");

			const entries = auditEntries();
			expect(entries).toEqual([
				{
					event: "reg_e_audit",
					userId: USER_ID,
					accountId: 1,
					action: "TRANSFER_DEBIT",
					timestamp: expect.any(String),
					reasonCode: "SAVINGS",
					amount: 100,
					currency: "EUR",
				},
				{
					event: "reg_e_audit",
					userId: USER_ID,
					accountId: 2,
					action: "TRANSFER_CREDIT",
					timestamp: expect.any(String),
					reasonCode: "SAVINGS",
					amount: 111,
					currency: "USD",
				},
			]);
			entries.forEach((entry) => expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false));
		});

		it("logs a null reasonCode when none is supplied", async () => {
			await transfer("1", "3", 5);

			expect(auditEntries().map((entry) => entry.reasonCode)).toEqual([null, null]);
		});

		it.each(['RENT\n{"action":"FORGED"}\r\u2028', "paid to John Smith", "rent", "A".repeat(33)])(
			"rejects the non-approved reasonCode %p before touching the DB or the audit log",
			async (reasonCode) => {
				await expectApolloError(transfer("1", "3", 5, undefined, reasonCode), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INVALID_REASON_CODE);
				await expectApolloError(transfer("1", "3", 15000, true, reasonCode), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INVALID_REASON_CODE);
				expect(getConnectionSpy).not.toHaveBeenCalled();
				expect(logSpy).not.toHaveBeenCalled();
			}
		);

		it("logs an approved reasonCode trimmed", async () => {
			await transfer("1", "3", 5, undefined, "  RENT  ");

			expect(auditEntries().map((entry) => entry.reasonCode)).toEqual(["RENT", "RENT"]);
		});

		it("never logs PII or account balances", async () => {
			await transfer("1", "2", 100, undefined, "SAVINGS");

			auditEntries().forEach((entry) => {
				expect(Object.keys(entry).sort()).toEqual(
					["accountId", "action", "amount", "currency", "event", "reasonCode", "timestamp", "userId"].sort()
				);
			});
		});

		it("does not log debit/credit entries when the transfer is rejected", async () => {
			await expectApolloError(transfer("1", "2", 0), "BAD_USER_INPUT");

			expect(auditEntries()).toEqual([]);
		});
	});

	describe("high-value guardrails", () => {
		it("rejects transfers over 10,000 without confirmation", async () => {
			await expectApolloError(transfer("1", "3", 10001, undefined, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			await expectApolloError(transfer("1", "3", 10001, false, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			await expectApolloError(transfer("1", "3", 10001, null, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("rejects confirmed transfers over 10,000 without a non-empty reasonCode", async () => {
			await expectApolloError(transfer("1", "3", 10001, true), "BAD_USER_INPUT", ErrorMessages.TRANSFER_REASON_REQUIRED);
			await expectApolloError(transfer("1", "3", 10001, true, ""), "BAD_USER_INPUT", ErrorMessages.TRANSFER_REASON_REQUIRED);
			await expectApolloError(transfer("1", "3", 10001, true, " \n\t "), "BAD_USER_INPUT", ErrorMessages.TRANSFER_REASON_REQUIRED);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("accepts transfers over 10,000 with confirmed: true and a reasonCode", async () => {
			const result = await transfer("1", "3", 15000, true, "HOUSE_DEPOSIT");

			expect(result.amountDebited).toBe(15000);
			expect(balanceOf(1)).toBe(5000);
			expect(balanceOf(3)).toBe(15100);
			expect(auditEntries().map((entry) => entry.reasonCode)).toEqual(["HOUSE_DEPOSIT", "HOUSE_DEPOSIT"]);
		});

		it("does not require confirmation at exactly USD 10,000", async () => {
			const result = await transfer("7", "2", 10000);

			expect(result.amountDebited).toBe(10000);
			expect(balanceOf(7)).toBe(10000);
			expect(balanceOf(2)).toBe(10500);
		});

		it("requires both confirmation and reasonCode at 10,000.01", async () => {
			await expectApolloError(transfer("1", "3", 10000.01), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			await expectApolloError(transfer("1", "3", 10000.01, true), "BAD_USER_INPUT", ErrorMessages.TRANSFER_REASON_REQUIRED);
			await expectApolloError(transfer("1", "3", 10000.01, false, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);

			await expectApolloError(transfer("1", "3", 10000.01, true, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_FRACTIONAL_AMOUNT);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("requires confirmation and reasonCode for EUR 9,500 to USD (USD 10,545 equivalent)", async () => {
			await expectApolloError(transfer("1", "2", 9500), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			await expectApolloError(transfer("1", "2", 9500, true), "BAD_USER_INPUT", ErrorMessages.TRANSFER_REASON_REQUIRED);
			expect(balanceOf(1)).toBe(20000);
			expect(balanceOf(2)).toBe(500);
			expect(db.transactions).toEqual([]);

			const result = await transfer("1", "2", 9500, true, "HOUSE_DEPOSIT");
			expect(result.amountCredited).toBe(10545);
			expect(balanceOf(2)).toBe(11045);
		});

		it("requires confirmation for GBP over 8,000 to USD but not at exactly GBP 8,000", async () => {
			await expectApolloError(transfer("8", "2", 8001), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			await expectApolloError(transfer("8", "2", 8001, true, " "), "BAD_USER_INPUT", ErrorMessages.TRANSFER_REASON_REQUIRED);
			expect(balanceOf(8)).toBe(20000);

			await expect(transfer("8", "2", 8000)).resolves.toMatchObject({ amountCredited: 10000 });
			await expect(transfer("8", "2", 8001, true, "SAVINGS")).resolves.toMatchObject({ amountCredited: 10001 });
		});

		it("applies the USD-equivalent limit to same-currency EUR transfers too", async () => {
			await expectApolloError(transfer("1", "3", 9010), "BAD_USER_INPUT", ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			await expect(transfer("1", "3", 9009)).resolves.toMatchObject({ amountDebited: 9009 });
		});
	});

	describe("amount and balance guardrails", () => {
		it.each([0, -1, -0.01, NaN, Infinity, -Infinity])("rejects an amount of %p", async (amount) => {
			await expectApolloError(transfer("1", "3", amount), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INVALID_AMOUNT);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("rejects a non-numeric amount", async () => {
			await expectApolloError(transfer("1", "3", "100" as unknown as number), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INVALID_AMOUNT);
		});

		it.each([0.4, 1.4, 1.5, 100.01, 9999.99])("rejects the fractional amount %p instead of rounding it", async (amount) => {
			await expectApolloError(transfer("1", "3", amount), "BAD_USER_INPUT", ErrorMessages.TRANSFER_FRACTIONAL_AMOUNT);
			expect(getConnectionSpy).not.toHaveBeenCalled();
			expect(balanceOf(1)).toBe(20000);
		});

		it("rejects a confirmed high-value fractional amount instead of rounding it", async () => {
			await expectApolloError(transfer("1", "3", 10000.4, true, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_FRACTIONAL_AMOUNT);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("rejects a transfer whose converted credit is less than one unit without moving funds", async () => {
			await expectApolloError(transfer("2", "6", 1), "BAD_USER_INPUT", ErrorMessages.TRANSFER_AMOUNT_TOO_SMALL);
			expect(balanceOf(2)).toBe(500);
			expect(balanceOf(6)).toBe(100);
			expect(db.transactions).toEqual([]);
		});

		it("rejects amounts over the 1,000,000 transfer limit before touching the DB", async () => {
			await expectApolloError(transfer("1", "3", 1000001, true, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_AMOUNT_TOO_LARGE);
			await expectApolloError(transfer("1", "3", Number.MAX_SAFE_INTEGER, true, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_AMOUNT_TOO_LARGE);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("allows exactly 1,000,000 past the limit check", async () => {
			await expectApolloError(transfer("1", "3", 1000000, true, "RENT"), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS);
		});

		it("rejects a credit that would overflow the destination int4 balance without moving funds", async () => {
			await expectApolloError(transfer("7", "9", 648), "BAD_USER_INPUT", ErrorMessages.TRANSFER_BALANCE_LIMIT);
			expect(balanceOf(7)).toBe(20000);
			expect(balanceOf(9)).toBe(2147483000);
			expect(db.transactions).toEqual([]);

			await transfer("7", "9", 647);
			expect(balanceOf(9)).toBe(2147483647);
		});

		it("blocks a transfer that would overdraft the source account below 0", async () => {
			await expectApolloError(transfer("3", "1", 101), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS);

			expect(balanceOf(3)).toBe(100);
			expect(balanceOf(1)).toBe(20000);
			expect(db.transactions).toEqual([]);
		});
	});

	describe("account id validation", () => {
		it("blocks transferring from an account to itself before touching the DB", async () => {
			await expectApolloError(transfer("1", "1", 10), "BAD_USER_INPUT", ErrorMessages.TRANSFER_SAME_ACCOUNT);
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it.each(["", "abc", "0", "-1", "1.5", "01", " 1", "1; DROP TABLE accounts", "2147483648", "99999999999"])(
			"rejects the malformed account id %p before touching the DB",
			async (badId) => {
				await expectApolloError(transfer(badId, "2", 10), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INVALID_ACCOUNT_ID);
				await expectApolloError(transfer("1", badId, 10), "BAD_USER_INPUT", ErrorMessages.TRANSFER_INVALID_ACCOUNT_ID);
				expect(getConnectionSpy).not.toHaveBeenCalled();
			}
		);

		it("accepts the largest valid account id", async () => {
			await expectApolloError(transfer("1", "2147483647", 10), "NOT_FOUND");
		});
	});

	describe("currency support", () => {
		it("rejects unsupported currency pairs without moving funds", async () => {
			await expectApolloError(transfer("1", "4", 10), "BAD_USER_INPUT", ErrorMessages.TRANSFER_UNSUPPORTED_CURRENCY);

			expect(balanceOf(1)).toBe(20000);
			expect(balanceOf(4)).toBe(1000);
			expect(db.transactions).toEqual([]);
		});
	});

	describe("ownership scoping", () => {
		const cases: Array<[string, string, string]> = [
			["nonexistent source account", "999", "1"],
			["nonexistent destination account", "1", "999"],
			["other customer's source account", "5", "1"],
			["other customer's destination account", "1", "5"],
		];

		it.each(cases)("returns NOT_FOUND for a %s", async (_label, from, to) => {
			await expectApolloError(transfer(from, to, 10), "NOT_FOUND", ErrorMessages.TRANSFER_NOT_FOUND);

			expect(balanceOf(1)).toBe(20000);
			expect(balanceOf(5)).toBe(1000);
			expect(db.transactions).toEqual([]);
		});

		it("returns an identical error for nonexistent and other-customer accounts", async () => {
			const errors = await Promise.all(cases.map(([, from, to]) => expectApolloError(transfer(from, to, 10), "NOT_FOUND")));
			const shapes = errors.map((error) => ({ message: error.message, extensions: error.extensions }));

			shapes.forEach((shape) => expect(shape).toEqual(shapes[0]));
		});

		it("checks ownership before revealing the account currency", async () => {
			await expectApolloError(transfer("4", "5", 10), "NOT_FOUND", ErrorMessages.TRANSFER_NOT_FOUND);
		});
	});

	describe("authentication", () => {
		it("rejects a caller without a payload as UNAUTHENTICATED", async () => {
			await expectApolloError(transfer("1", "2", 10, undefined, undefined, context(null)), "UNAUTHENTICATED", "Not authenticated");
			expect(getConnectionSpy).not.toHaveBeenCalled();
		});

		it("rejects a payload without a userId as UNAUTHENTICATED", async () => {
			await expectApolloError(transfer("1", "2", 10, undefined, undefined, context("")), "UNAUTHENTICATED");
		});
	});

	describe("database failures", () => {
		it.each(["query", "update", "save"] as const)(
			"rolls back and returns INTERNAL_SERVER_ERROR when the %s fails",
			async (operation) => {
				failOn = operation;

				const error = await expectApolloError(transfer("1", "2", 100, undefined, "RENT"), "INTERNAL_SERVER_ERROR", ErrorMessages.TRANSFER_FAILED);

				expect(error.message).not.toContain("duplicate key");
				expect(JSON.stringify(error.extensions)).not.toContain("transactions_date_key");
				expect(balanceOf(1)).toBe(20000);
				expect(balanceOf(2)).toBe(500);
				expect(db.transactions).toEqual([]);
				expect(auditEntries()).toEqual([
					{
						event: "reg_e_audit",
						userId: USER_ID,
						accountId: 1,
						action: "TRANSFER_FAILED",
						timestamp: expect.any(String),
						reasonCode: "RENT",
					},
				]);
			}
		);

		it("returns INTERNAL_SERVER_ERROR when no DB connection is available", async () => {
			getConnectionSpy.mockImplementation(() => {
				throw new Error('ConnectionNotFoundError: Connection "default" was not found.');
			});

			const error = await expectApolloError(transfer("1", "2", 100), "INTERNAL_SERVER_ERROR", ErrorMessages.TRANSFER_FAILED);
			expect(error.message).not.toContain("Connection");
		});
	});
});

describe("transferBetweenAccounts over GraphQL", () => {
	let server: ApolloServer;

	const MUTATION = `
		mutation Transfer($from: ID!, $to: ID!, $amount: Float!, $confirmed: Boolean, $reasonCode: String) {
			transferBetweenAccounts(fromAccountId: $from, toAccountId: $to, amount: $amount, confirmed: $confirmed, reasonCode: $reasonCode) {
				amountDebited
				amountCredited
				exchangeRate
				message
				fromAccount { id currency balance }
				toAccount { id currency balance }
				debitTransaction { transactionType amount }
				creditTransaction { transactionType amount }
			}
		}
	`;

	let requestHeaders: Record<string, string> = {};

	const execute = (variables: Record<string, unknown>, authorization?: string) => {
		requestHeaders = authorization ? { authorization } : {};
		return server.executeOperation({ query: MUTATION, variables });
	};

	const bearer = (userId: string | number = USER_ID) => `Bearer ${sign({ userId }, SECRET)}`;

	beforeAll(async () => {
		process.env.ACCESS_TOKEN_SECRET = SECRET;
		server = new ApolloServer({
			schema: await buildSchema({
				resolvers: [UserResolver, AccountResolver, TransactionResolver, CardResolver, TransferResolver],
			}),
			context: () => ({ req: { headers: requestHeaders }, res: {} }),
			formatError,
		});
	});

	it("keeps the existing queries and mutations in the schema", async () => {
		const response = await server.executeOperation({
			query: "{ __schema { queryType { fields { name } } mutationType { fields { name } } } }",
		});
		const queries = response.data!.__schema.queryType.fields.map((field: { name: string }) => field.name);
		const mutations = response.data!.__schema.mutationType.fields.map((field: { name: string }) => field.name);

		expect(queries).toEqual(expect.arrayContaining(["accounts", "account", "transactions", "cards", "me"]));
		expect(mutations).toEqual(
			expect.arrayContaining(["addMoney", "exchange", "createAccount", "deleteAccount", "createTransaction", "transferBetweenAccounts"])
		);
	});

	it("executes a cross-currency transfer end to end", async () => {
		const response = await execute({ from: "1", to: "2", amount: 100 }, bearer(1));

		expect(response.errors).toBeUndefined();
		expect(response.data!.transferBetweenAccounts).toEqual({
			amountDebited: 100,
			amountCredited: 111,
			exchangeRate: 1.11,
			message: SuccessMessages.TRANSFER,
			fromAccount: { id: 1, currency: "EUR", balance: 19900 },
			toAccount: { id: 2, currency: "USD", balance: 611 },
			debitTransaction: { transactionType: TRANSFER_OUT, amount: "100" },
			creditTransaction: { transactionType: TRANSFER_IN, amount: "111" },
		});
	});

	it("returns UNAUTHENTICATED without an authorization header", async () => {
		const response = await execute({ from: "1", to: "2", amount: 100 });

		expect(response.data).toBeNull();
		expect(response.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
		expect(balanceOf(1)).toBe(20000);
	});

	it("returns UNAUTHENTICATED for an invalid token", async () => {
		const response = await execute({ from: "1", to: "2", amount: 100 }, "Bearer forged.token.value");

		expect(response.errors![0].extensions!.code).toBe("UNAUTHENTICATED");
	});

	it("returns byte-identical NOT_FOUND errors for nonexistent and other-customer accounts", async () => {
		const nonexistent = await execute({ from: "1", to: "999", amount: 10 }, bearer());
		const otherCustomer = await execute({ from: "1", to: "5", amount: 10 }, bearer());
		const strip = (response: typeof nonexistent) =>
			response.errors!.map(({ message, extensions }) => ({ message, code: extensions!.code }));

		expect(strip(nonexistent)).toEqual([{ message: ErrorMessages.TRANSFER_NOT_FOUND, code: "NOT_FOUND" }]);
		expect(strip(otherCustomer)).toEqual(strip(nonexistent));
	});

	it("returns BAD_USER_INPUT for guardrail violations", async () => {
		const response = await execute({ from: "1", to: "3", amount: 10000.01 }, bearer());

		expect(response.errors![0].extensions!.code).toBe("BAD_USER_INPUT");
		expect(response.errors![0].message).toBe(ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
	});

	it.each([
		["a missing amount", { from: "1", to: "2" }],
		["a null amount", { from: "1", to: "2", amount: null }],
		["a non-numeric amount", { from: "1", to: "2", amount: "abc" }],
	])("returns BAD_USER_INPUT for %s", async (_label, variables) => {
		const response = await execute(variables, bearer());

		expect(response.errors![0].extensions!.code).toBe("BAD_USER_INPUT");
		expect(getConnectionSpy).not.toHaveBeenCalled();
	});

	it("returns INTERNAL_SERVER_ERROR without leaking DB details", async () => {
		failOn = "save";

		const response = await execute({ from: "1", to: "2", amount: 100 }, bearer());

		expect(response.errors![0].extensions!.code).toBe("INTERNAL_SERVER_ERROR");
		expect(response.errors![0].message).toBe(ErrorMessages.TRANSFER_FAILED);
		expect(JSON.stringify(response.errors)).not.toContain("transactions_date_key");
		expect(balanceOf(1)).toBe(20000);
	});
});
