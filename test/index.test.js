import assert from "node:assert/strict";
import test from "node:test";

import worker, {
  classifyRoute,
  resolveOriginTarget,
  runtimeConfigFor,
  selectAwsOriginRole,
  selectedPrimaryRuntime,
} from "../src/index.js";

const API_URL = "https://api.example.test";
const AWS_EAST_ORIGIN_HOST = "aws-origin-dev.ghostcache.app";
const AWS_WEST_ORIGIN_HOST = "aws-origin-us-west-1-dev.ghostcache.app";

test("shared database maintenance never expires into an unauthorized runtime", () => {
  const env = { DATABASE_TOPOLOGY: "external-shared-primary" };
  for (const value of ["", "unexpected", "maintenance", "maintenance:1"]) {
    assert.equal(selectedPrimaryRuntime({ ...env, PRIMARY_RUNTIME: value }), "maintenance");
  }
  assert.equal(selectedPrimaryRuntime({ ...env, PRIMARY_RUNTIME: "fly" }), "fly");
  assert.equal(selectedPrimaryRuntime({ ...env, PRIMARY_RUNTIME: "aws" }), "aws");
});

test("shared database AWS reads stay on the compute-only owner cell", () => {
  const req = request("/api/connections/accepted");
  assert.equal(selectAwsOriginRole(req, classifyRoute(req, new URL(req.url)), new URL(req.url), {
    DATABASE_TOPOLOGY: "external-shared-primary", PRIMARY_RUNTIME: "aws",
  }), "east");
});

test("shared compute keeps the same CSRF cookie through both switch directions", () => {
  const env = { DATABASE_TOPOLOGY: "external-shared-primary" };
  for (const runtime of ["fly", "aws"]) {
    assert.equal(runtimeConfigFor(new URL("https://ghostcache.app"), {
      ...env, PRIMARY_RUNTIME: runtime,
    }).csrfCookieName, "csrf_token");
  }
  assert.equal(runtimeConfigFor(new URL("https://aws-dev.ghostcache.app"), env).csrfCookieName, "csrf_token");
});

function request(path, options = {}) {
  return requestForHost("ghostcache.app", path, options);
}

function requestForHost(host, path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("x-request-id", options.requestId || "test-request-id");
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", "198.51.100.10");
  return new Request(`https://${host}${path}`, {
    ...options,
    headers,
  });
}

function serviceBinding(responder = () => new Response("ok")) {
  const requests = [];
  return {
    requests,
    async fetch(upstreamRequest) {
      requests.push(upstreamRequest);
      return responder(upstreamRequest);
    },
  };
}

function r2Object(body, options = {}) {
  const bytes = new TextEncoder().encode(body);
  return {
    body: new Response(bytes).body,
    httpEtag: '"tutorial-etag"',
    range: options.range,
    size: options.size || bytes.byteLength,
    writeHttpMetadata(headers) {
      headers.set("content-type", "video/mp4");
    },
  };
}

function publicMediaBinding() {
  const calls = [];
  const object = r2Object("video-data");
  return {
    calls,
    async get(key, options) {
      calls.push({ method: "get", key, options });
      if (options?.range) {
        return r2Object("deo", {
          range: { offset: 2, length: 3 },
          size: object.size,
        });
      }
      return object;
    },
    async head(key) {
      calls.push({ method: "head", key });
      return {
        ...object,
        body: undefined,
        range: { offset: 0, length: object.size },
      };
    },
  };
}

test("tutorial MP4 is served from R2 without reaching an application origin", async () => {
  const publicMedia = publicMediaBinding();

  const response = await worker.fetch(request("/tutorials/create-and-navigate-mind-maps.mp4"), {
    PUBLIC_MEDIA: publicMedia,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "video-data");
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("cache-control"), "public, max-age=86400");
  assert.equal(response.headers.get("x-ghostcache-route"), "tutorial-media");
  assert.deepEqual(publicMedia.calls, [{
    method: "get",
    key: "tutorials/create-and-navigate-mind-maps.mp4",
    options: undefined,
  }]);
});

