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
const TUTORIAL_MEDIA_PATHS = new Map([
  [
    "/tutorials/create-and-navigate-mind-maps.mp4",
    "tutorials/create-and-navigate-mind-maps.mp4",
  ],
  [
    "/tutorials/send-encrypted-messages.mp4",
    "tutorials/send-encrypted-messages.mp4",
  ],
  [
    "/tutorials/build-and-analyze-mind-maps.mp4",
    "tutorials/build-and-analyze-mind-maps.mp4",
  ],
]);
const PUBLIC_MEDIA_CACHE_CONTROL = "public, max-age=86400";
const PUBLIC_DISCOVERY_ROUTES = new Map([
  ["/robots.txt", "robots"],
  ["/sitemap.xml", "sitemap"],
]);
const PUBLIC_DISCOVERY_CACHE_CONTROL = "public, max-age=3600";
const EDGE_ZONE = "ghostcache.app";
const AWS_FRONTEND_HOST = "aws-dev.ghostcache.app";
const CANONICAL_FRONTEND_HOSTS = new Set([EDGE_ZONE, `www.${EDGE_ZONE}`]);
const RUNTIME_CONFIG_PATH = "/runtime-config.js";
const RUNTIME_HEALTH_PATH = "/.well-known/ghostcache/runtime-health";
const RUNTIME_EAST_HEALTH_PATH = "/.well-known/ghostcache/runtime-health/east";
const AWS_WEST_READ_EXACT_PATHS = new Set([
  "/health",
  "/health/ready",
  "/api/activities",
  "/api/connections/accepted",
  "/api/connections/pending",
  "/api/e2ee/backup",
  "/api/feed",
  "/api/live-feed",
  "/api/notifications",
  "/api/public-config",
  "/api/recent-connections",
  "/api/search-users",
  "/api/stories",
  "/api/user-activity",
  "/api/user-info",
]);
const AWS_WEST_READ_PREFIXES = [
  "/api/accounts/",
  "/api/agent/aac/runs/",
  "/api/e2ee/backup/",
  "/api/feed/",
  "/api/keys/",
  "/api/maps/view/",
  "/api/media/jobs/",
  "/api/messages/",
  "/api/shared-feed/",
  "/api/stories/",
  "/api/subscription-cancellations/",
  "/api/users/",
  "/media/",
];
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

  if (route.kind === "tutorial-media") {
    return tutorialMediaResponse(request, env, requestId, route);
  }

  if (isCanonicalFrontendHost(url.hostname) && selectedPrimaryRuntime(env) === "maintenance") {
    return maintenanceResponse(request, requestId);
  }

  if (route.kind === "runtime-config") {
    return runtimeConfigResponse(request, env, requestId, url);
  }

  if (route.kind === "source-map-not-found") {
    return new Response(null, {
      status: 404,
      headers: {
        "cache-control": "no-store, max-age=0",
        "x-content-type-options": "nosniff",
        "x-ghostcache-route": route.routeLabel,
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
      target: resolveOriginTarget(env, route.origin, url, {
        awsOriginRole: selectAwsOriginRole(request, route, url, env),
      }),
    });
  }

  return proxyRequest(request, {
    env,
    requestId,
    route,
    target: resolveOriginTarget(env, route.origin, url, {
      awsOriginRole: selectAwsOriginRole(request, route, url, env),
    }),
  });
}

