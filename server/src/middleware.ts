import { MiddlewareFn } from "type-graphql";
import { MyContext } from "./MyContext";
import { verify } from "jsonwebtoken";
import { AuthenticationError } from "apollo-server-express";
import { ErrorMessages } from "./utils/messages";

/**
 * Authentication middleware
 * Ensures that a user is authenticated using JSON Web Tokens
 * @param param0
 * @param next
 */
export const isAuth: MiddlewareFn<MyContext> = ({ context }, next) => {
	const authorization: string | undefined = context.req.headers["authorization"];

	if (!authorization) {
		throw new AuthenticationError(ErrorMessages.NOT_AUTHENTICATED);
	}

	try {
		const token: string = authorization.split(" ")[1];
		const payload: string | object = verify(token, process.env.ACCESS_TOKEN_SECRET!);
		context.payload = payload as any;
	} catch (err) {
		console.log(err);
		throw new AuthenticationError(ErrorMessages.NOT_AUTHENTICATED);
	}

	return next();
};
