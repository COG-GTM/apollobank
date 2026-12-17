import "reflect-metadata";
import { formatError, graphql, GraphQLSchema } from "graphql";
import { buildSchema } from "type-graphql";
import { sign } from "jsonwebtoken";
import { TransactionResolver } from "./TransactionResolver";
import { Transaction } from "../entity/Transaction";
import { Account } from "../entity/Account";
import { ErrorMessages } from "../utils/messages";

const TEST_ACCESS_TOKEN_SECRET = "test-access-token-secret";

const TRANSACTION_QUERY = `
	query Transaction($id: ID!) {
		transaction(id: $id) {
			id
			amount
			transactionType
			date
		}
	}
`;

interface StoredTransaction {
	id: number;
	ownerId: number;
	transactionType: string;
	amount: string;
	date: Date;
}

const OWN_TRANSACTION: StoredTransaction = {
	id: 101,
	ownerId: 1,
	transactionType: "deposit",
	amount: "250",
	date: new Date("2026-11-01T10:00:00.000Z"),
};

const OTHER_CUSTOMER_TRANSACTION: StoredTransaction = {
	id: 202,
	ownerId: 2,
	transactionType: "withdrawal",
	amount: "75",
	date: new Date("2026-11-02T10:00:00.000Z"),
};

const store: StoredTransaction[] = [OWN_TRANSACTION, OTHER_CUSTOMER_TRANSACTION];

let schema: GraphQLSchema;
let queryBuilder: {
	innerJoin: jest.Mock;
	where: jest.Mock;
	andWhere: jest.Mock;
	getOne: jest.Mock;
};
let whereParams: { transactionId?: number; userId?: number };

const authHeader = (userId: number) =>
	`Bearer ${sign({ userId }, TEST_ACCESS_TOKEN_SECRET, { expiresIn: "15m" })}`;

const runQuery = (variables: Record<string, unknown>, authorization?: string) =>
	graphql({
		schema,
		source: TRANSACTION_QUERY,
		variableValues: variables,
		contextValue: { req: { headers: authorization ? { authorization } : {} }, res: {} },
	});

beforeAll(async () => {
	process.env.ACCESS_TOKEN_SECRET = TEST_ACCESS_TOKEN_SECRET;
	schema = await buildSchema({ resolvers: [TransactionResolver], validate: false });
});

beforeEach(() => {
	whereParams = {};
	queryBuilder = {
		innerJoin: jest.fn().mockReturnThis(),
		where: jest.fn((_sql: string, params: { transactionId: number }) => {
			whereParams.transactionId = params.transactionId;
			return queryBuilder;
		}),
		andWhere: jest.fn((_sql: string, params: { userId: number }) => {
			whereParams.userId = params.userId;
			return queryBuilder;
		}),
		getOne: jest.fn(async () => {
			const match = store.find(
				(t) => t.id === whereParams.transactionId && t.ownerId === whereParams.userId
			);
			if (!match) {
				return undefined;
			}
			return Object.assign(new Transaction(), {
				id: match.id,
				transactionType: match.transactionType,
				amount: match.amount,
				date: match.date,
			});
		}),
	};
	jest.spyOn(Transaction, "createQueryBuilder").mockReturnValue(queryBuilder as any);
	jest.spyOn(console, "log").mockImplementation(() => undefined);
	jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
	jest.restoreAllMocks();
});

