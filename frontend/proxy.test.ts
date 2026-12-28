jest.mock("next/server", () => ({
  NextResponse: {
    redirect: (url: URL) => ({
      kind: "redirect",
      url: url.toString(),
    }),
    next: (init?: unknown) => ({
      kind: "next",
      init,
      headers: {
        set: jest.fn(),
      },
    }),
  },
}));

jest.mock("@/lib/route-config", () => ({
  isHiddenRoute: jest.fn(() => false),
  matchesPathSegment: (pathname: string, route: string) =>
    pathname === route || pathname.startsWith(`${route}/`),
}));

import { proxy, buildCsp } from "./proxy";
import { isHiddenRoute } from "@/lib/route-config";

type ProxyResult = ReturnType<typeof proxy> & {
  kind?: "redirect" | "next";
  url?: string;
};

function makeRequest(pathname: string, cookieNames: string[] = []) {
  const url = `https://app.sgsseguranca.com.br${pathname}`;
  return {
    nextUrl: new URL(url),
    url,
    cookies: {
      has: (name: string) => cookieNames.includes(name),
    },
    headers: new Headers(),
  } as unknown as Parameters<typeof proxy>[0];
}

describe("buildCsp", () => {
  it("mantem unsafe-inline em style-src-elem no CSP de producao", () => {
    const csp = buildCsp("abc123", { isProduction: true });
    expect(csp).toContain("style-src-elem 'self' 'unsafe-inline'");
  });

  it("nao inclui nonce em style-src-elem para nao bloquear bibliotecas de UI", () => {
    const csp = buildCsp("abc123", { isProduction: true });
    expect(csp).not.toContain("style-src-elem 'self' 'nonce-abc123'");
  });

  it("inclui nonce apenas em script-src", () => {
    const csp = buildCsp("abc123", { isProduction: false });
    expect(csp).toContain("'nonce-abc123'");
    const scriptSrcMatch = csp.match(/script-src ([^;]+)/);
    expect(scriptSrcMatch?.[1]).toContain("'nonce-abc123'");
  });
});

describe("proxy auth routing", () => {
  beforeEach(() => {
    (isHiddenRoute as jest.Mock).mockImplementation(() => false);
  });

  it("redireciona dashboard sem refresh_csrf para /login sem redirect param", () => {
    const response = proxy(makeRequest("/dashboard")) as ProxyResult;

    expect(response.kind).toBe("redirect");
    expect(response.url).toBe("https://app.sgsseguranca.com.br/login");
  });

  it("não bloqueia a página de login quando refresh_csrf está stale", () => {
    const response = proxy(makeRequest("/login", ["refresh_csrf"])) as ProxyResult;

    expect(response.kind).toBe("next");
  });

  it("permite dashboard seguir para o bootstrap client-side quando refresh_csrf existe", () => {
    const response = proxy(
      makeRequest("/dashboard", ["refresh_csrf"]),
    ) as ProxyResult;

    expect(response.kind).toBe("next");
  });

  it("não trata prefixo de rota como rota pública", () => {
    (isHiddenRoute as jest.Mock).mockImplementation(
      (pathname: string) => pathname === "/login-evil",
    );

    const response = proxy(makeRequest("/login-evil")) as ProxyResult;

    expect(response.kind).toBe("redirect");
    expect(response.url).toBe("https://app.sgsseguranca.com.br/dashboard");
  });
});

describe("proxy de API sem sessão", () => {
  const redirected = (path: string, cookies: string[] = []) =>
    (proxy(makeRequest(path, cookies)) as ProxyResult).kind === "redirect";

  it.each([
    "/proxy/auth/csrf",
    "/proxy/auth/login",
    "/proxy/auth/login/mfa/verify",
    "/proxy/auth/login/mfa/bootstrap/activate",
    "/proxy/auth/forgot-password",
    "/proxy/auth/reset-password",
    "/proxy/public/dds/signature/token",
    "/proxy/public/dds/validate",
    "/proxy/public/signature/verify",
    "/proxy/tenant-lifecycle/onboarding/token",
    "/proxy/tenant-lifecycle/onboarding/token/complete",
    "/proxy/health",
  ])("libera o fluxo público %s", (path) => {
    expect(redirected(path)).toBe(false);
  });

  it.each([
    "/proxy",
    "/proxy/aprs",
    "/proxy/auth/refresh",
    "/proxy/auth/me",
    "/proxy/auth/loginx",
    "/proxy/publicx/y",
    "/proxy/tenant-lifecycle/invites",
    "/dashboard/aprs",
  ])("manda %s para o login", (path) => {
    expect(redirected(path)).toBe(true);
  });

  it.each(["/proxy/aprs", "/proxy/auth/login"])(
    "não acrescenta nonce nem CSP a %s",
    (path) => {
      const result = proxy(
        makeRequest(path, ["refresh_csrf"]),
      ) as ProxyResult & {
        init?: unknown;
        headers: { set: jest.Mock };
      };

      expect(result.kind).toBe("next");
      expect(result.init).toBeUndefined();
      expect(result.headers.set).not.toHaveBeenCalled();
    },
  );

  it.each(["/validar/PT-2026-014", "/verify", "/assinar/dds/token-123"])(
    "aplica Referrer-Policy no-referrer e X-Robots-Tag noindex em %s",
    (path) => {
      const result = proxy(makeRequest(path)) as ProxyResult & {
        headers: { set: jest.Mock };
      };

      expect(result.kind).toBe("next");
      expect(result.headers.set).toHaveBeenCalledWith(
        "Referrer-Policy",
        "no-referrer",
      );
      expect(result.headers.set).toHaveBeenCalledWith(
        "X-Robots-Tag",
        "noindex",
      );
    },
  );
});
