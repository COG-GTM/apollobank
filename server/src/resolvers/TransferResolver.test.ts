import * as typeorm from "typeorm";
import { buildSchema } from "type-graphql";
import { graphql, GraphQLSchema } from "graphql";
import { sign } from "jsonwebtoken";
import { TransferResolver, MAX_TRANSFER_AMOUNT } from "./TransferResolver";
import { UserResolver } from "./UserResolver";
import { AccountResolver } from "./AccountResolver";
import { TransactionResolver } from "./TransactionResolver";
import { CardResolver } from "./CardResolver";
import { Account } from "../entity/Account";
import { User } from "../entity/User";
import { MyContext } from "../MyContext";
import { ErrorMessages, SuccessMessages } from "../utils/messages";

const SENDER_IBAN = "GB11 AP0L 1111 1111 1111 11";
const RECIPIENT_IBAN = "GB22 AP0L 2222 2222 2222 22";

const sender = { id: 1, email: "sender@example.com", firstName: "Sam" } as User;
const recipientOwner = { id: 2, email: "recipient@example.com", firstName: "Rae" } as User;

const makeAccount = (overrides: Partial<Account>): Account =>
	({ id: 10, currency: "GBP", balance: 1000, iban: SENDER_IBAN, ...overrides } as Account);

const context = (userId = "1"): MyContext => ({ payload: { userId } } as MyContext);

const PII_VALUES = [
	sender.email,
	sender.firstName,
	recipientOwner.email,
	recipientOwner.firstName,
	SENDER_IBAN,
	RECIPIENT_IBAN,
];

interface LogEntry {
	level: string;
	event: string;
	[key: string]: unknown;
}

