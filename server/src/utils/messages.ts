export enum SuccessMessages {
	ADD_MONEY = "Successfully topped up your account.",
	EXCHANGE = "The exchange was successfully executed.",
	TRANSFER = "The transfer was successfully completed.",
}

export enum ErrorMessages {
	ADD_MONEY = "Failed to top up your account",
	EXCHANGE = "You do not have the sufficient funds to make this exchange.",
	LOGIN = "Invalid login.",
	PASSWORD = "Invalid password.",
	UPDATE_PASSWORD = "Could not change your password, are you sure you entered the correct password?",
	DELETE_ACCOUNT = "Failed to destroy account.",
	BALANCE_LESS_THAN = "Your account balance has fallen below 0. Please top up before deleting.",
	BALANCE_GREATER_THAN = "Your account balance is greater than 0. Please exchange your funds before deleting.",
	NOT_AUTHENTICATED = "Not authenticated",
	TRANSFER_INVALID_ACCOUNT_ID = "Account IDs must be positive integers.",
	TRANSFER_SAME_ACCOUNT = "You cannot transfer money from an account to itself.",
	TRANSFER_INVALID_AMOUNT = "The transfer amount must be a finite number greater than 0.",
	TRANSFER_FRACTIONAL_AMOUNT = "The transfer amount must be a whole number of currency units.",
	TRANSFER_AMOUNT_TOO_SMALL = "The converted transfer amount must be at least 1 whole currency unit.",
	TRANSFER_CONFIRMATION_REQUIRED = "Transfers over $10,000 (USD equivalent) require explicit confirmation (confirmed: true).",
	TRANSFER_REASON_REQUIRED = "Transfers over $10,000 (USD equivalent) require a non-empty reasonCode.",
	TRANSFER_NOT_FOUND = "Account not found.",
	TRANSFER_UNSUPPORTED_CURRENCY = "Transfers between these currencies are not supported.",
	TRANSFER_INSUFFICIENT_FUNDS = "You do not have sufficient funds to make this transfer.",
	TRANSFER_FAILED = "The transfer could not be completed. No funds were moved.",
}
