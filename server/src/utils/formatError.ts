import { GraphQLError, GraphQLFormattedError } from "graphql";

const VARIABLE_ERROR = /^Variable "\$[_A-Za-z][_0-9A-Za-z]*" /;

/**
 * Apollo Server 2 reports variable coercion errors (missing, null or wrongly typed $variables) as
 * INTERNAL_SERVER_ERROR. Recode them as BAD_USER_INPUT so clients get an explicit, correct code.
 */
export const formatError = (error: GraphQLError): GraphQLFormattedError => {
	const code = error.extensions && error.extensions.code;
	if (code === "INTERNAL_SERVER_ERROR" && !error.path && VARIABLE_ERROR.test(error.message)) {
		return { ...error, message: error.message, extensions: { ...error.extensions, code: "BAD_USER_INPUT" } };
	}
	return error;
};
