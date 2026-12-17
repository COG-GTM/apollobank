import Joi from "@hapi/joi";
import { UserInputError } from "apollo-server-express";
import { ErrorMessages } from "./messages";

export const registerSchema = Joi.object({
	email: Joi.string().email().required(),
	password: Joi.string().pattern(new RegExp("^[a-zA-Z0-9]{3,30}$")).min(6).required(),
	dateOfBirth: Joi.date().max(new Date()).required(),
});

export const loginSchema = Joi.object({
	email: Joi.string().email().required(),
	password: Joi.string().pattern(new RegExp("^[a-zA-Z0-9]{3,30}$")).min(6).required(),
});

export const changePasswordSchema = Joi.object({
	oldPassword: Joi.string(),
	newPassword: Joi.string().pattern(new RegExp("^[a-zA-Z0-9]{3,30}$")).min(6).required(),
});

export const NICKNAME_MAX_LENGTH = 40;
const MAX_ACCOUNT_ID = 2147483647;
const ACCOUNT_ID_PATTERN = /^[1-9]\d{0,9}$/;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Parses a GraphQL account ID into a positive Postgres integer ID
 * @param accountId
 */
export const parseAccountId = (accountId: string): number => {
	if (!ACCOUNT_ID_PATTERN.test(accountId) || Number(accountId) > MAX_ACCOUNT_ID) {
		throw new UserInputError(ErrorMessages.INVALID_ACCOUNT_ID, { invalidArgs: ["accountId"] });
	}

	return Number(accountId);
};

/**
 * Trims and validates a nickname; null, empty or whitespace-only input clears it
 * @param nickname
 */
export const normalizeNickname = (nickname: string | null | undefined): string | null => {
	const trimmed: string = (nickname ?? "").trim();

	if (trimmed === "") {
		return null;
	}

	if (CONTROL_CHARACTERS.test(trimmed)) {
		throw new UserInputError(ErrorMessages.NICKNAME_CONTROL_CHARACTERS, {
			invalidArgs: ["nickname"],
		});
	}

	if (LONE_SURROGATE.test(trimmed)) {
		throw new UserInputError(ErrorMessages.NICKNAME_INVALID_CHARACTERS, {
			invalidArgs: ["nickname"],
		});
	}

	if (Array.from(trimmed).length > NICKNAME_MAX_LENGTH) {
		throw new UserInputError(ErrorMessages.NICKNAME_TOO_LONG, { invalidArgs: ["nickname"] });
	}

	return trimmed;
};
