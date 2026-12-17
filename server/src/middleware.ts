import { MiddlewareFn } from "type-graphql";
import { AuthenticationError } from "apollo-server-express";
import { MyContext } from "./MyContext";
import { verify } from "jsonwebtoken";
import { ErrorMessages } from "./utils/messages";

/**
 * Authentication middleware
 * Ensures that a user is authenticated using JSON Web Tokens
 * Throws an UNAUTHENTICATED GraphQL error when the token is missing, invalid or has no userId
 * @param param0
 * @param next
 */
export const isAuth: MiddlewareFn<MyContext> = ({ context }, next) => {
	const authorization: string | undefined = context.req.headers["authorization"];

	if (!authorization) {
		throw new AuthenticationError(ErrorMessages.NOT_AUTHENTICATED);
	}

	let payload: any;

	try {
		const token: string = authorization.split(" ")[1];
		payload = verify(token, process.env.ACCESS_TOKEN_SECRET!);
	} catch (err) {
		console.log(err);
		throw new AuthenticationError(ErrorMessages.NOT_AUTHENTICATED);
	}

	if (!payload || payload.userId === undefined || payload.userId === null) {
		throw new AuthenticationError(ErrorMessages.NOT_AUTHENTICATED);
	}

	context.payload = payload;

	return next();
};
