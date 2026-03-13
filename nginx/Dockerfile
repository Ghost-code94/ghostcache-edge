# OpenResty (Debian)
FROM openresty/openresty:1.25.3.1-2-bullseye

# Basic deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git \
 && rm -rf /var/lib/apt/lists/*

# Install lua-resty-http.
# If opm exists, use it; otherwise, clone and copy the Lua files manually.
RUN if [ -x /usr/local/openresty/bin/opm ]; then \
      /usr/local/openresty/bin/opm get ledgetech/lua-resty-http; \
    else \
      echo "opm missing; installing lua-resty-http via git fallback" && \
      git clone --depth 1 https://github.com/ledgetech/lua-resty-http.git /tmp/lrh && \
      mkdir -p /usr/local/openresty/site/lualib/resty && \
      cp /tmp/lrh/lib/resty/http*.lua /usr/local/openresty/site/lualib/resty/; \
    fi

# Your OpenResty config (with the Lua token code and $API_URL)
COPY nginx/nginx.conf /usr/local/openresty/nginx/conf/nginx.conf
COPY nginx/entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh

# Container liveness endpoint that does not require upstream env configuration.
HEALTHCHECK CMD curl -fsS http://localhost/healthz || exit 1

ENTRYPOINT ["/entrypoint.sh"]