describe("TransactionResolver.transaction query", () => {
	describe("happy path", () => {
		it("returns the transaction when it belongs to the signed-in customer's account", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, authorization);

			// Assert
			expect(result.errors).toBeUndefined();
			expect(result.data).toEqual({
				transaction: {
					id: OWN_TRANSACTION.id,
					amount: OWN_TRANSACTION.amount,
					transactionType: OWN_TRANSACTION.transactionType,
					date: OWN_TRANSACTION.date.toISOString(),
				},
			});
		});

		it("scopes the lookup to the signed-in customer's own accounts", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			await runQuery({ id: String(OWN_TRANSACTION.id) }, authorization);

			// Assert
			expect(Transaction.createQueryBuilder).toHaveBeenCalledWith("transaction");
			expect(queryBuilder.innerJoin).toHaveBeenCalledWith("transaction.account", "account");
			expect(queryBuilder.innerJoin).toHaveBeenCalledWith("account.owner", "owner");
			expect(queryBuilder.where).toHaveBeenCalledWith("transaction.id = :transactionId", {
				transactionId: OWN_TRANSACTION.id,
			});
			expect(queryBuilder.andWhere).toHaveBeenCalledWith("owner.id = :userId", {
				userId: OWN_TRANSACTION.ownerId,
			});
		});

		it("accepts an ID surrounded by whitespace", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: ` ${OWN_TRANSACTION.id} ` }, authorization);

			// Assert
			expect(result.errors).toBeUndefined();
			expect(result.data?.transaction.id).toBe(OWN_TRANSACTION.id);
		});

		it("accepts the numeric form of the ID", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: OWN_TRANSACTION.id }, authorization);

			// Assert
			expect(result.errors).toBeUndefined();
			expect(result.data?.transaction.id).toBe(OWN_TRANSACTION.id);
		});

		it("is read-only and never writes account balances or transactions", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);
			const insertSpy = jest.spyOn(Transaction, "insert");
			const transactionUpdateSpy = jest.spyOn(Transaction, "update");
			const accountUpdateSpy = jest.spyOn(Account, "update");
			const transactionSaveSpy = jest.spyOn(Transaction, "save");

			// Act
			await runQuery({ id: String(OWN_TRANSACTION.id) }, authorization);

			// Assert
			expect(insertSpy).not.toHaveBeenCalled();
			expect(transactionUpdateSpy).not.toHaveBeenCalled();
			expect(accountUpdateSpy).not.toHaveBeenCalled();
			expect(transactionSaveSpy).not.toHaveBeenCalled();
		});
	});

	describe("not found and ownership scoping", () => {
		it("returns NOT_FOUND for a nonexistent transaction ID", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: "999999" }, authorization);

			// Assert
			expect(result.data).toBeNull();
			expect(result.errors).toHaveLength(1);
			expect(result.errors![0].message).toBe(ErrorMessages.TRANSACTION_NOT_FOUND);
			expect(result.errors![0].extensions).toEqual({ code: "NOT_FOUND" });
		});

		it("returns NOT_FOUND for another customer's transaction ID", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: String(OTHER_CUSTOMER_TRANSACTION.id) }, authorization);

			// Assert
			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.TRANSACTION_NOT_FOUND);
			expect(result.errors![0].extensions).toEqual({ code: "NOT_FOUND" });
		});

		it("returns an identical error for another customer's ID and a nonexistent ID", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const otherCustomer = await runQuery(
				{ id: String(OTHER_CUSTOMER_TRANSACTION.id) },
				authorization
			);
			const nonexistent = await runQuery({ id: "999999" }, authorization);

			// Assert
			expect(otherCustomer.data).toEqual(nonexistent.data);
			expect(otherCustomer.errors!.map(formatError)).toEqual(
				nonexistent.errors!.map(formatError)
			);
		});

		it("returns NOT_FOUND to the owner of the other transaction for this customer's ID", async () => {
			// Arrange
			const authorization = authHeader(OTHER_CUSTOMER_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, authorization);

			// Assert
			expect(result.errors![0].extensions).toEqual({ code: "NOT_FOUND" });
		});
	});

	describe("input validation", () => {
		it.each([
			["empty", ""],
			["whitespace only", "   "],
			["non-numeric", "abc"],
			["zero", "0"],
			["negative", "-5"],
			["a decimal", "1.5"],
			["zero-padded", "007"],
			["in exponent notation", "1e3"],
			["a SQL injection attempt", "1 OR 1=1"],
			["above the 32-bit integer range", "2147483648"],
		])("returns BAD_USER_INPUT without querying the database when the ID is %s", async (_label, id) => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id }, authorization);

			// Assert
			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.TRANSACTION_ID_INVALID);
			expect(result.errors![0].extensions).toEqual({
				code: "BAD_USER_INPUT",
				argumentName: "id",
			});
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});

		it("accepts the largest 32-bit integer ID and reports NOT_FOUND when it does not exist", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({ id: "2147483647" }, authorization);

			// Assert
			expect(result.errors![0].extensions).toEqual({ code: "NOT_FOUND" });
			expect(queryBuilder.where).toHaveBeenCalledWith("transaction.id = :transactionId", {
				transactionId: 2147483647,
			});
		});

		it("rejects a missing ID argument at the GraphQL layer", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);

			// Act
			const result = await runQuery({}, authorization);

			// Assert
			expect(result.errors).toHaveLength(1);
			expect(result.errors![0].message).toMatch(/\$id/);
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});
	});

	describe("authentication", () => {
		it("returns UNAUTHENTICATED when no authorization header is sent", async () => {
			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) });

			// Assert
			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.NOT_AUTHENTICATED);
			expect(result.errors![0].extensions).toEqual({ code: "UNAUTHENTICATED" });
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});

		it("returns UNAUTHENTICATED for an invalid token", async () => {
			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, "Bearer not-a-jwt");

			// Assert
			expect(result.errors![0].extensions).toEqual({ code: "UNAUTHENTICATED" });
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});

		it("returns UNAUTHENTICATED for a token signed with another secret", async () => {
			// Arrange
			const forged = `Bearer ${sign({ userId: OWN_TRANSACTION.ownerId }, "wrong-secret")}`;

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, forged);

			// Assert
			expect(result.errors![0].extensions).toEqual({ code: "UNAUTHENTICATED" });
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});

		it("returns UNAUTHENTICATED for an expired token", async () => {
			// Arrange
			const expired = `Bearer ${sign(
				{ userId: OWN_TRANSACTION.ownerId, exp: Math.floor(Date.now() / 1000) - 60 },
				TEST_ACCESS_TOKEN_SECRET
			)}`;

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, expired);

			// Assert
			expect(result.errors![0].extensions).toEqual({ code: "UNAUTHENTICATED" });
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});

		it("returns UNAUTHENTICATED for a valid token without a userId", async () => {
			// Arrange
			const noUser = `Bearer ${sign({ foo: "bar" }, TEST_ACCESS_TOKEN_SECRET)}`;

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, noUser);

			// Assert
			expect(result.errors![0].message).toBe(ErrorMessages.NOT_AUTHENTICATED);
			expect(result.errors![0].extensions).toEqual({ code: "UNAUTHENTICATED" });
			expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
		});

		it("throws UNAUTHENTICATED when the resolver is reached without a payload", async () => {
			// Arrange
			const resolver = new TransactionResolver();

			// Act
			const call = resolver.transaction(String(OWN_TRANSACTION.id), {
				req: {} as any,
				res: {} as any,
			});

			// Assert
			await expect(call).rejects.toMatchObject({
				message: ErrorMessages.NOT_AUTHENTICATED,
				extensions: { code: "UNAUTHENTICATED" },
			});
		});

		it("throws BAD_USER_INPUT when the resolver receives a non-string ID", async () => {
			// Arrange
			const resolver = new TransactionResolver();

			// Act
			const call = resolver.transaction(undefined as any, {
				req: {} as any,
				res: {} as any,
				payload: { userId: String(OWN_TRANSACTION.ownerId) },
			});

			// Assert
			await expect(call).rejects.toMatchObject({
				message: ErrorMessages.TRANSACTION_ID_INVALID,
				extensions: { code: "BAD_USER_INPUT" },
			});
		});
	});

	describe("backend failures", () => {
		it("propagates a database failure as an explicit INTERNAL_SERVER_ERROR without leaking details", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);
			const dbError = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432 relation "transactions"'), {
				parameters: [OWN_TRANSACTION.id, OWN_TRANSACTION.ownerId],
			});
			queryBuilder.getOne.mockRejectedValueOnce(dbError);

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, authorization);

			// Assert
			expect(result.data).toBeNull();
			expect(result.errors![0].message).toBe(ErrorMessages.TRANSACTION_LOOKUP_FAILED);
			expect(result.errors![0].extensions).toEqual({ code: "INTERNAL_SERVER_ERROR" });
			expect(JSON.stringify(result.errors)).not.toContain("ECONNREFUSED");
			expect(console.error).toHaveBeenCalledWith("Transaction lookup failed", `Error: ${dbError.message}`);
		});

		it("propagates a failure while building the query as INTERNAL_SERVER_ERROR", async () => {
			// Arrange
			const authorization = authHeader(OWN_TRANSACTION.ownerId);
			(Transaction.createQueryBuilder as jest.Mock).mockImplementationOnce(() => {
				throw new Error("No connection");
			});

			// Act
			const result = await runQuery({ id: String(OWN_TRANSACTION.id) }, authorization);

			// Assert
			expect(result.errors![0].message).toBe(ErrorMessages.TRANSACTION_LOOKUP_FAILED);
			expect(result.errors![0].extensions).toEqual({ code: "INTERNAL_SERVER_ERROR" });
		});
	});
});