describe("TransferResolver.transfer", () => {
	let resolver: TransferResolver;
	let writeSpy: jest.SpyInstance;
	let senderAccount: Account;
	let recipientAccount: Account;
	let accountFindOne: jest.SpyInstance;
	let debitExecute: jest.Mock;
	let increment: jest.Mock;
	let managerFindOne: jest.Mock;
	let queryBuilder: Record<string, jest.Mock>;

	const entries = (): LogEntry[] =>
		writeSpy.mock.calls.map((call) => JSON.parse(call[0] as string) as LogEntry);
	const infoLogs = () => entries().filter((e) => e.level === "INFO");
	const auditLogs = () => entries().filter((e) => e.level === "AUDIT");

	beforeEach(() => {
		resolver = new TransferResolver();
		writeSpy = jest.spyOn(process.stdout, "write").mockImplementation(() => true);
		senderAccount = makeAccount({ id: 10, balance: 1000, iban: SENDER_IBAN });
		recipientAccount = makeAccount({
			id: 20,
			balance: 500,
			iban: RECIPIENT_IBAN,
			owner: recipientOwner,
		});

		jest.spyOn(User, "findOne").mockResolvedValue(sender);
		accountFindOne = jest.spyOn(Account, "findOne").mockImplementation((async (arg: any) => {
			if (arg.where.owner) {
				return arg.where.currency === senderAccount.currency ? senderAccount : undefined;
			}
			return arg.where.iban === RECIPIENT_IBAN && arg.where.currency === "GBP"
				? recipientAccount
				: undefined;
		}) as any);

		debitExecute = jest.fn().mockResolvedValue({ affected: 1 });
		increment = jest.fn().mockResolvedValue({ affected: 1 });
		queryBuilder = {
			update: jest.fn(),
			set: jest.fn(),
			where: jest.fn(),
			execute: debitExecute,
		};
		queryBuilder.update.mockReturnValue(queryBuilder);
		queryBuilder.set.mockReturnValue(queryBuilder);
		queryBuilder.where.mockReturnValue(queryBuilder);
		managerFindOne = jest
			.fn()
			.mockImplementation(async () => ({ ...senderAccount, balance: senderAccount.balance - 100 }));
		const manager = { createQueryBuilder: () => queryBuilder, increment, findOne: managerFindOne };
		jest.spyOn(typeorm, "getConnection").mockReturnValue({
			transaction: async (work: (m: any) => Promise<unknown>) => work(manager),
		} as any);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("SUCCESS", () => {
		it("moves the money, returns the updated account and writes one INFO log", async () => {
			const response = await resolver.transfer("GBP", RECIPIENT_IBAN, 100, context());

			expect(response).toEqual({
				account: { ...senderAccount, balance: 900 },
				message: SuccessMessages.TRANSFER,
			});
			expect(queryBuilder.update).toHaveBeenCalledWith(Account);
			expect(queryBuilder.where).toHaveBeenCalledWith("id = :id AND balance >= :amount", {
				id: 10,
				amount: 100,
			});
			expect(increment).toHaveBeenCalledWith(Account, { id: 20 }, "balance", 100);
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0]).toMatchObject({
				event: "transfer_attempt",
				sender: "1",
				senderAccountId: 10,
				recipient: "****2222",
				amount: 100,
				currency: "GBP",
				outcome: "SUCCESS",
			});
		});

		it("writes Reg E audit records for the debit and the credit", async () => {
			await resolver.transfer("GBP", RECIPIENT_IBAN, 100, context());

			const audits = auditLogs();
			expect(audits).toHaveLength(2);
			expect(audits[0]).toMatchObject({
				userId: "1",
				accountId: 10,
				action: "TRANSFER_DEBIT",
				amount: 100,
				currency: "GBP",
				reasonCode: "SUCCESS",
			});
			expect(audits[1]).toMatchObject({
				userId: "2",
				accountId: 20,
				action: "TRANSFER_CREDIT",
				amount: 100,
				currency: "GBP",
				reasonCode: "SUCCESS",
			});
		});

		it("allows a transfer of exactly the limit and of the whole balance", async () => {
			senderAccount.balance = MAX_TRANSFER_AMOUNT;

			await expect(
				resolver.transfer("GBP", RECIPIENT_IBAN, MAX_TRANSFER_AMOUNT, context())
			).resolves.toMatchObject({ message: SuccessMessages.TRANSFER });
			expect(infoLogs()[0].outcome).toBe("SUCCESS");
		});

		it("finds the recipient when the entered IBAN has surrounding spaces and logs it masked", async () => {
			await resolver.transfer("GBP", `  ${RECIPIENT_IBAN} `, 100, context());

			expect(infoLogs()[0]).toMatchObject({ recipient: "****2222", outcome: "SUCCESS" });
		});

		it("logs a null recipient user id when the recipient account has no loaded owner", async () => {
			recipientAccount.owner = undefined as unknown as User;

			await resolver.transfer("GBP", RECIPIENT_IBAN, 100, context());

			expect(auditLogs()[1]).toMatchObject({ userId: null, action: "TRANSFER_CREDIT" });
		});
	});

	describe("INSUFFICIENT_FUNDS", () => {
		it("rejects an overdraft with a clear error, moves no money and logs the outcome", async () => {
			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 1001, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS
			);

			expect(debitExecute).not.toHaveBeenCalled();
			expect(increment).not.toHaveBeenCalled();
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0]).toMatchObject({
				sender: "1",
				senderAccountId: 10,
				recipient: "****2222",
				amount: 1001,
				outcome: "INSUFFICIENT_FUNDS",
				reasonCode: "INSUFFICIENT_FUNDS",
			});
		});

		it("rejects when a concurrent transfer drained the balance before the debit", async () => {
			debitExecute.mockResolvedValue({ affected: 0 });

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS
			);

			expect(increment).not.toHaveBeenCalled();
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0].outcome).toBe("INSUFFICIENT_FUNDS");
			expect(auditLogs().map((a) => a.action)).toEqual(["TRANSFER_REJECTED"]);
		});
	});

	describe("RECIPIENT_NOT_FOUND", () => {
		it("rejects an unknown IBAN with a clear error and logs the last 4 characters of the recipient", async () => {
			await expect(
				resolver.transfer("GBP", "GB99 AP0L 0000 0000 0000 00", 100, context())
			).rejects.toThrow(ErrorMessages.TRANSFER_RECIPIENT);

			expect(debitExecute).not.toHaveBeenCalled();
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0]).toMatchObject({
				recipient: "****0000",
				amount: 100,
				outcome: "RECIPIENT_NOT_FOUND",
			});
		});

		it("fully masks a recipient of 4 characters or fewer", async () => {
			await expect(resolver.transfer("GBP", " ab\ncd ", 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_RECIPIENT
			);

			expect(infoLogs()[0]).toMatchObject({ recipient: "****", outcome: "RECIPIENT_NOT_FOUND" });
		});

		it("rejects a recipient that has no account in the sender's currency", async () => {
			senderAccount.currency = "EUR";

			await expect(resolver.transfer("EUR", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_RECIPIENT
			);
			expect(infoLogs()[0].outcome).toBe("RECIPIENT_NOT_FOUND");
		});
	});

	describe("recipient sanitization", () => {
		it("strips newlines and control characters so the recipient cannot forge log lines", async () => {
			const forged = `${RECIPIENT_IBAN}\n{"level":"INFO","event":"transfer_attempt","outcome":"SUCCESS"}\r\u0000\u001b[2K\u2028`;

			await expect(resolver.transfer("GBP", forged, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_RECIPIENT
			);

			expect(writeSpy.mock.calls.every((call) => (call[0] as string).split("\n").length === 2)).toBe(
				true
			);
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0]).toMatchObject({ recipient: "****}[2K", outcome: "RECIPIENT_NOT_FOUND" });
			expect(writeSpy.mock.calls.map((call) => call[0] as string).join("")).not.toContain(
				'"outcome":"SUCCESS"'
			);
		});
	});

	describe("multiple failed attempts", () => {
		it("writes its own INFO log for each failed attempt in a row", async () => {
			await expect(resolver.transfer("GBP", "GB00 WRONG", 100, context())).rejects.toThrow();
			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 5000, context())).rejects.toThrow();
			await expect(resolver.transfer("GBP", "GB00 WRONG AGAIN", 50, context())).rejects.toThrow();

			expect(infoLogs().map((e) => [e.recipient, e.amount, e.outcome])).toEqual([
				["****RONG", 100, "RECIPIENT_NOT_FOUND"],
				["****2222", 5000, "INSUFFICIENT_FUNDS"],
				["****GAIN", 50, "RECIPIENT_NOT_FOUND"],
			]);
			expect(auditLogs()).toHaveLength(3);
		});
	});

	describe("GraphQL error codes", () => {
		it.each([
			["a zero amount", "GBP", RECIPIENT_IBAN, 0, "BAD_USER_INPUT"],
			["an amount of 10000.01", "GBP", RECIPIENT_IBAN, MAX_TRANSFER_AMOUNT + 0.01, "BAD_USER_INPUT"],
			["insufficient funds", "GBP", RECIPIENT_IBAN, 5000, "BAD_USER_INPUT"],
			["an unknown recipient", "GBP", "GB00 UNKNOWN", 100, "NOT_FOUND"],
			["no sender account in that currency", "USD", RECIPIENT_IBAN, 100, "NOT_FOUND"],
		])("tags %s with %s", async (_label, currency, recipient, amount, code) => {
			await expect(resolver.transfer(currency, recipient, amount, context())).rejects.toMatchObject({
				extensions: { code },
			});
		});

		it("tags an unexpected failure with INTERNAL_SERVER_ERROR", async () => {
			increment.mockRejectedValue(new Error("connection reset"));

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toMatchObject({
				message: ErrorMessages.TRANSFER,
				extensions: { code: "INTERNAL_SERVER_ERROR" },
			});
		});

		it("tags a missing auth payload with UNAUTHENTICATED", async () => {
			await expect(
				resolver.transfer("GBP", RECIPIENT_IBAN, 100, { payload: undefined } as MyContext)
			).rejects.toMatchObject({ message: "Not authenticated", extensions: { code: "UNAUTHENTICATED" } });
			expect(writeSpy).not.toHaveBeenCalled();
		});
	});

	describe("guardrails", () => {
		it.each([
			[0, ErrorMessages.TRANSFER_INVALID_AMOUNT, "INVALID_AMOUNT"],
			[-50, ErrorMessages.TRANSFER_INVALID_AMOUNT, "INVALID_AMOUNT"],
			[10.5, ErrorMessages.TRANSFER_INVALID_AMOUNT, "INVALID_AMOUNT"],
			[NaN, ErrorMessages.TRANSFER_INVALID_AMOUNT, "INVALID_AMOUNT"],
			[MAX_TRANSFER_AMOUNT + 0.01, ErrorMessages.TRANSFER_OVER_LIMIT, "AMOUNT_OVER_LIMIT"],
			[MAX_TRANSFER_AMOUNT + 1, ErrorMessages.TRANSFER_OVER_LIMIT, "AMOUNT_OVER_LIMIT"],
			[250000, ErrorMessages.TRANSFER_OVER_LIMIT, "AMOUNT_OVER_LIMIT"],
		])("rejects an amount of %p with a clear error", async (amount, message, reasonCode) => {
			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, amount, context())).rejects.toThrow(
				message
			);

			expect(accountFindOne).not.toHaveBeenCalled();
			expect(debitExecute).not.toHaveBeenCalled();
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0]).toMatchObject({ outcome: "REJECTED", reasonCode, senderAccountId: null });
			expect(auditLogs()[0]).toMatchObject({
				userId: "1",
				accountId: null,
				action: "TRANSFER_REJECTED",
				reasonCode,
			});
		});

		it("rejects a transfer when the user has no account in that currency", async () => {
			await expect(resolver.transfer("USD", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_SENDER_ACCOUNT
			);
			expect(infoLogs()[0]).toMatchObject({
				outcome: "REJECTED",
				reasonCode: "SENDER_ACCOUNT_NOT_FOUND",
			});
		});

		it("rejects a transfer when the user no longer exists", async () => {
			(User.findOne as jest.Mock).mockResolvedValue(undefined);

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_SENDER_ACCOUNT
			);
			expect(infoLogs()[0].reasonCode).toBe("SENDER_ACCOUNT_NOT_FOUND");
		});

		it("rejects a transfer to the sender's own account", async () => {
			recipientAccount.id = senderAccount.id;

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_SAME_ACCOUNT
			);
			expect(debitExecute).not.toHaveBeenCalled();
			expect(infoLogs()[0]).toMatchObject({ outcome: "REJECTED", reasonCode: "SAME_ACCOUNT" });
		});

		it("throws when there is no authenticated payload, before any lookup", async () => {
			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, {} as MyContext)).rejects.toThrow(
				"Not authenticated"
			);
			expect(writeSpy).not.toHaveBeenCalled();
		});
	});

	describe("no silent failures", () => {
		it("logs and surfaces a database failure with the generic transfer error", async () => {
			increment.mockRejectedValue(new Error("connection reset"));

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER
			);

			expect(entries().find((e) => e.level === "ERROR")).toMatchObject({
				event: "transfer_error",
				userId: "1",
				accountId: 10,
				error: "connection reset",
			});
			expect(infoLogs()).toHaveLength(1);
			expect(infoLogs()[0]).toMatchObject({ outcome: "FAILED", reasonCode: "INTERNAL_ERROR" });
			expect(auditLogs()).toEqual([
				expect.objectContaining({ action: "TRANSFER_REJECTED", reasonCode: "INTERNAL_ERROR" }),
			]);
		});

		it("logs a non-Error failure as text", async () => {
			jest.spyOn(User, "findOne").mockRejectedValue("db down");

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER
			);
			expect(entries().find((e) => e.level === "ERROR")).toMatchObject({ error: "db down" });
		});

		it("rolls back and fails loudly if the sender account cannot be reloaded inside the transfer", async () => {
			managerFindOne.mockResolvedValue(undefined);

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER
			);
			expect(entries().find((e) => e.level === "ERROR")).toMatchObject({
				error: "Sender account disappeared during the transfer",
			});
			expect(auditLogs().map((e) => e.action)).toEqual(["TRANSFER_REJECTED"]);
		});

		it("rolls back the debit when the recipient account is closed before the credit", async () => {
			increment.mockResolvedValue({ affected: 0 });

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_RECIPIENT
			);
			expect(managerFindOne).not.toHaveBeenCalled();
			expect(infoLogs()).toEqual([
				expect.objectContaining({ outcome: "RECIPIENT_NOT_FOUND", reasonCode: "RECIPIENT_NOT_FOUND" }),
			]);
			expect(auditLogs().map((e) => e.action)).toEqual(["TRANSFER_REJECTED"]);
		});

		it("checks funds before looking up the recipient so unfunded callers can not probe IBANs", async () => {
			await expect(resolver.transfer("GBP", "GB00 UNKNOWN", 5000, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS
			);
			expect(accountFindOne).toHaveBeenCalledTimes(1);
			expect(infoLogs()[0].outcome).toBe("INSUFFICIENT_FUNDS");
		});

		it("keeps the customer's result when a log line cannot be written and reports it on stderr", async () => {
			writeSpy.mockImplementation(() => {
				throw new Error("stdout closed");
			});
			const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);

			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 100, context())).resolves.toMatchObject({
				message: SuccessMessages.TRANSFER,
			});
			await expect(resolver.transfer("GBP", "GB00 WRONG", 100, context())).rejects.toThrow(
				ErrorMessages.TRANSFER_RECIPIENT
			);
			expect(errorSpy).toHaveBeenCalledWith(
				"Failed to write INFO log for transfer_attempt:",
				expect.any(Error)
			);
		});
	});

	describe("audit trail", () => {
		it("carries exactly userId, accountId, action, amount, currency, timestamp and reasonCode with no PII", async () => {
			await resolver.transfer("GBP", RECIPIENT_IBAN, 100, context());
			await expect(resolver.transfer("GBP", "GB00 WRONG", 100, context())).rejects.toThrow();

			const audits = auditLogs();
			expect(audits).toHaveLength(3);
			for (const audit of audits) {
				expect(Object.keys(audit).sort()).toEqual(
					[
						"accountId",
						"action",
						"amount",
						"currency",
						"event",
						"level",
						"reasonCode",
						"timestamp",
						"userId",
					].sort()
				);
				expect(typeof audit.timestamp).toBe("string");
				expect(audit).toMatchObject({ amount: 100, currency: "GBP" });
				const serialized = JSON.stringify(audit);
				for (const pii of PII_VALUES) {
					expect(serialized).not.toContain(pii);
				}
			}
		});

		it("never writes a full IBAN to any log line", async () => {
			await resolver.transfer("GBP", RECIPIENT_IBAN, 100, context());
			await expect(resolver.transfer("GBP", "GB99 AP0L 0000 0000 0000 00", 100, context())).rejects.toThrow();
			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 5000, context())).rejects.toThrow();

			const output = writeSpy.mock.calls.map((call) => call[0] as string).join("");
			for (const iban of [RECIPIENT_IBAN, SENDER_IBAN, "GB99 AP0L 0000 0000 0000 00"]) {
				expect(output).not.toContain(iban);
				expect(output).not.toContain(iban.replace(/\s/g, ""));
			}
		});

		it("records amount and currency on rejected audit records", async () => {
			await expect(resolver.transfer("GBP", RECIPIENT_IBAN, 5000, context())).rejects.toThrow();

			expect(auditLogs()).toEqual([
				expect.objectContaining({
					action: "TRANSFER_REJECTED",
					amount: 5000,
					currency: "GBP",
					reasonCode: "INSUFFICIENT_FUNDS",
				}),
			]);
		});

		it("keeps the attempt log free of names, emails and the sender IBAN", async () => {
			await resolver.transfer("GBP", RECIPIENT_IBAN, 100, context());

			const serialized = JSON.stringify(infoLogs()[0]);
			for (const pii of [sender.email, sender.firstName, recipientOwner.email, SENDER_IBAN]) {
				expect(serialized).not.toContain(pii);
			}
		});
	});
});

