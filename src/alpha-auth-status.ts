export const ALPHAXIV_USERINFO_ENDPOINT = "https://api.alphaxiv.org/auth/oauth2/userinfo";

import { t } from "../metadata/i18n.mjs";
export type AlphaAuthStatus = {
	authenticated: boolean;
	name?: string;
};

type AlphaAuthStatusOptions = {
	getValidToken: () => Promise<string | null>;
	fetchImpl?: typeof fetch;
};

export async function verifyAlphaAuthStatus({
	getValidToken,
	fetchImpl = fetch,
}: AlphaAuthStatusOptions): Promise<AlphaAuthStatus> {
	const token = await getValidToken();
	if (!token) return { authenticated: false };

	const response = await fetchImpl(ALPHAXIV_USERINFO_ENDPOINT, {
		headers: { Authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(15_000),
	});
	if ([400, 401, 403].includes(response.status)) {
		return { authenticated: false };
	}
	if (!response.ok) {
		throw new Error(t(
			`alphaXiv auth verification failed: ${response.status} ${response.statusText}`,
			`Falha ao verificar a autenticação no alphaXiv: ${response.status} ${response.statusText}`,
		));
	}

	const userInfo = await response.json() as Record<string, unknown>;
	if (typeof userInfo.sub !== "string" || !userInfo.sub) {
		throw new Error(t(
			"alphaXiv auth verification returned no user subject.",
			"A verificação da autenticação no alphaXiv não retornou o identificador do usuário.",
		));
	}
	const name = typeof userInfo.name === "string" && userInfo.name.trim()
		? userInfo.name.trim()
		: typeof userInfo.preferred_username === "string" && userInfo.preferred_username.trim()
			? userInfo.preferred_username.trim()
			: undefined;
	return { authenticated: true, name };
}
