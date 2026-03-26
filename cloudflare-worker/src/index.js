const API_COMPAT_PREFIXES = [
  "account",
  "accounts",
  "activities",
  "agent",
  "chat",
  "connections",
  "create-checkout-session",
  "e2ee",
  "feed",
  "integrations",
  "keys",
  "live-feed",
  "maps",
  "messages",
  "notifications",
  "password-reset",
  "posts",
  "public-config",
  "resend_verification_email",
  "search-users",
  "shared-feed",
  "stories",
  "upload",
  "user",
  "user-info",
  "user-profile",
  "users",
];

const STATIC_PREFIXES = ["/assets/", "/static/"];
const OAUTH_CSP_BYPASS_PATHS = new Set([
  "/api/auth/google",
  "/api/auth/google/callback",
  "/api/integrations/github/callback",
]);

const NO_STORE_PATHS = new Set([
  "/api/auth/csrf",
  "/api/login",
  "/api/logout",
  "/api/user-info",
  "/api/stripe/webhook",
  "/user-info",
  "/auth/csrf",
  "/login",
  "/logout",
]);

const UPLOAD_LIMITS = new Map([
  ["/api/upload/avatar", { maxBodyBytes: 25 * 1024 * 1024, timeoutHint: 300 }],
  ["/api/upload/post-image", { maxBodyBytes: 50 * 1024 * 1024, timeoutHint: 300 }],
  ["/api/upload/video", { maxBodyBytes: 200 * 1024 * 1024, timeoutHint: 600 }],
  ["/api/stories", { maxBodyBytes: 200 * 1024 * 1024, timeoutHint: 300 }],
]);

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};

async function handleRequest(request, env, ctx) {
  const origins = {
    api: requireEnv(env, "API_URL"),
    frontend: requireEnv(env, "FRONTEND_URL"),
  };
  const url = new URL(request.url);
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();
  const route = classifyRoute(request, url);

  if (route.kind === "health") {
    return new Response("ok\n", {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "x-request-id": requestId,
      },
    });
  }

  if (route.redirectTo) {
    return Response.redirect(route.redirectTo(url), route.statusCode || 308);
  }

  if (route.bodyLimitBytes && hasDeclaredBodyTooLarge(request, route.bodyLimitBytes)) {
    return jsonError(413, "Request body too large", requestId);
  }

  if (route.kind === "websocket") {
    return proxyWebSocket(request, {
      env,
      requestId,
      route,
      origin: origins[route.origin],
    });
  }

  return proxyRequest(request, {
    env,
    requestId,
    route,
    origin: origins[route.origin],
  });
}