function classifyRoute(request, url) {
  const { pathname } = url;
  const isPost = request.method.toUpperCase() === "POST";
  const isFrontendRead = isReadMethod(request.method);
  const isNavigation = isNavigationRequest(request);

  if (pathname === "/healthz") {
    return { kind: "health" };
  }

  const tutorialMediaKey = TUTORIAL_MEDIA_PATHS.get(pathname);
  if (tutorialMediaKey) {
    return {
      kind: "tutorial-media",
      objectKey: tutorialMediaKey,
      routeLabel: "tutorial-media",
    };
  }

  if (pathname === RUNTIME_CONFIG_PATH) {
    return { kind: "runtime-config", routeLabel: "runtime-config" };
  }

  if (pathname === RUNTIME_HEALTH_PATH || pathname === RUNTIME_EAST_HEALTH_PATH) {
    return {
      kind: "runtime-health",
      origin: "api",
      rewritePath: "/health",
      noStore: true,
      disableCfCache: true,
      stripAuthorization: true,
      routeLabel: pathname === RUNTIME_EAST_HEALTH_PATH ? "runtime-health-east" : "runtime-health",
      forceAwsEast: pathname === RUNTIME_EAST_HEALTH_PATH,
    };
  }

  if (isSourceMapPath(pathname)) {
    return {
      kind: "source-map-not-found",
      routeLabel: "source-map-not-found",
    };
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

  if (pathname === "/login" && isFrontendRead) {
    return frontendShellRoute("frontend-shell");
  }

  if (pathname === "/logout" && isPost) {
    return apiCompatRoute("/api/logout", "compat-logout");
  }

  if (pathname === "/logout" && isFrontendRead) {
    return frontendShellRoute("frontend-shell");
  }

  if (pathname === "/user-info") {
    if (isNavigation) return frontendShellRoute("user-info-navigation");
    return apiCompatRoute("/api/user-info", "compat-user-info");
  }

  if (pathname === "/auth/csrf") {
    if (isNavigation) return frontendShellRoute("auth-csrf-navigation");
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

  if (pathname.startsWith("/maps/view/") && isFrontendRead) {
    return frontendShellRoute("maps-view");
  }

  const publicDiscoveryLabel = PUBLIC_DISCOVERY_ROUTES.get(pathname);
  if (publicDiscoveryLabel) {
    // Cloudflare may answer GET /robots.txt at the zone layer when its managed
    // robots feature is enabled. Keep direct Worker behavior deterministic:
    // preserve the source-owned path and use frontend assets, never the SPA.
    return {
      kind: "frontend-discovery",
      origin: "frontend",
      preservePath: true,
      cacheControl: PUBLIC_DISCOVERY_CACHE_CONTROL,
      stripAuthorization: true,
      routeLabel: publicDiscoveryLabel,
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
    if (isNavigation) return frontendShellRoute("frontend-navigation");
    return {
      kind: "api-compat-prefix",
      origin: "api",
      rewritePath: `/api${pathname}`,
      noStore: true,
      disableCfCache: true,
      routeLabel: "api-prefix-fallback",
    };
  }

  if (looksLikeFrontendAsset(pathname)) {
    return frontendResourceRoute("frontend-asset-fallback");
  }

  if ((pathname === "/" && isFrontendRead) || isNavigation) {
    return frontendShellRoute("frontend-shell");
  }

  return frontendResourceRoute("frontend-resource");
}

async function tutorialMediaResponse(request, env, requestId, route) {
  const method = request.method.toUpperCase();
  if (!isReadMethod(method)) {
    return new Response(null, {
      status: 405,
      headers: {
        allow: "GET, HEAD",
        "cache-control": "no-store, max-age=0",
        "x-request-id": requestId,
      },
    });
  }

  const bucket = env.PUBLIC_MEDIA;
  if (!bucket || typeof bucket.get !== "function" || typeof bucket.head !== "function") {
    throw new Error("Missing required R2 binding: PUBLIC_MEDIA");
  }

  const hasRangeRequest = method === "GET" && request.headers.has("range");
  const object = method === "HEAD"
    ? await bucket.head(route.objectKey)
    : await bucket.get(route.objectKey, hasRangeRequest
      ? { range: request.headers }
      : undefined);

  if (object === null) {
    return new Response(null, {
      status: 404,
      headers: {
        "cache-control": "no-store, max-age=0",
        "x-content-type-options": "nosniff",
        "x-ghostcache-route": route.routeLabel,
        "x-request-id": requestId,
      },
    });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", PUBLIC_MEDIA_CACHE_CONTROL);
  headers.set("content-type", headers.get("content-type") || "video/mp4");
  headers.set("etag", object.httpEtag);
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-ghostcache-route", route.routeLabel);
  headers.set("x-request-id", requestId);

  let status = 200;
  if (hasRangeRequest && object.range) {
    const offset = object.range.offset || 0;
    const length = object.range.length || Math.max(0, object.size - offset);
    headers.set("content-length", String(length));
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    status = 206;
  } else {
    headers.set("content-length", String(object.size));
  }

  return new Response(method === "HEAD" ? null : object.body, {
    status,
    headers,
  });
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

function frontendShellRoute(label) {
  return {
    kind: "frontend-shell",
    origin: "frontend",
    rewritePath: "/index.html",
    noStore: true,
    disableCfCache: true,
    routeLabel: label,
  };
}

function frontendResourceRoute(label) {
  return {
    kind: "frontend-resource",
    origin: "frontend",
    preservePath: true,
    noStore: true,
    disableCfCache: true,
    routeLabel: label,
  };
}

function isSourceMapPath(pathname) {
  let candidate = String(pathname || "");

  // Decode a bounded number of times so encoded suffixes cannot bypass the
  // edge policy while malformed paths still fail safely through normal routing.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (/\.map\/?$/i.test(candidate)) return true;
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) return false;
      candidate = decoded;
    } catch {
      return false;
    }
  }

  return /\.map\/?$/i.test(candidate);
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

function selectedPrimaryRuntime(env) {
  const value = String(env.PRIMARY_RUNTIME || "").trim().toLowerCase();
  if (value === "aws") return "aws";
  if (env.DATABASE_TOPOLOGY === "external-shared-primary") {
    // A timeout or invalid control value cannot transfer database authority.
    // Stay closed until the handoff controller explicitly selects a runtime.
    return value === "fly" ? "fly" : "maintenance";
  }

  const maintenanceMatch = /^maintenance:(\d+)$/.exec(value);
  if (maintenanceMatch && Number(maintenanceMatch[1]) > Math.floor(Date.now() / 1000)) {
    return "maintenance";
  }

  return "fly";
}

function isCanonicalFrontendHost(hostname) {
  return CANONICAL_FRONTEND_HOSTS.has(String(hostname || "").toLowerCase());
}

function usesAwsRuntime(requestUrl, env) {
  const incomingUrl = requestUrl instanceof URL ? requestUrl : new URL(String(requestUrl));
  const hostname = incomingUrl.hostname.toLowerCase();
  if (hostname === AWS_FRONTEND_HOST) return true;
  return isCanonicalFrontendHost(hostname) && selectedPrimaryRuntime(env) === "aws";
}

function maintenanceResponse(request, requestId) {
  const body = "GhostCache is temporarily unavailable while routing is switched.\n";
  return new Response(request.method.toUpperCase() === "HEAD" ? null : body, {
    status: 503,
    headers: {
      "cache-control": "no-store, max-age=0",
      "content-type": "text/plain; charset=utf-8",
      "retry-after": "30",
      "x-content-type-options": "nosniff",
      "x-ghostcache-route": "runtime-maintenance",
      "x-ghostcache-runtime": "maintenance",
      "x-request-id": requestId,
    },
  });
}

function runtimeConfigFor(requestUrl, env) {
  if (usesAwsRuntime(requestUrl, env)) {
    return {
      runtime: "aws",
      apiBase: "/api",
      webSocketBase: "/ws",
      csrfCookieName: env.DATABASE_TOPOLOGY === "external-shared-primary" ? "csrf_token" : "csrf_token_aws_dev",
    };
  }

  return {
    runtime: "fly",
    apiBase: "/api",
    webSocketBase: "/ws",
    csrfCookieName: "csrf_token",
  };
}

function runtimeConfigResponse(request, env, requestId, requestUrl) {
  if (!isReadMethod(request.method)) {
    return new Response(null, {
      status: 405,
      headers: {
        allow: "GET, HEAD",
        "cache-control": "no-store, max-age=0",
        "x-request-id": requestId,
      },
    });
  }

  const config = runtimeConfigFor(requestUrl, env);
  const body = `globalThis.__GHOSTCACHE_RUNTIME__=${JSON.stringify(config)};\n`;
  return new Response(request.method.toUpperCase() === "HEAD" ? null : body, {
    status: 200,
    headers: {
      "cache-control": "no-store, max-age=0",
      "content-type": "application/javascript; charset=utf-8",
      "cross-origin-resource-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-ghostcache-route": "runtime-config",
      "x-ghostcache-runtime": config.runtime,
      "x-request-id": requestId,
    },
  });
}

function requireHostnameEnv(env, key) {
  const value = requireEnv(env, key).toLowerCase();
  const isInEdgeZone = value === EDGE_ZONE || value.endsWith(`.${EDGE_ZONE}`);
  if (
    value === AWS_FRONTEND_HOST ||
    !isInEdgeZone ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(value) ||
    value.includes("..")
  ) {
    throw new Error(`Invalid hostname env: ${key}`);
  }
  return value;
}

function resolveOriginTarget(env, originName, requestUrl, options = {}) {
  if (originName === "api") {
    const incomingUrl = requestUrl instanceof URL ? requestUrl : new URL(String(requestUrl));
    if (usesAwsRuntime(incomingUrl, env)) {
      const eastOriginHost = requireAwsEastOriginHost(env);
      if (options.awsOriginRole === "west") {
        return {
          ...urlOriginTarget(incomingUrl.origin, requireHostnameEnv(env, "AWS_WEST_ORIGIN_HOST")),
          originRole: "west-read",
          originRegion: "us-west-1",
          fallback: {
            ...urlOriginTarget(incomingUrl.origin, eastOriginHost),
            originRole: "east-fallback",
            originRegion: "us-east-1",
          },
        };
      }
      return {
        ...urlOriginTarget(incomingUrl.origin, eastOriginHost),
        originRole: "east",
        originRegion: "us-east-1",
      };
    }
    return urlOriginTarget(requireEnv(env, "API_URL"));
  }

  if (originName !== "frontend") {
    throw new Error(`Unsupported origin: ${originName}`);
  }

  const service = env.FRONTEND_SERVICE;
  if (!service || typeof service.fetch !== "function") {
    throw new Error("Missing required service binding: FRONTEND_SERVICE");
  }

  return {
    kind: "service",
    fetch: (request) => service.fetch(request),
  };
}

function requireAwsEastOriginHost(env) {
  if (optionalEnv(env, "AWS_EAST_ORIGIN_HOST")) {
    return requireHostnameEnv(env, "AWS_EAST_ORIGIN_HOST");
  }
  return requireHostnameEnv(env, "AWS_ORIGIN_HOST");
}

function selectAwsOriginRole(request, route, requestUrl, env = {}) {
  // The first shared-Neon rollout has one AWS compute cell, not an RDS
  // read-replica topology. Do not send reads into a retained legacy West cell.
  if (env.DATABASE_TOPOLOGY === "external-shared-primary") return "east";
  const incomingUrl = requestUrl instanceof URL ? requestUrl : new URL(String(requestUrl));
  if (
    !usesAwsRuntime(incomingUrl, env) ||
    route.origin !== "api" ||
    route.kind === "websocket" ||
    !isReadMethod(request.method)
  ) {
    return "east";
  }

  if (route.forceAwsEast) return "east";

  const effectivePath = route.rewritePath || incomingUrl.pathname;
  if (AWS_WEST_READ_EXACT_PATHS.has(effectivePath)) return "west";
  if (AWS_WEST_READ_PREFIXES.some((prefix) => effectivePath.startsWith(prefix))) return "west";
  return "east";
}

function urlOriginTarget(origin, resolveOverride = "") {
  const normalizedOrigin = String(origin).replace(/\/+$/, "");
  return {
    kind: "url",
    baseUrl: normalizedOrigin,
    resolveOverride,
    fetch: (request, init) => fetch(request, init),
  };
}

function isWebSocketRequest(request) {
  return request.headers.get("upgrade")?.toLowerCase() === "websocket";
}

function isReadMethod(method) {
  return ["GET", "HEAD"].includes(String(method || "").toUpperCase());
}

function isNavigationRequest(request) {
  if (!isReadMethod(request.method)) return false;

  const fetchMode = request.headers.get("sec-fetch-mode")?.toLowerCase();
  const fetchDestination = request.headers.get("sec-fetch-dest")?.toLowerCase();
  if (fetchMode === "navigate" || fetchDestination === "document") return true;

  return request.headers.get("accept")
    ?.split(",")
    .some((value) => value.trim().toLowerCase().startsWith("text/html")) || false;
}

function matchesApiCompatPath(pathname) {
  const parts = pathname.replace(/^\/+/, "").split("/");
  return API_COMPAT_PREFIXES.includes(parts[0]);
}

function looksLikeFrontendAsset(pathname) {
  const finalSegment = pathname.split("/").pop();
  return Boolean(finalSegment && finalSegment.includes("."));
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

async function proxyRequest(request, { env, requestId, route, target }) {
  const incomingUrl = new URL(request.url);
  const headers = buildProxyHeaders(request, requestId, route, incomingUrl, env);
  const fetchTarget = async (selectedTarget) => {
    const upstreamUrl = new URL(selectedTarget.kind === "service" ? incomingUrl.origin : selectedTarget.baseUrl);
    upstreamUrl.pathname = route.preservePath
      ? incomingUrl.pathname
      : route.rewritePath || incomingUrl.pathname;
    upstreamUrl.search = incomingUrl.search;

    const upstreamRequest = new Request(upstreamUrl.toString(), {
      method: request.method,
      headers,
      body: canHaveBody(request.method) ? request.body : undefined,
      redirect: "manual",
    });
    const cf = cfOptionsFor(route, selectedTarget);
    return selectedTarget.fetch(upstreamRequest, cf ? { cf } : undefined);
  };

  let selectedTarget = target;
  let upstreamResponse;
  try {
    upstreamResponse = await fetchTarget(selectedTarget);
  } catch (error) {
    if (!target.fallback) throw error;
    selectedTarget = target.fallback;
    upstreamResponse = await fetchTarget(selectedTarget);
  }

  if (target.fallback && selectedTarget === target && shouldFailReadBackToEast(upstreamResponse.status)) {
    selectedTarget = target.fallback;
    upstreamResponse = await fetchTarget(selectedTarget);
  }

  const responseHeaders = new Headers(upstreamResponse.headers);
  responseHeaders.set("x-request-id", requestId);
  responseHeaders.set("x-ghostcache-route", route.routeLabel || route.kind);
  if (selectedTarget.originRole) {
    responseHeaders.set("x-ghostcache-origin-role", selectedTarget.originRole);
    responseHeaders.set("x-ghostcache-origin-region", selectedTarget.originRegion);
  }

  applyResponseCachePolicy(responseHeaders, route, upstreamResponse.status);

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

function shouldFailReadBackToEast(status) {
  return status === 401 || status === 404 || status === 421 || status >= 500;
}

async function proxyWebSocket(request, { env, requestId, route, target }) {
  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(target.baseUrl);
  upstreamUrl.pathname = route.preservePath
    ? incomingUrl.pathname
    : route.rewritePath || incomingUrl.pathname;
  upstreamUrl.search = incomingUrl.search;

  const headers = buildProxyHeaders(request, requestId, route, incomingUrl, env);

  const cf = target.resolveOverride
    ? { resolveOverride: target.resolveOverride }
    : undefined;
  return target.fetch(upstreamUrl.toString(), {
    method: request.method,
    headers,
    redirect: "manual",
    ...(cf ? { cf } : {}),
  });
}

function buildProxyHeaders(request, requestId, route, incomingUrl, env) {
  const headers = new Headers(request.headers);
  const clientIp = request.headers.get("cf-connecting-ip")?.trim() || "";
  headers.set("x-request-id", requestId);
  headers.set("x-forwarded-host", incomingUrl.host);
  headers.set("x-forwarded-proto", incomingUrl.protocol.replace(":", ""));
  if (clientIp) {
    headers.set("x-forwarded-for", clientIp);
  } else {
    headers.delete("x-forwarded-for");
  }
  headers.delete("cf-connecting-ip");
  headers.delete("cf-ray");
  headers.delete("cf-visitor");
  headers.delete("x-real-ip");
  headers.delete("x-ghostcache-client-ip");

  if (route.origin === "frontend") {
    headers.delete("authorization");
    headers.delete("cookie");
    headers.delete("x-ghostcache-edge-auth");
    headers.delete("x-ghostcache-edge-host");
  } else if (route.stripAuthorization) {
    headers.delete("authorization");
  }

  if (route.disableCfCache) {
    headers.set("cache-control", "no-store");
  }

  if (route.origin === "api") {
    const edgeHost = incomingUrl.hostname.toLowerCase();
    headers.set("x-ghostcache-edge-host", edgeHost);
    if (clientIp) headers.set("x-real-ip", clientIp);

    const edgeSecret = optionalEnv(env, "EDGE_SHARED_SECRET");
    if (edgeSecret) {
      headers.set("x-ghostcache-edge-auth", edgeSecret);
    } else {
      headers.delete("x-ghostcache-edge-auth");
    }
  }

  return headers;
}

function applyResponseCachePolicy(headers, route, status) {
  if (route.noStore) {
    setNoStore(headers, true);
    return;
  }

  if (!route.cacheControl) return;

  if (isSuccessfulCacheStatus(status)) {
    headers.set("cache-control", route.cacheControl);
    return;
  }

  setNoStore(headers, false);
}

function isSuccessfulCacheStatus(status) {
  return (status >= 200 && status < 300) || status === 304;
}

function setNoStore(headers, isPrivate) {
  headers.set("cache-control", `no-store, ${isPrivate ? "private, " : ""}max-age=0`);
  headers.set("pragma", "no-cache");
  headers.set("expires", "0");
}

function cfOptionsFor(route, target) {
  const options = {};
  if (route.disableCfCache) {
    options.cacheTtl = 0;
    options.cacheEverything = false;
  }
  if (target?.resolveOverride) {
    options.resolveOverride = target.resolveOverride;
  }
  return Object.keys(options).length > 0 ? options : undefined;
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

export {
  applyResponseCachePolicy,
  classifyRoute,
  isNavigationRequest,
  resolveOriginTarget,
  runtimeConfigFor,
  selectAwsOriginRole,
  selectedPrimaryRuntime,
};