test("encrypted messaging tutorial resolves to its R2 object", async () => {
  const publicMedia = publicMediaBinding();

  const response = await worker.fetch(request("/tutorials/send-encrypted-messages.mp4"), {
    PUBLIC_MEDIA: publicMedia,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.deepEqual(publicMedia.calls, [{
    method: "get",
    key: "tutorials/send-encrypted-messages.mp4",
    options: undefined,
  }]);
});

test("mind-map analysis tutorial resolves to its R2 object", async () => {
  const publicMedia = publicMediaBinding();

  const response = await worker.fetch(request("/tutorials/build-and-analyze-mind-maps.mp4"), {
    PUBLIC_MEDIA: publicMedia,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.deepEqual(publicMedia.calls, [{
    method: "get",
    key: "tutorials/build-and-analyze-mind-maps.mp4",
    options: undefined,
  }]);
});

test("tutorial MP4 supports browser range and metadata requests", async () => {
  const publicMedia = publicMediaBinding();
  const rangeResponse = await worker.fetch(request("/tutorials/create-and-navigate-mind-maps.mp4", {
    headers: { range: "bytes=2-4" },
  }), { PUBLIC_MEDIA: publicMedia }, {});

  assert.equal(rangeResponse.status, 206);
  assert.equal(await rangeResponse.text(), "deo");
  assert.equal(rangeResponse.headers.get("content-range"), "bytes 2-4/10");
  assert.equal(rangeResponse.headers.get("content-length"), "3");
  assert.equal(publicMedia.calls[0].options.range.get("range"), "bytes=2-4");

  const headResponse = await worker.fetch(request("/tutorials/create-and-navigate-mind-maps.mp4", {
    method: "HEAD",
  }), { PUBLIC_MEDIA: publicMedia }, {});

  assert.equal(headResponse.status, 200);
  assert.equal(await headResponse.text(), "");
  assert.equal(headResponse.headers.get("content-length"), "10");
  assert.equal(publicMedia.calls[1].method, "head");
});

test("tutorial media rejects writes", async () => {
  const response = await worker.fetch(request("/tutorials/create-and-navigate-mind-maps.mp4", {
    method: "POST",
  }), { PUBLIC_MEDIA: publicMediaBinding() }, {});

  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD");
});

test("frontend service binding is preferred and SPA navigations request index.html", async () => {
  const frontend = serviceBinding(() => new Response("shell", {
    headers: { "content-type": "text/html" },
  }));

  const response = await worker.fetch(request("/dashboard?tab=recent", {
    headers: {
      accept: "text/html,application/xhtml+xml",
      authorization: "Bearer should-not-leak",
      cookie: "csrf_token=should-not-leak",
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
    },
  }), {
    API_URL,
    FRONTEND_SERVICE: frontend,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-ghostcache-route"), "frontend-shell");
  assert.equal(response.headers.get("cache-control"), "no-store, private, max-age=0");
  assert.equal(frontend.requests.length, 1);

  const upstream = frontend.requests[0];
  assert.equal(new URL(upstream.url).origin, "https://ghostcache.app");
  assert.equal(new URL(upstream.url).pathname, "/index.html");
  assert.equal(new URL(upstream.url).search, "?tab=recent");
  assert.equal(upstream.headers.get("authorization"), null);
  assert.equal(upstream.headers.get("cookie"), null);
  assert.equal(upstream.headers.get("x-forwarded-host"), "ghostcache.app");
  assert.equal(upstream.headers.get("x-forwarded-proto"), "https");
});

test("frontend requests require the private service binding", async () => {
  await assert.rejects(worker.fetch(request("/", {
    headers: { accept: "text/html" },
  }), {
    API_URL,
  }, {}), /Missing required service binding: FRONTEND_SERVICE/);
});

test("frontend service errors propagate without crossing the origin boundary", async () => {
  const frontend = serviceBinding(() => {
    throw new Error("binding unavailable");
  });
  await assert.rejects(worker.fetch(request("/settings?tab=security", {
    headers: {
      accept: "text/html",
      authorization: "Bearer should-not-leak",
      cookie: "csrf_token=should-not-leak",
    },
  }), {
    API_URL,
    FRONTEND_SERVICE: frontend,
  }, {}), /binding unavailable/);
});

test("missing immutable assets stay 404, do not fail over, and are changed to no-store", async (t) => {
  const originalFetch = globalThis.fetch;
  let fallbackCalls = 0;
  globalThis.fetch = async () => {
    fallbackCalls += 1;
    return new Response("unexpected fallback");
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const frontend = serviceBinding(() => new Response("missing", {
    status: 404,
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  }));

  const response = await worker.fetch(request("/assets/missing.js", {
    headers: {
      accept: "*/*",
      authorization: "Bearer should-not-leak",
      cookie: "csrf_token=should-not-leak",
      "sec-fetch-dest": "script",
      "sec-fetch-mode": "no-cors",
    },
  }), {
    API_URL,
    FRONTEND_SERVICE: frontend,
  }, {});

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  assert.equal(new URL(frontend.requests[0].url).pathname, "/assets/missing.js");
  assert.equal(frontend.requests[0].headers.get("authorization"), null);
  assert.equal(frontend.requests[0].headers.get("cookie"), null);
  assert.equal(fallbackCalls, 0);
});

test("successful versioned assets retain immutable caching", async () => {
  const frontend = serviceBinding(() => new Response("asset", { status: 200 }));

  const response = await worker.fetch(request("/assets/app-123.js"), {
    API_URL,
    FRONTEND_SERVICE: frontend,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("source map paths return 404 without reaching the frontend service", async () => {
  const frontend = serviceBinding(() => {
    throw new Error("source map requests must not reach the frontend binding");
  });
  const paths = [
    "/assets/app-123.js.map",
    "/assets/styles.css.MAP?cache=1",
    "/assets/app.js%2Emap",
    "/assets/app.js%252Emap",
  ];

  for (const path of paths) {
    const response = await worker.fetch(request(path), {
      API_URL,
      FRONTEND_SERVICE: frontend,
    }, {});

    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-ghostcache-route"), "source-map-not-found");
  }

  assert.equal(frontend.requests.length, 0);
});

test("navigation signals resolve API compatibility path collisions", () => {
  const navigation = request("/password-reset/token", {
    headers: {
      accept: "text/html",
      "sec-fetch-mode": "navigate",
    },
  });
  const apiFetch = request("/password-reset/token", {
    headers: { accept: "application/json" },
  });
  const explicitApiNavigation = request("/api/password-reset/token", {
    headers: {
      accept: "text/html",
      "sec-fetch-mode": "navigate",
    },
  });

  const navigationRoute = classifyRoute(navigation, new URL(navigation.url));
  const apiFetchRoute = classifyRoute(apiFetch, new URL(apiFetch.url));
  const explicitApiRoute = classifyRoute(explicitApiNavigation, new URL(explicitApiNavigation.url));

  assert.equal(navigationRoute.origin, "frontend");
  assert.equal(navigationRoute.rewritePath, "/index.html");
  assert.equal(apiFetchRoute.origin, "api");
  assert.equal(apiFetchRoute.rewritePath, "/api/password-reset/token");
  assert.equal(explicitApiRoute.origin, "api");
  assert.equal(explicitApiRoute.preservePath, true);
});

test("file-like navigations keep their path so missing assets do not become the SPA", () => {
  const assetNavigation = request("/missing.js", {
    headers: {
      accept: "text/html",
      "sec-fetch-mode": "navigate",
    },
  });

  const route = classifyRoute(assetNavigation, new URL(assetNavigation.url));

  assert.equal(route.origin, "frontend");
  assert.equal(route.preservePath, true);
  assert.equal(route.rewritePath, undefined);
});

test("robots and sitemap use the explicit frontend discovery route", () => {
  for (const [path, routeLabel] of [
    ["/robots.txt", "robots"],
    ["/sitemap.xml", "sitemap"],
  ]) {
    const navigation = request(path, {
      headers: {
        accept: "text/html",
        "sec-fetch-mode": "navigate",
      },
    });

    const route = classifyRoute(navigation, new URL(navigation.url));

    assert.equal(route.kind, "frontend-discovery");
    assert.equal(route.origin, "frontend");
    assert.equal(route.preservePath, true);
    assert.equal(route.rewritePath, undefined);
    assert.equal(route.noStore, undefined);
    assert.equal(route.disableCfCache, undefined);
    assert.equal(route.cacheControl, "public, max-age=3600");
    assert.equal(route.routeLabel, routeLabel);
  }
});

test("robots and sitemap preserve successful frontend responses and public caching", async () => {
  const documents = new Map([
    ["/robots.txt", {
      body: "User-agent: *\nDisallow:\n",
      contentType: "text/plain; charset=utf-8",
      routeLabel: "robots",
    }],
    ["/sitemap.xml", {
      body: "<?xml version=\"1.0\"?><urlset></urlset>",
      contentType: "application/xml; charset=utf-8",
      routeLabel: "sitemap",
    }],
  ]);
  const frontend = serviceBinding((upstreamRequest) => {
    const document = documents.get(new URL(upstreamRequest.url).pathname);
    assert.ok(document);
    return new Response(document.body, {
      status: 200,
      headers: {
        "content-type": document.contentType,
        "cache-control": "no-store",
      },
    });
  });

  for (const [path, document] of documents) {
    const response = await worker.fetch(request(`${path}?version=1`, {
      headers: {
        accept: document.contentType,
        authorization: "Bearer should-not-leak",
        cookie: "session=should-not-leak",
      },
    }), {
      API_URL,
      FRONTEND_SERVICE: frontend,
    }, {});

    assert.equal(response.status, 200);
    assert.equal(await response.text(), document.body);
    assert.equal(response.headers.get("content-type"), document.contentType);
    assert.equal(response.headers.get("cache-control"), "public, max-age=3600");
    assert.equal(response.headers.get("x-ghostcache-route"), document.routeLabel);
  }

  assert.equal(frontend.requests.length, documents.size);
  for (const upstream of frontend.requests) {
    assert.equal(upstream.headers.get("authorization"), null);
    assert.equal(upstream.headers.get("cookie"), null);
    assert.equal(new URL(upstream.url).search, "?version=1");
  }
});

test("missing discovery documents preserve the frontend status body and content type without caching", async () => {
  const frontend = serviceBinding(() => new Response("missing sitemap", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  }));

  const response = await worker.fetch(request("/sitemap.xml"), {
    API_URL,
    FRONTEND_SERVICE: frontend,
  }, {});

  assert.equal(response.status, 404);
  assert.equal(await response.text(), "missing sitemap");
  assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
  assert.equal(response.headers.get("x-ghostcache-route"), "sitemap");
  assert.equal(new URL(frontend.requests[0].url).pathname, "/sitemap.xml");
});

test("all frontend route classes strip credentials", async () => {
  const frontend = serviceBinding(() => new Response("ok"));
  const cases = [
    ["/dashboard", { accept: "text/html", "sec-fetch-mode": "navigate" }],
    ["/maps/view/public-id", { accept: "text/html" }],
    ["/asset-manifest.json", { accept: "application/json" }],
    ["/assets/app.js", { accept: "*/*" }],
    ["/robots.txt", { accept: "text/plain" }],
  ];

  for (const [path, routeHeaders] of cases) {
    await worker.fetch(request(path, {
      headers: {
        ...routeHeaders,
        authorization: "Bearer should-not-leak",
        cookie: "csrf_token=should-not-leak",
      },
    }), {
      API_URL,
      FRONTEND_SERVICE: frontend,
    }, {});
  }

  assert.equal(frontend.requests.length, cases.length);
  for (const upstream of frontend.requests) {
    assert.equal(upstream.headers.get("authorization"), null);
    assert.equal(upstream.headers.get("cookie"), null);
  }
});

test("non-navigation compatibility requests still use the API origin", async (t) => {
  const originalFetch = globalThis.fetch;
  const frontend = serviceBinding(() => {
    throw new Error("frontend binding must not receive API compatibility requests");
  });
  let upstreamRequest;
  globalThis.fetch = async (candidate) => {
    upstreamRequest = candidate;
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
    });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const response = await worker.fetch(request("/user/42", {
    headers: {
      accept: "application/json",
      cookie: "auth_session_cookie=session-value",
    },
  }), {
    API_URL,
    FRONTEND_SERVICE: frontend,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(new URL(upstreamRequest.url).origin, API_URL);
  assert.equal(new URL(upstreamRequest.url).pathname, "/api/user/42");
  assert.equal(upstreamRequest.headers.get("cookie"), "auth_session_cookie=session-value");
  assert.equal(frontend.requests.length, 0);
});

test("AWS read requests preserve the public host and resolve through the West origin alias", async (t) => {
  const originalFetch = globalThis.fetch;
  let upstreamRequest;
  let upstreamInit;
  globalThis.fetch = async (candidate, init) => {
    upstreamRequest = candidate;
    upstreamInit = init;
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
    });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const response = await worker.fetch(requestForHost("aws-dev.ghostcache.app", "/api/user-info", {
    headers: {
      accept: "application/json",
      cookie: "auth_session_cookie=aws-session",
      "x-forwarded-host": "attacker.example",
      "x-forwarded-for": "203.0.113.99",
      "x-ghostcache-client-ip": "203.0.113.100",
    },
  }), {
    API_URL,
    AWS_EAST_ORIGIN_HOST,
    AWS_WEST_ORIGIN_HOST,
  }, {});

  assert.equal(response.status, 200);
  assert.equal(new URL(upstreamRequest.url).origin, "https://aws-dev.ghostcache.app");
  assert.equal(upstreamRequest.headers.get("cookie"), "auth_session_cookie=aws-session");
  assert.equal(upstreamRequest.headers.get("x-forwarded-host"), "aws-dev.ghostcache.app");
  assert.equal(upstreamRequest.headers.get("x-ghostcache-edge-host"), "aws-dev.ghostcache.app");
  assert.equal(upstreamRequest.headers.get("cf-connecting-ip"), null);
  assert.equal(upstreamRequest.headers.get("x-forwarded-for"), "198.51.100.10");
  assert.equal(upstreamRequest.headers.get("x-real-ip"), "198.51.100.10");
  assert.equal(upstreamRequest.headers.get("x-ghostcache-client-ip"), null);
  assert.equal(upstreamInit.cf.resolveOverride, AWS_WEST_ORIGIN_HOST);
  assert.equal(upstreamInit.cf.cacheTtl, 0);
  assert.equal(response.headers.get("x-ghostcache-origin-role"), "west-read");
  assert.equal(response.headers.get("x-ghostcache-origin-region"), "us-west-1");
});

test("origin selection ignores spoofable forwarding headers", () => {
  const target = resolveOriginTarget(
    { API_URL, AWS_EAST_ORIGIN_HOST },
    "api",
    new URL("https://ghostcache.app/api/user-info"),
  );

  assert.equal(target.baseUrl, API_URL);
  assert.equal(target.resolveOverride, "");
});

test("canonical runtime selection defaults safely to Fly", () => {
  for (const value of [undefined, "", "fly", "unexpected", " AWS "]) {
    assert.equal(selectedPrimaryRuntime({ PRIMARY_RUNTIME: value }), value === " AWS " ? "aws" : "fly");
  }

  const target = resolveOriginTarget(
    { API_URL, AWS_EAST_ORIGIN_HOST, PRIMARY_RUNTIME: "unexpected" },
    "api",
    new URL("https://ghostcache.app/api/user-info"),
  );
  assert.equal(target.baseUrl, API_URL);
  assert.equal(target.resolveOverride, "");
});

test("canonical maintenance mode blocks access, expires to Fly, and leaves preview validation available", async () => {
  const activeMaintenance = `maintenance:${Math.floor(Date.now() / 1000) + 900}`;
  const expiredMaintenance = `maintenance:${Math.floor(Date.now() / 1000) - 1}`;
  assert.equal(selectedPrimaryRuntime({ PRIMARY_RUNTIME: activeMaintenance }), "maintenance");
  assert.equal(selectedPrimaryRuntime({ PRIMARY_RUNTIME: expiredMaintenance }), "fly");

  for (const candidate of [
    request("/"),
    request("/api/public-config"),
    requestForHost("www.ghostcache.app", "/runtime-config.js"),
  ]) {
    const response = await worker.fetch(candidate, { PRIMARY_RUNTIME: activeMaintenance }, {});
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.equal(response.headers.get("retry-after"), "30");
    assert.equal(response.headers.get("x-ghostcache-runtime"), "maintenance");
  }

  const health = await worker.fetch(request("/healthz"), { PRIMARY_RUNTIME: activeMaintenance }, {});
  assert.equal(health.status, 200);

  const preview = await worker.fetch(
    requestForHost("aws-dev.ghostcache.app", "/runtime-config.js"),
    { PRIMARY_RUNTIME: activeMaintenance },
    {},
  );
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("x-ghostcache-runtime"), "aws");
});

test("canonical runtime selection sends reads West and writes East when promoted", () => {
  const env = {
    API_URL,
    AWS_EAST_ORIGIN_HOST,
    AWS_WEST_ORIGIN_HOST,
    PRIMARY_RUNTIME: "aws",
  };
  const read = request("/api/feed");
  const write = request("/api/feed", { method: "POST" });

  assert.equal(selectAwsOriginRole(read, classifyRoute(read, new URL(read.url)), new URL(read.url), env), "west");
  assert.equal(selectAwsOriginRole(write, classifyRoute(write, new URL(write.url)), new URL(write.url), env), "east");

  const west = resolveOriginTarget(env, "api", new URL(read.url), { awsOriginRole: "west" });
  const east = resolveOriginTarget(env, "api", new URL(write.url), { awsOriginRole: "east" });
  assert.equal(west.baseUrl, "https://ghostcache.app");
  assert.equal(west.resolveOverride, AWS_WEST_ORIGIN_HOST);
  assert.equal(east.baseUrl, "https://ghostcache.app");
  assert.equal(east.resolveOverride, AWS_EAST_ORIGIN_HOST);
});

test("runtime health probes exercise West and forced East without authentication", async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (candidate, init) => {
    calls.push({ candidate, init });
    return new Response('{"status":"ok"}', {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const env = { API_URL, AWS_EAST_ORIGIN_HOST, AWS_WEST_ORIGIN_HOST };
  const westResponse = await worker.fetch(
    requestForHost("aws-dev.ghostcache.app", "/.well-known/ghostcache/runtime-health", {
      headers: { authorization: "Bearer must-not-forward" },
    }),
    env,
    {},
  );
  const eastResponse = await worker.fetch(
    requestForHost("aws-dev.ghostcache.app", "/.well-known/ghostcache/runtime-health/east"),
    env,
    {},
  );

  assert.equal(new URL(calls[0].candidate.url).pathname, "/health");
  assert.equal(calls[0].candidate.headers.get("authorization"), null);
  assert.equal(calls[0].init.cf.resolveOverride, AWS_WEST_ORIGIN_HOST);
  assert.equal(westResponse.headers.get("x-ghostcache-origin-role"), "west-read");
  assert.equal(new URL(calls[1].candidate.url).pathname, "/health");
  assert.equal(calls[1].init.cf.resolveOverride, AWS_EAST_ORIGIN_HOST);
  assert.equal(eastResponse.headers.get("x-ghostcache-origin-role"), "east");
});

test("AWS preview remains on AWS even when canonical traffic is on Fly", () => {
  const config = runtimeConfigFor(new URL("https://aws-dev.ghostcache.app/runtime-config.js"), {
    PRIMARY_RUNTIME: "fly",
  });
  assert.equal(config.runtime, "aws");
  assert.equal(config.apiBase, "/api");
});

test("runtime config advertises matching API, WebSocket, and CSRF settings without caching", async () => {
  const flyResponse = await worker.fetch(request("/runtime-config.js"), { API_URL }, {});
  assert.equal(flyResponse.status, 200);
  assert.equal(flyResponse.headers.get("cache-control"), "no-store, max-age=0");
  assert.equal(flyResponse.headers.get("x-ghostcache-runtime"), "fly");
  assert.match(await flyResponse.text(), /"runtime":"fly","apiBase":"\/api","webSocketBase":"\/ws","csrfCookieName":"csrf_token"/);
  assert.match(await (await worker.fetch(request("/runtime-config.js"), {
    API_URL,
    PRIMARY_RUNTIME: "aws",
  }, {})).text(), /"runtime":"aws","apiBase":"\/api","webSocketBase":"\/ws","csrfCookieName":"csrf_token_aws_dev"/);
});

test("AWS WebSocket target remains pinned to East", () => {
  const target = resolveOriginTarget(
    { API_URL, AWS_EAST_ORIGIN_HOST },
    "api",
    new URL("https://aws-dev.ghostcache.app/ws"),
  );

  assert.equal(target.baseUrl, "https://aws-dev.ghostcache.app");
  assert.equal(target.resolveOverride, AWS_EAST_ORIGIN_HOST);
  assert.equal(target.originRole, "east");
});

test("AWS origin override rejects URL-shaped, cross-zone, and malformed host values", () => {
  for (const invalid of [
    "https://aws-origin-dev.ghostcache.app",
    "aws-dev.ghostcache.app",
    "aws-origin-dev.example.com",
    "aws-origin-dev..ghostcache.app",
  ]) {
    assert.throws(() => resolveOriginTarget(
      { API_URL, AWS_EAST_ORIGIN_HOST: invalid },
      "api",
      new URL("https://aws-dev.ghostcache.app/api/user-info"),
    ), /Invalid hostname env: AWS_EAST_ORIGIN_HOST/);
  }
});

test("AWS read routing is allowlisted and fails closed to East", () => {
  const safeRead = requestForHost("aws-dev.ghostcache.app", "/api/stories");
  const statefulRead = requestForHost("aws-dev.ghostcache.app", "/api/auth/google/callback?code=test");
  const unknownRead = requestForHost("aws-dev.ghostcache.app", "/api/future-operation");
  const mutation = requestForHost("aws-dev.ghostcache.app", "/api/stories", { method: "POST" });

  assert.equal(
    selectAwsOriginRole(safeRead, classifyRoute(safeRead, new URL(safeRead.url)), new URL(safeRead.url)),
    "west",
  );
  for (const candidate of [statefulRead, unknownRead, mutation]) {
    assert.equal(
      selectAwsOriginRole(candidate, classifyRoute(candidate, new URL(candidate.url)), new URL(candidate.url)),
      "east",
    );
  }
});

test("AWS writes are pinned to East", async (t) => {
  const originalFetch = globalThis.fetch;
  let upstreamInit;
  globalThis.fetch = async (_candidate, init) => {
    upstreamInit = init;
    return new Response(null, { status: 202 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const response = await worker.fetch(requestForHost("aws-dev.ghostcache.app", "/api/stories", {
    method: "POST",
  }), {
    API_URL,
    AWS_EAST_ORIGIN_HOST,
    AWS_WEST_ORIGIN_HOST,
  }, {});

  assert.equal(response.status, 202);
  assert.equal(upstreamInit.cf.resolveOverride, AWS_EAST_ORIGIN_HOST);
  assert.equal(response.headers.get("x-ghostcache-origin-role"), "east");
});

test("failed, unauthorized, or replication-lagged West reads retry once against East", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  for (const westStatus of [401, 404, 503]) {
    const overrides = [];
    globalThis.fetch = async (_candidate, init) => {
      overrides.push(init.cf.resolveOverride);
      if (overrides.length === 1) return new Response("west unavailable", { status: westStatus });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const response = await worker.fetch(requestForHost("aws-dev.ghostcache.app", "/api/feed"), {
      API_URL,
      AWS_EAST_ORIGIN_HOST,
      AWS_WEST_ORIGIN_HOST,
    }, {});

    assert.deepEqual(overrides, [AWS_WEST_ORIGIN_HOST, AWS_EAST_ORIGIN_HOST]);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-ghostcache-origin-role"), "east-fallback");
    assert.equal(response.headers.get("x-ghostcache-origin-region"), "us-east-1");
  }
});

test("West origin override is validated independently", () => {
  assert.throws(() => resolveOriginTarget(
    {
      API_URL,
      AWS_EAST_ORIGIN_HOST,
      AWS_WEST_ORIGIN_HOST: "aws-origin-us-west-1.example.com",
    },
    "api",
    new URL("https://aws-dev.ghostcache.app/api/feed"),
    { awsOriginRole: "west" },
  ), /Invalid hostname env: AWS_WEST_ORIGIN_HOST/);
});

test("AWS WebSocket proxy applies the origin override and canonical client address", async (t) => {
  const originalFetch = globalThis.fetch;
  let upstreamUrl;
  let upstreamInit;
  globalThis.fetch = async (candidate, init) => {
    upstreamUrl = candidate;
    upstreamInit = init;
    return new Response(null, { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await worker.fetch(requestForHost("aws-dev.ghostcache.app", "/ws", {
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-key": "dGVzdC13ZWJzb2NrZXQta2V5",
      "sec-websocket-version": "13",
    },
  }), {
    API_URL,
    AWS_EAST_ORIGIN_HOST,
  }, {});

  assert.equal(new URL(upstreamUrl).origin, "https://aws-dev.ghostcache.app");
  assert.equal(upstreamInit.cf.resolveOverride, AWS_EAST_ORIGIN_HOST);
  assert.equal(upstreamInit.headers.get("x-real-ip"), "198.51.100.10");
});

test("AWS OAuth responses preserve distinct session and CSRF Set-Cookie headers", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const headers = new Headers({ location: "https://aws-dev.ghostcache.app/dashboard" });
    headers.append("set-cookie", "auth_session_cookie=session; Path=/; Secure; HttpOnly; SameSite=Lax");
    headers.append("set-cookie", "csrf_token_aws_dev=csrf; Path=/; Secure; SameSite=Lax");
    return new Response(null, { status: 302, headers });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const response = await worker.fetch(requestForHost(
    "aws-dev.ghostcache.app",
    "/api/auth/google/callback?code=test&state=test",
  ), {
    API_URL,
    AWS_EAST_ORIGIN_HOST,
  }, {});

  assert.deepEqual(response.headers.getSetCookie(), [
    "auth_session_cookie=session; Path=/; Secure; HttpOnly; SameSite=Lax",
    "csrf_token_aws_dev=csrf; Path=/; Secure; SameSite=Lax",
  ]);
});