function classifyRoute(request, url) {
  const { pathname } = url;
  const isPost = request.method.toUpperCase() === "POST";

  if (pathname === "/healthz") {
    return { kind: "health" };
  }

  if (pathname === "/api") {
    return {
      kind: "redirect",
      statusCode: 308,
      redirectTo: (currentUrl) => `${currentUrl.origin}/api/`,
    };
  }

  if (isWebSocketRequest(request) && pathname.startsWith("/ws")) {
    return {
      kind: "websocket",
      origin: "api",
      preservePath: true,
      noStore: true,
      disableCfCache: true,
      routeLabel: "ws",
      timeoutHintSeconds: 3600,
    };
  }

  if (pathname === "/login" && isPost) {
    return apiCompatRoute("/api/login", "compat-login");
  }

  if (pathname === "/logout" && isPost) {
    return apiCompatRoute("/api/logout", "compat-logout");
  }

  if (pathname === "/user-info") {
    return apiCompatRoute("/api/user-info", "compat-user-info");
  }

  if (pathname === "/auth/csrf") {
    return apiCompatRoute("/api/auth/csrf", "compat-auth-csrf");
  }

  if (pathname.startsWith("/media/")) {
    return {
      kind: "media",
      origin: "api",
      preservePath: true,
      noStore: true,
      disableCfCache: true,
      routeLabel: "media",
      forwardCookie: true,
    };
  }

  if (pathname.startsWith("/maps/view/")) {
    return {
      kind: "frontend-shell",
      origin: "frontend",
      preservePath: true,
      noStore: true,
      disableCfCache: true,
      routeLabel: "maps-view",
    };
  }

  if (pathname === "/asset-manifest.json") {
    return {
      kind: "frontend-asset",
      origin: "frontend",
      preservePath: true,
      cacheControl: "public, max-age=300",
      stripAuthorization: true,
      routeLabel: "asset-manifest",
    };
  }

  if (STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return {
      kind: "frontend-static",
      origin: "frontend",
      preservePath: true,
      cacheControl: "public, max-age=31536000, immutable",
      stripAuthorization: true,
      routeLabel: "static",
    };
  }

  if (looksLikeFrontendAsset(pathname)) {
    return {
      kind: "frontend-asset-fallback",
      origin: "frontend",
      preservePath: true,
      noStore: true,
      disableCfCache: true,
      stripAuthorization: true,
      routeLabel: "frontend-asset-fallback",
    };
  }

  if (pathname.startsWith("/api/")) {
    const uploadPolicy = UPLOAD_LIMITS.get(pathname);
    return {
      kind: pathname.startsWith("/api/agent/") ? "agent-api" : "api",
      origin: "api",
      preservePath: true,
      noStore: shouldDisableCaching(pathname),
      disableCfCache: shouldDisableCaching(pathname),
      stripCspForOauth: OAUTH_CSP_BYPASS_PATHS.has(pathname),
      routeLabel: routeLabelForApi(pathname),
      bodyLimitBytes: uploadPolicy?.maxBodyBytes,
      timeoutHintSeconds: uploadPolicy?.timeoutHint || timeoutHintFor(pathname),
      disableBufferingHint: pathname.startsWith("/api/agent/") || pathname === "/api/stripe/webhook" || Boolean(uploadPolicy),
    };
  }

  if (matchesApiCompatPath(pathname)) {
    return {
      kind: "api-compat-prefix",
      origin: "api",
      rewritePath: `/api${pathname}`,
      noStore: true,
      disableCfCache: true,
      routeLabel: "api-prefix-fallback",
    };
  }

  return {
    kind: "frontend-shell",
    origin: "frontend",
    preservePath: true,
    noStore: true,
    disableCfCache: true,
    routeLabel: "frontend-shell",
  };
}

function apiCompatRoute(rewritePath, label) {
  return {
    kind: label,
    origin: "api",
    rewritePath,
    noStore: true,
    disableCfCache: true,
    routeLabel: label,
  };
}

function requireEnv(env, key) {
  const value = String(env[key] || "").trim();
  if (!value) throw new Error(`Missing required env: ${key}`);
  return value.replace(/\/+$/, "");
}

function optionalEnv(env, key) {
  const value = String(env[key] || "").trim();
  return value || "";
}

function isWebSocketRequest(request) {
  return request.headers.get("upgrade")?.toLowerCase() === "websocket";
}

function matchesApiCompatPath(pathname) {
  const parts = pathname.replace(/^\/+/, "").split("/");
  return API_COMPAT_PREFIXES.includes(parts[0]);
}

function looksLikeFrontendAsset(pathname) {
  return /^\/(?!media\/).+\.(png|jpg|jpeg|gif|webp|svg|ico|woff2|woff|ttf|eot)$/i.test(pathname);
}

function shouldDisableCaching(pathname) {
  if (NO_STORE_PATHS.has(pathname)) return true;
  if (pathname.startsWith("/api/agent/")) return true;
  if (pathname.startsWith("/api/integrations/github/")) return true;
  if (pathname.startsWith("/api/keys")) return true;
  if (pathname.startsWith("/api/messages/")) return true;
  if (UPLOAD_LIMITS.has(pathname)) return true;
  return false;
}

function routeLabelForApi(pathname) {
  if (pathname.startsWith("/api/agent/")) return "agent";
  if (pathname.startsWith("/api/integrations/github/")) return "github-integrations";
  if (pathname === "/api/public/product-helper") return "product-helper";
  if (pathname === "/api/stripe/webhook") return "stripe-webhook";
  if (pathname.startsWith("/api/messages/")) return "messages";
  if (pathname.startsWith("/api/keys")) return "keys";
  if (UPLOAD_LIMITS.has(pathname)) return "upload";
  return "api";
}

function timeoutHintFor(pathname) {
  if (pathname.startsWith("/api/agent/")) return 3600;
  if (pathname === "/api/stripe/webhook") return 60;
  if (pathname === "/api/public/product-helper") return 30;
  return 60;
}

