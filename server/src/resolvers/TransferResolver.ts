import { Arg, Ctx, Field, Float, ID, Mutation, ObjectType, Resolver, UseMiddleware } from "type-graphql";
import { ApolloError, AuthenticationError, UserInputError } from "apollo-server-express";
import { getConnection } from "typeorm";
import { isAuth } from "../middleware";
import { MyContext } from "../MyContext";
import { Account } from "../entity/Account";
import { Transaction } from "../entity/Transaction";
import { exceedsUsdThreshold, getFxRate } from "../utils/fx";
import { logTransferAudit, parseReasonCode } from "../utils/auditLog";
import { ErrorMessages, SuccessMessages } from "../utils/messages";

export const HIGH_VALUE_TRANSFER_THRESHOLD = 10000;
export const MAX_TRANSFER_AMOUNT = 1000000;
// accounts.balance is a Postgres int4 column
export const MAX_ACCOUNT_BALANCE = 2147483647;
export const TRANSFER_OUT = "transfer out";
export const TRANSFER_IN = "transfer in";

const MAX_ACCOUNT_ID = 2147483647;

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

	@Field(() => Float)
	amountDebited: number;

	@Field(() => Float)
	amountCredited: number;

	@Field(() => Float)
	exchangeRate: number;

	@Field(() => String)
	message: string;
}

const parseAccountId = (accountId: string): number => {
	const id = /^[1-9][0-9]{0,9}$/.test(String(accountId)) ? Number(accountId) : NaN;

	if (!(id <= MAX_ACCOUNT_ID)) {
		throw new UserInputError(ErrorMessages.TRANSFER_INVALID_ACCOUNT_ID);
	}

	return id;
};

@Resolver()
export class TransferResolver {
	/**
	 * Moves money between two accounts owned by the signed-in customer, converting across currencies when needed.
	 * The debit, the credit and both transaction records are written in a single database transaction.
	 */
	@Mutation(() => TransferResult)
	@UseMiddleware(isAuth)
	async transferBetweenAccounts(
		@Arg("fromAccountId", () => ID) fromAccountId: string,
		@Arg("toAccountId", () => ID) toAccountId: string,
		@Arg("amount", () => Float) amount: number,
		@Arg("confirmed", () => Boolean, { nullable: true }) confirmed: boolean | null | undefined,
		@Arg("reasonCode", () => String, { nullable: true }) reasonCode: string | null | undefined,
		@Ctx() { payload }: MyContext
	): Promise<TransferResult> {
		if (!payload || !payload.userId) {
			throw new AuthenticationError(ErrorMessages.NOT_AUTHENTICATED);
		}

		const userId = String(payload.userId);
		const fromId = parseAccountId(fromAccountId);
		const toId = parseAccountId(toAccountId);

		if (fromId === toId) {
			throw new UserInputError(ErrorMessages.TRANSFER_SAME_ACCOUNT);
		}

		if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
			throw new UserInputError(ErrorMessages.TRANSFER_INVALID_AMOUNT);
		}

		if (amount > MAX_TRANSFER_AMOUNT) {
			throw new UserInputError(ErrorMessages.TRANSFER_AMOUNT_TOO_LARGE);
		}

		const validReasonCode = parseReasonCode(reasonCode);

		if (validReasonCode === undefined) {
			throw new UserInputError(ErrorMessages.TRANSFER_INVALID_REASON_CODE);
		}

		const requireHighValueApproval = () => {
			if (confirmed !== true) {
				throw new UserInputError(ErrorMessages.TRANSFER_CONFIRMATION_REQUIRED);
			}
			if (!validReasonCode) {
				throw new UserInputError(ErrorMessages.TRANSFER_REASON_REQUIRED);
			}
		};

		if (amount > HIGH_VALUE_TRANSFER_THRESHOLD) {
			requireHighValueApproval();
		}

