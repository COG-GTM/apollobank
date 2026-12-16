export type LogLevel = "INFO" | "AUDIT" | "ERROR";

export type LogFields = Record<string, string | number | null>;

export const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;
const MAX_LOGGED_STRING_LENGTH = 256;

/**
 * Writes one structured JSON log line to stdout. Newlines and other control characters are stripped from
 * every string field so user-entered text can not forge or split log lines. A failure to write is reported
 * on stderr instead of being thrown, so logging can never change the outcome a customer sees
 * @param level
 * @param event
 * @param fields
 */
export const log = (level: LogLevel, event: string, fields: LogFields): void => {
	try {
		const sanitized: LogFields = {};

		for (const [key, value] of Object.entries(fields)) {
			sanitized[key] =
				typeof value === "string"
					? value.replace(CONTROL_CHARACTERS, "").slice(0, MAX_LOGGED_STRING_LENGTH)
					: value;
		}

		process.stdout.write(
			`${JSON.stringify({ ...sanitized, level, event, timestamp: new Date().toISOString() })}\n`
		);
	} catch (err) {
		console.error(`Failed to write ${level} log for ${event}:`, err);
	}
};
