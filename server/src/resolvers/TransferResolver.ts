import { Resolver, Mutation, Arg, Ctx, UseMiddleware, ObjectType, Field, MiddlewareFn } from "type-graphql";
import { ApolloError, AuthenticationError, UserInputError } from "apollo-server-express";
import { getConnection } from "typeorm";
import { isAuth } from "../middleware";
import { MyContext } from "../MyContext";
import { Account } from "../entity/Account";
import { User } from "../entity/User";
import { ErrorMessages, SuccessMessages } from "../utils/messages";
import { CONTROL_CHARACTERS, log } from "../utils/logger";

export const MAX_TRANSFER_AMOUNT = 10000;

export enum TransferOutcome {
	SUCCESS = "SUCCESS",
	INSUFFICIENT_FUNDS = "INSUFFICIENT_FUNDS",
	RECIPIENT_NOT_FOUND = "RECIPIENT_NOT_FOUND",
	REJECTED = "REJECTED",
	FAILED = "FAILED",
}

export enum TransferReasonCode {
	SUCCESS = "SUCCESS",
	INSUFFICIENT_FUNDS = "INSUFFICIENT_FUNDS",
	RECIPIENT_NOT_FOUND = "RECIPIENT_NOT_FOUND",
	INVALID_AMOUNT = "INVALID_AMOUNT",
	AMOUNT_OVER_LIMIT = "AMOUNT_OVER_LIMIT",
	SENDER_ACCOUNT_NOT_FOUND = "SENDER_ACCOUNT_NOT_FOUND",
	SAME_ACCOUNT = "SAME_ACCOUNT",
	INTERNAL_ERROR = "INTERNAL_ERROR",
}

@ObjectType()
class TransferResponse {
	@Field(() => Account)
	account: Account;

	@Field(() => String)
	message: String;
}

class TransferRejection extends Error {
	constructor(
		public outcome: TransferOutcome,
		public reasonCode: TransferReasonCode,
		message: string
	) {
		super(message);
	}
}

const toGraphQLError = (rejection: TransferRejection): ApolloError => {
	switch (rejection.reasonCode) {
		case TransferReasonCode.RECIPIENT_NOT_FOUND:
		case TransferReasonCode.SENDER_ACCOUNT_NOT_FOUND:
			return new ApolloError(rejection.message, "NOT_FOUND");
		case TransferReasonCode.INTERNAL_ERROR:
			return new ApolloError(rejection.message, "INTERNAL_SERVER_ERROR");
		default:
			return new UserInputError(rejection.message);
	}
};

// Runs the shared isAuth check but reports its failure with the UNAUTHENTICATED code
const isAuthWithCode: MiddlewareFn<MyContext> = async (action, next) => {
	try {
		await isAuth(action, async () => undefined);
	} catch (err) {
		throw new AuthenticationError(err instanceof Error ? err.message : String(err));
	}

	return next();
};

interface TransferAttempt {
	userId: string;
	accountId: number | null;
}

@Resolver()
export class TransferResolver {
	/**
	 * Mutation which sends money from the authenticated user's account in the given currency to another
	 * Apollo Bank account in the same currency, identified by the IBAN the user entered as the recipient.
	 * Every attempt writes exactly one INFO log for Payments Ops tracing, plus Reg E AUDIT records
	 * @param fromCurrency
	 * @param recipient
	 * @param amount
	 * @param param3
	 */
	@Mutation(() => TransferResponse)
	@UseMiddleware(isAuthWithCode)
	async transfer(
		@Arg("fromCurrency") fromCurrency: string,
		@Arg("recipient") recipient: string,
		@Arg("amount") amount: number,
		@Ctx() { payload }: MyContext
	): Promise<TransferResponse> {
		if (!payload) {
			throw new AuthenticationError("Not authenticated");
		}

		const attempt: TransferAttempt = { userId: String(payload.userId), accountId: null };
		const visibleRecipient: string = recipient.replace(CONTROL_CHARACTERS, "").replace(/\s/g, "");
		const maskedRecipient: string = visibleRecipient.length > 4 ? `****${visibleRecipient.slice(-4)}` : "****";

		const logAttempt = (outcome: TransferOutcome, reasonCode: TransferReasonCode): void => {
			log("INFO", "transfer_attempt", {
				sender: attempt.userId,
				senderAccountId: attempt.accountId,
				recipient: maskedRecipient,
				amount,
				currency: fromCurrency,
				outcome,
				reasonCode,
			});
		};

		try {
			const response: TransferResponse = await this.executeTransfer(
				attempt,
				fromCurrency,
				recipient,
				amount
			);
			logAttempt(TransferOutcome.SUCCESS, TransferReasonCode.SUCCESS);
			return response;
		} catch (err) {
			const rejection: TransferRejection =
				err instanceof TransferRejection
					? err
					: new TransferRejection(
							TransferOutcome.FAILED,
							TransferReasonCode.INTERNAL_ERROR,
							ErrorMessages.TRANSFER
					  );

			if (!(err instanceof TransferRejection)) {
				log("ERROR", "transfer_error", {
					userId: attempt.userId,
					accountId: attempt.accountId,
					error: err instanceof Error ? err.message : String(err),
				});
			}

			logAttempt(rejection.outcome, rejection.reasonCode);
			log("AUDIT", "transfer_state_change", {
				userId: attempt.userId,
				accountId: attempt.accountId,
				action: "TRANSFER_REJECTED",
				amount,
				currency: fromCurrency,
				reasonCode: rejection.reasonCode,
			});
			throw toGraphQLError(rejection);
		}
	}

