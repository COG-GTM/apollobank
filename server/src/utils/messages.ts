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
	TRANSFER_SAME_ACCOUNT = "You cannot transfer money to the same account.",
	TRANSFER_AMOUNT_INVALID = "The transfer amount must be a finite number.",
	TRANSFER_AMOUNT_NOT_POSITIVE = "The transfer amount must be greater than 0.",
	TRANSFER_AMOUNT_FRACTIONAL = "The transfer amount must be a whole number of currency units.",
	TRANSFER_AMOUNT_OVER_LIMIT = "The transfer amount exceeds the maximum of 1,000,000 per transfer.",
	TRANSFER_REASON_CODE_INVALID = "reasonCode must be 1-32 characters of A-Z, 0-9 or _.",
	TRANSFER_ACCOUNT_NOT_FOUND = "Account not found.",
	TRANSFER_CURRENCY_UNSUPPORTED = "Transfers between these currencies are not supported.",
	TRANSFER_HIGH_VALUE_UNCONFIRMED = "Transfers over $10,000 (USD equivalent) require confirmed: true and a valid reasonCode.",
	TRANSFER_INSUFFICIENT_FUNDS = "You do not have sufficient funds to make this transfer.",
	TRANSFER_CREDIT_TOO_SMALL = "The transfer amount is too small to convert into the destination currency.",
	TRANSFER_DESTINATION_OVERFLOW = "The destination account cannot hold this transfer.",
	TRANSFER_FAILED = "The transfer could not be completed. No funds were moved.",
}
