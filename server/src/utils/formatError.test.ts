import "reflect-metadata";
import { ApolloServer } from "apollo-server-express";
import { GraphQLError } from "graphql";
import { buildSchema } from "type-graphql";
import { sign } from "jsonwebtoken";
import { formatError } from "./formatError";
import { TransactionResolver } from "../resolvers/TransactionResolver";
import { Transaction } from "../entity/Transaction";

const TEST_ACCESS_TOKEN_SECRET = "test-access-token-secret";
const TRANSACTION_QUERY = "query Transaction($id: ID!) { transaction(id: $id) { id } }";

let server: ApolloServer;

beforeAll(async () => {
	process.env.ACCESS_TOKEN_SECRET = TEST_ACCESS_TOKEN_SECRET;
	const authorization = `Bearer ${sign({ userId: 1 }, TEST_ACCESS_TOKEN_SECRET)}`;
	server = new ApolloServer({
		schema: await buildSchema({ resolvers: [TransactionResolver], validate: false }),
		context: () => ({ req: { headers: { authorization } }, res: {} }),
		formatError,
	});
});

beforeEach(() => {
	jest.spyOn(Transaction, "createQueryBuilder");
});

afterEach(() => {
	jest.restoreAllMocks();
});

describe("formatError", () => {
	it.each([
		["missing", {}],
		["null", { id: null }],
		["a boolean", { id: true }],
		["a float", { id: 1.5 }],
		["an object", { id: { value: 1 } }],
	])("reports an ID variable that is %s as BAD_USER_INPUT through Apollo Server", async (_label, variables) => {
		// Act
		const result = await server.executeOperation({ query: TRANSACTION_QUERY, variables });

		// Assert
		expect(result.errors).toHaveLength(1);
		expect(result.errors![0].message).toMatch(/^Variable "\$id"/);
		expect(result.errors![0].extensions!.code).toBe("BAD_USER_INPUT");
		expect(Transaction.createQueryBuilder).not.toHaveBeenCalled();
	});

	it("keeps the resolver's error code for errors raised during execution", async () => {
		// Act
		const result = await server.executeOperation({ query: TRANSACTION_QUERY, variables: { id: "abc" } });

		// Assert
		expect(result.errors![0].extensions!.code).toBe("BAD_USER_INPUT");
		expect(result.errors![0].path).toEqual(["transaction"]);
	});

	it("returns errors that are not variable coercion failures unchanged", () => {
		// Arrange
		const error = new GraphQLError("Transaction not found.", undefined, undefined, undefined, ["transaction"], undefined, {
			code: "NOT_FOUND",
		});

		// Act
		const formatted = formatError(error);

		// Assert
		expect(formatted).toBe(error);
	});

	it("does not rewrite a resolver error whose message resembles a variable error", () => {
		// Arrange
		const error = new GraphQLError('Variable "$id" got invalid value', undefined, undefined, undefined, ["transaction"], undefined, {
			code: "INTERNAL_SERVER_ERROR",
		});

		// Act
		const formatted = formatError(error);

		// Assert
		expect(formatted).toBe(error);
	});
});