		// Account balances are stored in whole currency units (integer column), so fractional amounts are rejected, never rounded.
		if (!Number.isInteger(amount)) {
			throw new UserInputError(ErrorMessages.TRANSFER_FRACTIONAL_AMOUNT);
		}

		const amountDebited = amount;

		let result: TransferResult;

		try {
			result = await getConnection().transaction(async (manager) => {
				const accounts: Account[] = await manager
					.createQueryBuilder(Account, "account")
					.where("account.id IN (:...ids)", { ids: [fromId, toId] })
					.andWhere("account.owner = :userId", { userId })
					.orderBy("account.id", "ASC")
					.setLock("pessimistic_write")
					.getMany();

				const fromAccount = accounts.find((account) => account.id === fromId);
				const toAccount = accounts.find((account) => account.id === toId);

				if (!fromAccount || !toAccount) {
					throw new ApolloError(ErrorMessages.TRANSFER_NOT_FOUND, "NOT_FOUND");
				}

				const exchangeRate = getFxRate(fromAccount.currency, toAccount.currency);

				if (exchangeRate === undefined) {
					throw new UserInputError(ErrorMessages.TRANSFER_UNSUPPORTED_CURRENCY);
				}

				if (exceedsUsdThreshold(amountDebited, fromAccount.currency, HIGH_VALUE_TRANSFER_THRESHOLD)) {
					requireHighValueApproval();
				}

				if (fromAccount.balance - amountDebited < 0) {
					throw new UserInputError(ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS);
				}

				// Integer math on 2-decimal rates, rounded down so rounding can never create funds
				const amountCredited = Math.floor((amountDebited * Math.round(exchangeRate * 100)) / 100);

				if (amountCredited < 1) {
					throw new UserInputError(ErrorMessages.TRANSFER_AMOUNT_TOO_SMALL);
				}

				if (toAccount.balance + amountCredited > MAX_ACCOUNT_BALANCE) {
					throw new UserInputError(ErrorMessages.TRANSFER_BALANCE_LIMIT);
				}

				await manager.update(Account, { id: fromAccount.id }, { balance: fromAccount.balance - amountDebited });
				await manager.update(Account, { id: toAccount.id }, { balance: toAccount.balance + amountCredited });

				// transactions.date is unique, so the credit is stamped 1ms after the debit
				const debitDate = new Date();
				const debitTransaction = await manager.save(
					manager.create(Transaction, {
						account: fromAccount,
						transactionType: TRANSFER_OUT,
						date: debitDate,
						amount: amountDebited.toString(),
					})
				);
				const creditTransaction = await manager.save(
					manager.create(Transaction, {
						account: toAccount,
						transactionType: TRANSFER_IN,
						date: new Date(debitDate.getTime() + 1),
						amount: amountCredited.toString(),
					})
				);

				fromAccount.balance -= amountDebited;
				toAccount.balance += amountCredited;

				return {
					fromAccount,
					toAccount,
					debitTransaction,
					creditTransaction,
					amountDebited,
					amountCredited,
					exchangeRate,
					message: SuccessMessages.TRANSFER,
				};
			});
		} catch (error) {
			if (error instanceof ApolloError) {
				throw error;
			}

			logTransferAudit({ userId, accountId: fromId, action: "TRANSFER_FAILED", reasonCode: validReasonCode });
			throw new ApolloError(ErrorMessages.TRANSFER_FAILED, "INTERNAL_SERVER_ERROR");
		}

		logTransferAudit({
			userId,
			accountId: result.fromAccount.id,
			action: "TRANSFER_DEBIT",
			reasonCode: validReasonCode,
			amount: result.amountDebited,
			currency: result.fromAccount.currency,
		});
		logTransferAudit({
			userId,
			accountId: result.toAccount.id,
			action: "TRANSFER_CREDIT",
			reasonCode: validReasonCode,
			amount: result.amountCredited,
			currency: result.toAccount.currency,
		});

		return result;
	}
}
