import { GraphQLError, GraphQLFormattedError } from "graphql";

/**
 * Apollo Server 2 reports variable coercion failures (missing, null or wrongly typed `$variables`)
 * as INTERNAL_SERVER_ERROR; they are caller input errors, so recode them as BAD_USER_INPUT.
 */
export const formatError = (error: GraphQLError): GraphQLFormattedError => {
	if (error.extensions?.code === "INTERNAL_SERVER_ERROR" && /^Variable "\$/.test(error.message)) {
		return { ...error, message: error.message, extensions: { ...error.extensions, code: "BAD_USER_INPUT" } };
	}

	return error;
};