function hasDeclaredBodyTooLarge(request, maxBodyBytes) {
  const raw = request.headers.get("content-length");
  const length = raw ? Number(raw) : NaN;
  return Number.isFinite(length) && length > maxBodyBytes;
}

async function proxyRequest(request, { env, requestId, route, origin }) {
  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(origin);
  upstreamUrl.pathname = route.preservePath
    ? incomingUrl.pathname
    : route.rewritePath || incomingUrl.pathname;
  upstreamUrl.search = incomingUrl.search;

  const headers = buildProxyHeaders(request, requestId, route, incomingUrl, env);

  const init = {
    method: request.method,
    headers,
    body: canHaveBody(request.method) ? request.body : undefined,
    redirect: "manual",
    cf: cfOptionsFor(route),
  };

  const upstreamResponse = await fetch(new Request(upstreamUrl.toString(), init));
  const responseHeaders = new Headers(upstreamResponse.headers);
  responseHeaders.set("x-request-id", requestId);
  responseHeaders.set("x-ghostcache-route", route.routeLabel || route.kind);

  if (route.noStore) {
    responseHeaders.set("cache-control", "no-store, private, max-age=0");
    responseHeaders.set("pragma", "no-cache");
    responseHeaders.set("expires", "0");
  } else if (route.cacheControl) {
    responseHeaders.set("cache-control", route.cacheControl);
  }

  responseHeaders.set("x-content-type-options", "nosniff");
  responseHeaders.set("x-frame-options", "DENY");
  responseHeaders.set("referrer-policy", "strict-origin-when-cross-origin");

  if (route.disableBufferingHint) {
    responseHeaders.set("x-accel-buffering", "no");
  }

  if (route.stripCspForOauth) {
    responseHeaders.delete("content-security-policy");
    responseHeaders.delete("content-security-policy-report-only");
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}

async function proxyWebSocket(request, { env, requestId, route, origin }) {
  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(origin);
  upstreamUrl.pathname = route.preservePath
    ? incomingUrl.pathname
    : route.rewritePath || incomingUrl.pathname;
  upstreamUrl.search = incomingUrl.search;

  const headers = buildProxyHeaders(request, requestId, route, incomingUrl, env);

  return fetch(upstreamUrl.toString(), {
    method: request.method,
    headers,
    redirect: "manual",
  });
}

function buildProxyHeaders(request, requestId, route, incomingUrl, env) {
  const headers = new Headers(request.headers);
  headers.set("x-request-id", requestId);
  headers.set("x-forwarded-host", incomingUrl.host);
  headers.set("x-forwarded-proto", incomingUrl.protocol.replace(":", ""));
  headers.set("x-forwarded-for", buildForwardedFor(request));
  headers.delete("cf-connecting-ip");
  headers.delete("cf-ray");
  headers.delete("cf-visitor");
  headers.delete("x-real-ip");

  if (route.stripAuthorization) headers.delete("authorization");
  if (!route.forwardCookie) {
    if (route.kind === "frontend-static" || route.kind === "frontend-asset-fallback") {
      headers.delete("cookie");
    }
  }

  if (route.disableCfCache) {
    headers.set("cache-control", "no-store");
  }

  if (route.origin === "api") {
    const edgeHost = incomingUrl.hostname.toLowerCase();
    headers.set("x-ghostcache-edge-host", edgeHost);

    const edgeSecret = optionalEnv(env, "EDGE_SHARED_SECRET");
    if (edgeSecret) {
      headers.set("x-ghostcache-edge-auth", edgeSecret);
    } else {
      headers.delete("x-ghostcache-edge-auth");
    }
  }

  return headers;
}

function buildForwardedFor(request) {
  const prior = request.headers.get("x-forwarded-for");
  const clientIp = request.headers.get("cf-connecting-ip");
  if (prior && clientIp) return `${prior}, ${clientIp}`;
  return prior || clientIp || "";
}

function cfOptionsFor(route) {
  if (route.disableCfCache) {
    return {
      cacheTtl: 0,
      cacheEverything: false,
    };
  }
  return undefined;
}

function canHaveBody(method) {
  return !["GET", "HEAD"].includes(String(method || "").toUpperCase());
}

function jsonError(status, message, requestId) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });
}