describe("GraphQL schema", () => {
	let schema: GraphQLSchema;

	beforeAll(async () => {
		process.env.ACCESS_TOKEN_SECRET = "unit-test-access-secret";
		schema = await buildSchema({
			resolvers: [UserResolver, AccountResolver, TransactionResolver, CardResolver, TransferResolver],
		});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("adds the transfer mutation and keeps every existing query and mutation", () => {
		const mutations = Object.keys(schema.getMutationType()!.getFields());
		const queries = Object.keys(schema.getQueryType()!.getFields());

		expect(mutations).toEqual(
			expect.arrayContaining([
				"transfer",
				"addMoney",
				"exchange",
				"createAccount",
				"deleteAccount",
				"createTransaction",
			])
		);
		expect(queries).toEqual(expect.arrayContaining(["accounts", "account", "transactions", "me"]));
		expect(schema.getMutationType()!.getFields().transfer.args.map((a) => a.name).sort()).toEqual([
			"amount",
			"fromCurrency",
			"recipient",
		]);
	});

	it("rejects an unauthenticated transfer with the existing auth error and writes no attempt log", async () => {
		const writeSpy = jest.spyOn(process.stdout, "write").mockImplementation(() => true);
		jest.spyOn(console, "log").mockImplementation(() => undefined);

		const result = await graphql({
			schema,
			source: `mutation { transfer(fromCurrency: "GBP", recipient: "x", amount: 1) { message } }`,
			contextValue: { req: { headers: {} } },
		});

		expect(result.errors![0].message).toBe("Not authenticated");
		expect(result.errors![0].extensions).toMatchObject({ code: "UNAUTHENTICATED" });
		expect(writeSpy).not.toHaveBeenCalled();
	});

	it("returns the customer-facing error message through GraphQL for a rejected transfer", async () => {
		const writeSpy = jest.spyOn(process.stdout, "write").mockImplementation(() => true);
		const token = sign({ userId: "1" }, process.env.ACCESS_TOKEN_SECRET!);

		const result = await graphql({
			schema,
			source: `mutation { transfer(fromCurrency: "GBP", recipient: "x", amount: 20000) { message } }`,
			contextValue: { req: { headers: { authorization: `Bearer ${token}` } } },
		});

		expect(result.errors![0].message).toBe(ErrorMessages.TRANSFER_OVER_LIMIT);
		expect(result.errors![0].extensions).toMatchObject({ code: "BAD_USER_INPUT" });
		expect(writeSpy).toHaveBeenCalledTimes(2);
	});
});
