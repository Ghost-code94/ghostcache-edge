#!/bin/sh
set -eu

exec /usr/local/openresty/bin/openresty -g "daemon off;"