	private async executeTransfer(
		attempt: TransferAttempt,
		fromCurrency: string,
		recipient: string,
		amount: number
	): Promise<TransferResponse> {
		if (amount > MAX_TRANSFER_AMOUNT) {
			throw new TransferRejection(
				TransferOutcome.REJECTED,
				TransferReasonCode.AMOUNT_OVER_LIMIT,
				ErrorMessages.TRANSFER_OVER_LIMIT
			);
		}

		if (!Number.isInteger(amount) || amount <= 0) {
			throw new TransferRejection(
				TransferOutcome.REJECTED,
				TransferReasonCode.INVALID_AMOUNT,
				ErrorMessages.TRANSFER_INVALID_AMOUNT
			);
		}

		const owner: User | undefined = await User.findOne({ where: { id: attempt.userId } });
		const senderAccount: Account | undefined = owner
			? await Account.findOne({ where: { owner: owner, currency: fromCurrency } })
			: undefined;

		if (!senderAccount) {
			throw new TransferRejection(
				TransferOutcome.REJECTED,
				TransferReasonCode.SENDER_ACCOUNT_NOT_FOUND,
				ErrorMessages.TRANSFER_SENDER_ACCOUNT
			);
		}

		attempt.accountId = senderAccount.id;

		const insufficientFunds = new TransferRejection(
			TransferOutcome.INSUFFICIENT_FUNDS,
			TransferReasonCode.INSUFFICIENT_FUNDS,
			ErrorMessages.TRANSFER_INSUFFICIENT_FUNDS
		);

		if (senderAccount.balance < amount) {
			throw insufficientFunds;
		}

		const recipientAccount: Account | undefined = await Account.findOne({
			where: { iban: recipient.trim(), currency: fromCurrency },
			relations: ["owner"],
		});

		if (!recipientAccount) {
			throw new TransferRejection(
				TransferOutcome.RECIPIENT_NOT_FOUND,
				TransferReasonCode.RECIPIENT_NOT_FOUND,
				ErrorMessages.TRANSFER_RECIPIENT
			);
		}

		if (recipientAccount.id === senderAccount.id) {
			throw new TransferRejection(
				TransferOutcome.REJECTED,
				TransferReasonCode.SAME_ACCOUNT,
				ErrorMessages.TRANSFER_SAME_ACCOUNT
			);
		}

		// Debit only while the balance still covers the amount, so concurrent transfers can not overdraw
		const updatedAccount: Account = await getConnection().transaction(async (manager) => {
			const debit = await manager
				.createQueryBuilder()
				.update(Account)
				.set({ balance: () => "balance - :amount" })
				.where("id = :id AND balance >= :amount", { id: senderAccount.id, amount })
				.execute();

			if (debit.affected !== 1) {
				throw insufficientFunds;
			}

			const credit = await manager.increment(Account, { id: recipientAccount.id }, "balance", amount);

			if (credit.affected !== 1) {
				throw new TransferRejection(
					TransferOutcome.RECIPIENT_NOT_FOUND,
					TransferReasonCode.RECIPIENT_NOT_FOUND,
					ErrorMessages.TRANSFER_RECIPIENT
				);
			}

			const reloaded: Account | undefined = await manager.findOne(Account, senderAccount.id);

			if (!reloaded) {
				throw new Error("Sender account disappeared during the transfer");
			}

			return reloaded;
		});

		log("AUDIT", "transfer_state_change", {
			userId: attempt.userId,
			accountId: senderAccount.id,
			action: "TRANSFER_DEBIT",
			amount,
			currency: fromCurrency,
			reasonCode: TransferReasonCode.SUCCESS,
		});
		log("AUDIT", "transfer_state_change", {
			userId: recipientAccount.owner ? String(recipientAccount.owner.id) : null,
			accountId: recipientAccount.id,
			action: "TRANSFER_CREDIT",
			amount,
			currency: fromCurrency,
			reasonCode: TransferReasonCode.SUCCESS,
		});

		return { account: updatedAccount, message: SuccessMessages.TRANSFER };
	}
}
