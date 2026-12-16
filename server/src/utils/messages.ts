export enum SuccessMessages {
	ADD_MONEY = "Successfully topped up your account.",
	EXCHANGE = "The exchange was successfully executed.",
}

export enum ErrorMessages {
	ADD_MONEY = "Failed to top up your account",
	EXCHANGE = "You do not have the sufficient funds to make this exchange.",
	LOGIN = "Invalid login.",
	PASSWORD = "Invalid password.",
	UPDATE_PASSWORD = "Could not change your password, are you sure you entered the correct password?",
	DELETE_ACCOUNT = "Failed to destroy account.",
	NOT_AUTHENTICATED = "Not authenticated",
	REVOKE_OTHER_USER = "You can only sign out of your own devices.",
	SIGN_OUT_ALL_DEVICES = "Failed to sign out of all devices. Please try again.",
	REFRESH_TOKEN_REVOKED = "Your session has been revoked. Please log in again.",
	REFRESH_TOKEN_INVALID = "Invalid refresh token. Please log in again.",
	REFRESH_TOKEN_FAILED = "Failed to refresh your session. Please try again.",
	BALANCE_LESS_THAN = "Your account balance has fallen below 0. Please top up before deleting.",
	BALANCE_GREATER_THAN = "Your account balance is greater than 0. Please exchange your funds before deleting.",
}
