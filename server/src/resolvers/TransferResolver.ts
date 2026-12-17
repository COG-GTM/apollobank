import { Resolver, Mutation, Arg, Ctx, UseMiddleware, ObjectType, Field, Float, Int, ID } from "type-graphql";
import { getConnection, In } from "typeorm";
import { ApolloError, AuthenticationError, UserInputError } from "apollo-server-express";
import { isAuth } from "../middleware";
import { MyContext } from "../MyContext";
import { Account } from "../entity/Account";
import { Transaction } from "../entity/Transaction";
import { getFxRateBp, convertFloor, RATE_SCALE } from "../utils/fx";
import { logTransferAudit } from "../utils/auditLog";
import { ErrorMessages, SuccessMessages } from "../utils/messages";

export const HIGH_VALUE_THRESHOLD_USD = 10000;
export const MAX_TRANSFER_AMOUNT = 1000000;
export const INT4_MAX = 2147483647;
export const REASON_CODE_PATTERN = /^[A-Z0-9_]{1,32}$/;
const ACCOUNT_ID_PATTERN = /^[1-9][0-9]{0,9}$/;

@ObjectType()
export class TransferResult {
	@Field(() => Account)
	fromAccount: Account;

	@Field(() => Account)
	toAccount: Account;

	@Field(() => Transaction)
	debitTransaction: Transaction;

	@Field(() => Transaction)
	creditTransaction: Transaction;

	@Field(() => Int)
	amountDebited: number;

	@Field(() => Int)
	amountCredited: number;

	@Field(() => Float)
	exchangeRate: number;

	@Field(() => String)
	message: string;
}

const parseAccountId = (value: string, field: string): number => {
	const id = ACCOUNT_ID_PATTERN.test(value) ? Number(value) : NaN;
	if (!(id <= INT4_MAX)) {
		throw new UserInputError(`${field} is not a valid account ID.`);
	}
	return id;
};

