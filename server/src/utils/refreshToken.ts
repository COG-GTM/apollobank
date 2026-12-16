import { Request, Response } from "express";
import { verify } from "jsonwebtoken";
import { User } from "../entity/User";
import { createAccessToken, createRefreshToken } from "./auth";
import { sendRefreshToken } from "./sendRefreshToken";
import { ErrorMessages } from "./messages";

const rejectRefresh = (res: Response, status: number, code: string, message: string) => {
	sendRefreshToken(res, "");
	return res.status(status).send({ ok: false, accessToken: "", error: { code, message } });
};

/**
 * POST /refresh_token handler
 * Exchanges a valid refresh token cookie for a new access token and rotates the cookie
 * Refresh tokens issued before the user's tokenVersion was incremented are rejected
 * @param req
 * @param res
 */
export const refreshToken = async (req: Request, res: Response) => {
	const token: string | undefined = req.cookies.jid;

	if (!token) {
		return res.send({ ok: false, accessToken: "" });
	}

	let payload: any = null;

	try {
		payload = verify(token, process.env.REFRESH_TOKEN_SECRET!);
	} catch (err) {
		console.log(err);
		return rejectRefresh(res, 401, "UNAUTHENTICATED", ErrorMessages.REFRESH_TOKEN_INVALID);
	}

	let user: User | undefined;

	try {
		user = await User.findOne({ id: payload.userId });
	} catch (err) {
		console.error(err);
		return res.status(500).send({
			ok: false,
			accessToken: "",
			error: { code: "INTERNAL_SERVER_ERROR", message: ErrorMessages.REFRESH_TOKEN_FAILED },
		});
	}

	if (!user) {
		return rejectRefresh(res, 401, "UNAUTHENTICATED", ErrorMessages.REFRESH_TOKEN_INVALID);
	}

	if (user.tokenVersion !== payload.tokenVersion) {
		return rejectRefresh(res, 401, "UNAUTHENTICATED", ErrorMessages.REFRESH_TOKEN_REVOKED);
	}

	sendRefreshToken(res, createRefreshToken(user));

	return res.send({ ok: true, accessToken: createAccessToken(user) });
};
