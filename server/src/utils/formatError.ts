import { GraphQLError, GraphQLFormattedError } from "graphql";

const INVALID_VARIABLE_MESSAGE = /^Variable "\$[^"]+" (got invalid value|of required type "[^"]+" was not provided|of non-null type "[^"]+" must not be null)/;

/**
 * Apollo Server 2 reports variable coercion failures (missing, null or wrongly typed variables)
 * as INTERNAL_SERVER_ERROR; they are client input errors, so report them as BAD_USER_INPUT.
 * @param error
 */
export const formatError = (error: GraphQLError): GraphQLFormattedError => {
	if (error.path === undefined && INVALID_VARIABLE_MESSAGE.test(error.message)) {
		return {
			message: error.message,
			locations: error.locations,
			extensions: { ...error.extensions, code: "BAD_USER_INPUT" },
		};
	}

	return error;
};
