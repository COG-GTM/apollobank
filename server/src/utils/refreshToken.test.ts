import "reflect-metadata";
import { Request, Response } from "express";
import { sign, verify } from "jsonwebtoken";
import { User } from "../entity/User";
import { refreshToken } from "./refreshToken";
import { ErrorMessages } from "./messages";

const ACCESS_SECRET = "test-access-secret";
const REFRESH_SECRET = "test-refresh-secret";

const createRes = () => {
	const res: any = {};
	res.status = jest.fn().mockReturnValue(res);
	res.send = jest.fn().mockReturnValue(res);
	res.cookie = jest.fn().mockReturnValue(res);
	return res as Response & { status: jest.Mock; send: jest.Mock; cookie: jest.Mock };
};

const createReq = (jid?: string) => ({ cookies: { jid } } as unknown as Request);

const refreshTokenFor = (userId: number, tokenVersion: number) =>
	sign({ userId, tokenVersion }, REFRESH_SECRET, { expiresIn: "7d" });

describe("refreshToken handler", () => {
	let findOne: jest.SpyInstance;

	beforeAll(() => {
		process.env.ACCESS_TOKEN_SECRET = ACCESS_SECRET;
		process.env.REFRESH_TOKEN_SECRET = REFRESH_SECRET;
	});

	beforeEach(() => {
		jest.spyOn(console, "log").mockImplementation(() => undefined);
		jest.spyOn(console, "error").mockImplementation(() => undefined);
		findOne = jest.spyOn(User, "findOne");
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("returns ok: false without an error when there is no refresh token cookie", async () => {
		const res = createRes();

		await refreshToken(createReq(undefined), res);

		expect(res.status).not.toHaveBeenCalled();
		expect(res.send).toHaveBeenCalledWith({ ok: false, accessToken: "" });
		expect(findOne).not.toHaveBeenCalled();
	});

	it("issues a new access token and rotates the cookie for a current refresh token", async () => {
		findOne.mockResolvedValue({ id: 1, tokenVersion: 3 } as User);
		const res = createRes();

		await refreshToken(createReq(refreshTokenFor(1, 3)), res);

		expect(findOne).toHaveBeenCalledWith({ id: 1 });
		const body = res.send.mock.calls[0][0];
		expect(body.ok).toBe(true);
		expect(verify(body.accessToken, ACCESS_SECRET)).toMatchObject({ userId: 1 });
		expect(res.cookie).toHaveBeenCalledWith("jid", expect.any(String), expect.anything());
		expect(verify(res.cookie.mock.calls[0][1], REFRESH_SECRET)).toMatchObject({
			userId: 1,
			tokenVersion: 3,
		});
	});

	it("rejects a refresh token issued before the tokenVersion was incremented with 401 UNAUTHENTICATED", async () => {
		findOne.mockResolvedValue({ id: 1, tokenVersion: 4 } as User);
		const res = createRes();

		await refreshToken(createReq(refreshTokenFor(1, 3)), res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(res.send).toHaveBeenCalledWith({
			ok: false,
			accessToken: "",
			error: { code: "UNAUTHENTICATED", message: ErrorMessages.REFRESH_TOKEN_REVOKED },
		});
		expect(res.cookie).toHaveBeenCalledWith("jid", "", expect.anything());
	});

	it("rejects a tampered or invalid refresh token with 401 UNAUTHENTICATED", async () => {
		const res = createRes();
		const forged = sign({ userId: 1, tokenVersion: 0 }, "attacker-secret");

		await refreshToken(createReq(forged), res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(res.send.mock.calls[0][0]).toMatchObject({
			ok: false,
			accessToken: "",
			error: { code: "UNAUTHENTICATED", message: ErrorMessages.REFRESH_TOKEN_INVALID },
		});
		expect(findOne).not.toHaveBeenCalled();
	});

	it("rejects a refresh token for a user that no longer exists with 401 UNAUTHENTICATED", async () => {
		findOne.mockResolvedValue(undefined);
		const res = createRes();

		await refreshToken(createReq(refreshTokenFor(99, 0)), res);

		expect(res.status).toHaveBeenCalledWith(401);
		expect(res.send.mock.calls[0][0].error).toEqual({
			code: "UNAUTHENTICATED",
			message: ErrorMessages.REFRESH_TOKEN_INVALID,
		});
	});

	it("returns 500 INTERNAL_SERVER_ERROR without leaking details when the user lookup fails", async () => {
		findOne.mockRejectedValue(new Error("connection terminated: db-host-internal:5432"));
		const res = createRes();

		await refreshToken(createReq(refreshTokenFor(1, 0)), res);

		expect(res.status).toHaveBeenCalledWith(500);
		const body = res.send.mock.calls[0][0];
		expect(body).toEqual({
			ok: false,
			accessToken: "",
			error: { code: "INTERNAL_SERVER_ERROR", message: ErrorMessages.REFRESH_TOKEN_FAILED },
		});
		expect(JSON.stringify(body)).not.toContain("db-host-internal");
	});
});