@Resolver()
export class TransferResolver {
	/**
	 * Transfers money between two accounts owned by the signed-in customer, atomically.
	 */
	@Mutation(() => TransferResult)
	@UseMiddleware(isAuth)
	async transferBetweenAccounts(
		@Arg("fromAccountId", () => ID) fromAccountId: string,
		@Arg("toAccountId", () => ID) toAccountId: string,
		@Arg("amount", () => Float) amount: number,
		@Arg("confirmed", () => Boolean, { nullable: true }) confirmed: boolean | null,
		@Arg("reasonCode", () => String, { nullable: true }) reasonCode: string | null,
		@Ctx() { payload }: MyContext
	): Promise<TransferResult> {
		if (!payload || payload.userId === undefined || payload.userId === null) {
			throw new AuthenticationError("Not authenticated");
		}
		const userId = String(payload.userId);

		const fromId = parseAccountId(String(fromAccountId), "fromAccountId");
		const toId = parseAccountId(String(toAccountId), "toAccountId");
		if (fromId === toId) {
			throw new UserInputError(ErrorMessages.TRANSFER_SAME_ACCOUNT);
		}
		if (typeof amount !== "number" || !Number.isFinite(amount)) {
			throw new UserInputError(ErrorMessages.TRANSFER_AMOUNT_INVALID);
		}
		if (amount <= 0) {
			throw new UserInputError(ErrorMessages.TRANSFER_AMOUNT_NOT_POSITIVE);
		}
		if (!Number.isInteger(amount)) {
			throw new UserInputError(ErrorMessages.TRANSFER_AMOUNT_FRACTIONAL);
		}
		if (amount > MAX_TRANSFER_AMOUNT) {
			throw new UserInputError(ErrorMessages.TRANSFER_AMOUNT_OVER_LIMIT);
		}
		const hasReasonCode = reasonCode !== null && reasonCode !== undefined;
		if (hasReasonCode && !REASON_CODE_PATTERN.test(String(reasonCode))) {
			throw new UserInputError(ErrorMessages.TRANSFER_REASON_CODE_INVALID);
		}
		const auditReasonCode = hasReasonCode ? String(reasonCode) : null;

		let outcome: Omit<TransferResult, "message">;
		try {
			outcome = await getConnection().transaction(async (manager) => {
				const accounts: Account[] = await manager.find(Account, {
					where: { id: In([fromId, toId]), owner: { id: Number(userId) } },
					order: { id: "ASC" },
					lock: { mode: "pessimistic_write" },
				});
				const from = accounts.find((account) => account.id === fromId);
				const to = accounts.find((account) => account.id === toId);
				if (!from || !to) {
					throw new ApolloError(ErrorMessages.TRANSFER_ACCOUNT_NOT_FOUND, "NOT_FOUND");
				}

				const rateBp = getFxRateBp(from.currency, to.currency);
				const usdRateBp = getFxRateBp(from.currency, "USD");
				if (rateBp === undefined || usdRateBp === undefined) {
					throw new UserInputError(ErrorMessages.TRANSFER_CURRENCY_UNSUPPORTED);
				}

				const isHighValue = amount * usdRateBp > HIGH_VALUE_THRESHOLD_USD * RATE_SCALE;
				if (isHighValue && (confirmed !== true || !hasReasonCode)) {
					throw new UserInputError(ErrorMessages.TRANSFER_HIGH_VALUE_UNCONFIRMED);
				}
				if (from.balance - amount < 0) {
					throw new UserInputError(ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS);
				}
				const credit = convertFloor(amount, rateBp);
				if (credit < 1) {
					throw new UserInputError(ErrorMessages.TRANSFER_CREDIT_TOO_SMALL);
				}
				if (to.balance + credit > INT4_MAX) {
					throw new UserInputError(ErrorMessages.TRANSFER_DESTINATION_OVERFLOW);
				}

				const fromBalance = from.balance - amount;
				const toBalance = to.balance + credit;
				await manager.update(Account, { id: from.id }, { balance: fromBalance });
				await manager.update(Account, { id: to.id }, { balance: toBalance });

				// transactions.date is UNIQUE, so the credit is stamped 1 ms after the debit.
				const now = Date.now();
				const debitTransaction = await manager.save(
					manager.create(Transaction, {
						account: from,
						transactionType: "transfer out",
						date: new Date(now),
						amount: amount.toString(),
					})
				);
				const creditTransaction = await manager.save(
					manager.create(Transaction, {
						account: to,
						transactionType: "transfer in",
						date: new Date(now + 1),
						amount: credit.toString(),
					})
				);

				from.balance = fromBalance;
				to.balance = toBalance;
				return {
					fromAccount: from,
					toAccount: to,
					debitTransaction,
					creditTransaction,
					amountDebited: amount,
					amountCredited: credit,
					exchangeRate: rateBp / RATE_SCALE,
				};
			});
		} catch (error) {
			if (error instanceof ApolloError) {
				throw error;
			}
			logTransferAudit({
				userId,
				accountId: fromId,
				action: "TRANSFER_FAILED",
				amount,
				currency: "UNKNOWN",
				reasonCode: auditReasonCode,
			});
			console.error(`transferBetweenAccounts failed: ${error instanceof Error ? error.name : "UnknownError"}`);
			throw new ApolloError(ErrorMessages.TRANSFER_FAILED, "INTERNAL_SERVER_ERROR");
		}

		logTransferAudit({
			userId,
			accountId: outcome.fromAccount.id,
			action: "TRANSFER_DEBIT",
			amount: outcome.amountDebited,
			currency: outcome.fromAccount.currency,
			reasonCode: auditReasonCode,
		});
		logTransferAudit({
			userId,
			accountId: outcome.toAccount.id,
			action: "TRANSFER_CREDIT",
			amount: outcome.amountCredited,
			currency: outcome.toAccount.currency,
			reasonCode: auditReasonCode,
		});

		return { ...outcome, message: SuccessMessages.TRANSFER };
	}
}
