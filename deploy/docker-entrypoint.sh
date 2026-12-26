#!/usr/bin/env bash
# Container supervisor for the hybrid Rust gateway rollout.
#
# OTT_RUST_GATEWAY=false (default): run the Node server directly on :8080, the same
# behavior as before the gateway existed. This is the rollback path.
# OTT_RUST_GATEWAY=true: run Node on 127.0.0.1:8081 with balancing enabled on :3002,
# and run ott-balancer-bin on :8080 as the public HTTP/WebSocket edge. The balancer
# serves client/dist itself and proxies everything else (including room share-card
# navigation pages) to Node. Either child exiting stops the container.
set -euo pipefail

log() {
	printf 'ott-entrypoint: %s\n' "$*" >&2
}

toml_escape() {
	local value=$1
	value=${value//\\/\\\\}
	value=${value//\"/\\\"}
	value=${value//$'\n'/\\n}
	value=${value//$'\r'/\\r}
	value=${value//$'\t'/\\t}
	printf '%s' "$value"
}

gateway_enabled=false
case "${OTT_RUST_GATEWAY:-false}" in
true | TRUE | True | 1 | yes | YES | on | ON)
	gateway_enabled=true
	;;
false | FALSE | False | 0 | no | NO | off | OFF | "")
	gateway_enabled=false
	;;
*)
	log "invalid OTT_RUST_GATEWAY=${OTT_RUST_GATEWAY}; expected true or false"
	exit 1
	;;
esac

cd /app/server

if [ "$gateway_enabled" != "true" ]; then
	log "OTT_RUST_GATEWAY is disabled; executing Node directly on port ${PORT:-8080}"
	exec node --conditions=lean ts-out/server/app.js
fi

if [ -z "${OPENTOGETHERTUBE_API_KEY:-}" ]; then
	log "OPENTOGETHERTUBE_API_KEY is required when OTT_RUST_GATEWAY=true"
	exit 1
fi

trust_proxy="${TRUST_PROXY:-0}"
if ! [[ "$trust_proxy" =~ ^[0-9]+$ ]]; then
	log "TRUST_PROXY must be a non-negative integer, got '${trust_proxy}'"
	exit 1
fi
# Every request reaches Node through the local Rust gateway, which appends the real peer
# address to X-Forwarded-For. Node must trust one more hop so req.ip resolves to the peer
# (or to the left-most entry added by the configured external proxies) instead of 127.0.0.1.
gateway_trust_proxy=$((10#$trust_proxy + 1))

balancing_region="${BALANCING_REGION:-unknown}"
config_path=/tmp/ott-balancer.toml

(
	umask 077
	{
		printf 'port = 8080\n'
		printf 'api_key = "%s"\n' "$(toml_escape "$OPENTOGETHERTUBE_API_KEY")"
		if [ -n "${OTT_HOSTNAME:-}" ]; then
			printf 'hostname = "%s"\n' "$(toml_escape "$OTT_HOSTNAME")"
		fi
		printf 'static_dir = "/app/client/dist"\n'
		printf 'region = "%s"\n' "$(toml_escape "$balancing_region")"
		printf '\n[discovery]\nmethod = "manual"\n\n[[discovery.monoliths]]\n'
		printf 'host = "127.0.0.1"\nport = 3002\n'
	} >"$config_path"
)
chmod 600 "$config_path"

log "OTT_RUST_GATEWAY is enabled: Node on 127.0.0.1:8081 (balancing 127.0.0.1:3002), Rust gateway on :8080"
log "Node trust proxy set to ${gateway_trust_proxy} (${trust_proxy} configured external hop(s) + Rust gateway)"

export PORT=8081
export OTT_BIND_HOST=127.0.0.1
export BALANCING_ENABLED=true
export BALANCING_PORT=3002
export BALANCING_REGION="$balancing_region"
export TRUST_PROXY="$gateway_trust_proxy"

node --conditions=lean ts-out/server/app.js &
node_pid=$!

/app/bin/ott-balancer-bin --config-path "$config_path" &
balancer_pid=$!

shutdown=false
stop_children() {
	local pid
	for pid in "${node_pid:-}" "${balancer_pid:-}"; do
		if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
			kill -TERM "$pid" 2>/dev/null || true
		fi
	done
	for pid in "${node_pid:-}" "${balancer_pid:-}"; do
		if [ -n "$pid" ]; then
			wait "$pid" 2>/dev/null || true
		fi
	done
}

handle_signal() {
	trap - TERM INT
	shutdown=true
	log "received shutdown signal; stopping children"
	stop_children
	exit 0
}
trap handle_signal TERM INT

status=0
wait -n || status=$?
if [ "$shutdown" = "true" ]; then
	exit 0
fi

log "a child process exited with status ${status}; stopping the remaining process"
stop_children
if [ "$status" -eq 0 ]; then
	status=1
fi
exit "$status"
