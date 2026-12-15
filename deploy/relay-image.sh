#!/usr/bin/env bash
# 服务器拉不动 ghcr.io 时的镜像中转发布。
#
# 本地导出 docker-archive（有 Docker 用 docker save，没有就用静态的 crane）→ 上传 →
# 目标机 docker load → 跳过 pull 的编排重建 → 健康检查。适用于国内机房直连 GHCR 零进度
# 的场景，判断方法与背景见 docs/deployment.zh-CN.md「服务器拉不动 GHCR 时的镜像中转」。
#
# 用法：bash deploy/relay-image.sh --image <镜像:标签> --host <ssh 主机> [选项]
set -euo pipefail

image=""
host=""
platform=""
remote_dir="/home/ubuntu/ott-next"
health_url="http://127.0.0.1:8090/api/status"
version_url=""
sudo_pass_file=""
compose_file=""
keep_tar=0
dry_run=0
ssh_opts="${OTT_SSH_OPTS:-}"

usage() {
	cat <<'EOF'
用法：bash deploy/relay-image.sh --image <镜像:标签> --host <ssh 主机> [选项]

必填：
  --image <ref>            要发布的镜像，例如 ghcr.io/g1157/opentogethertube-cn:v1.5.2
  --host <ssh 目标>        ssh 别名或 user@host（需免密登录，或配合 --sudo-pass-file）

可选：
  --platform <os/arch>     默认按目标机 uname -m 推断（linux/amd64 或 linux/arm64）
  --remote-dir <目录>      目标机上的部署目录（默认 /home/ubuntu/ott-next）
  --compose-file <文件>    需要显式指定 -f 时使用；默认交给 docker compose 自动发现
  --health-url <url>       健康检查地址（默认 http://127.0.0.1:8090/api/status）
  --version-url <url>      版本接口（默认由 --health-url 推导出 .../api/status/version）
  --sudo-pass-file <文件>  目标机 sudo 密码文件；不给则要求免密 sudo（sudo -n）
  --keep-tar               保留本地与目标机上的中转 tar
  --dry-run                只打印将要执行的步骤，不做任何改动
  -h, --help               显示本帮助

环境变量：
  OTT_SSH_OPTS             追加给 ssh 的参数，例如 "-o ConnectTimeout=15"
EOF
}

die() {
	echo "错误：$*" >&2
	exit 1
}

while [ $# -gt 0 ]; do
	case "$1" in
		--image)
			image="${2:-}"
			shift 2
			;;
		--host)
			host="${2:-}"
			shift 2
			;;
		--platform)
			platform="${2:-}"
			shift 2
			;;
		--remote-dir)
			remote_dir="${2:-}"
			shift 2
			;;
		--compose-file)
			compose_file="${2:-}"
			shift 2
			;;
		--health-url)
			health_url="${2:-}"
			shift 2
			;;
		--version-url)
			version_url="${2:-}"
			shift 2
			;;
		--sudo-pass-file)
			sudo_pass_file="${2:-}"
			shift 2
			;;
		--keep-tar)
			keep_tar=1
			shift
			;;
		--dry-run)
			dry_run=1
			shift
			;;
		-h | --help)
			usage
			exit 0
			;;
		*)
			echo "未知参数：$1" >&2
			usage >&2
			exit 2
			;;
	esac
done

[ -n "$image" ] || die "缺少 --image"
[ -n "$host" ] || die "缺少 --host"
[ -n "$remote_dir" ] || die "--remote-dir 不能为空"
[ -z "$sudo_pass_file" ] || [ -r "$sudo_pass_file" ] || die "读不到 sudo 密码文件：$sudo_pass_file"

if [ -z "$version_url" ]; then
	case "$health_url" in
		*/api/status) version_url="${health_url%/api/status}/api/status/version" ;;
		*) version_url="" ;;
	esac
fi

# shellcheck disable=SC2086 # ssh_opts 需要按空格拆分成多个参数
remote() {
	ssh $ssh_opts "$host" "$@"
}

# 目标机架构 → 镜像平台，避免把 arm64 镜像传到 amd64 机器上（load 能成功，但起不来）
remote_arch="$(remote 'uname -m')" || die "无法连接 $host"
case "$remote_arch" in
	x86_64 | amd64) default_platform="linux/amd64" ;;
	aarch64 | arm64) default_platform="linux/arm64" ;;
	*) die "无法识别的目标机架构：$remote_arch" ;;
esac
platform="${platform:-$default_platform}"
expected_arch="${platform##*/}"
case "$expected_arch" in
	amd64 | arm64) ;;
	*) die "--platform 只支持 linux/amd64 或 linux/arm64（当前：$platform）" ;;
esac
case "$remote_arch" in
	x86_64 | amd64) [ "$expected_arch" = "amd64" ] || die "目标机是 $remote_arch，但 --platform 给的是 $platform" ;;
	aarch64 | arm64) [ "$expected_arch" = "arm64" ] || die "目标机是 $remote_arch，但 --platform 给的是 $platform" ;;
esac

workdir="$(mktemp -d)"
tarball="$workdir/$(printf '%s' "$image" | tr '/:' '__').tar"
remote_tarball="/tmp/$(basename "$tarball")"
remote_script="$workdir/remote-deploy.sh"

cleanup() {
	if [ "$keep_tar" -eq 0 ]; then
		rm -f -- "$tarball"
	fi
	rm -rf -- "$workdir"
}
trap cleanup EXIT HUP INT TERM

echo "== 目标：$host（$remote_arch → $platform）"
echo "== 镜像：$image"

if [ "$dry_run" -eq 1 ]; then
	if command -v crane >/dev/null 2>&1; then
		echo "[dry-run] crane pull --platform $platform $image $tarball"
	elif command -v docker >/dev/null 2>&1; then
		echo "[dry-run] docker pull --platform $platform $image && docker save -o $tarball $image"
	else
		echo "[dry-run] 缺少 crane 与 docker，实际执行会失败"
	fi
	echo "[dry-run] scp $tarball $host:$remote_tarball"
	echo "[dry-run] scp <生成的部署脚本> $host:/tmp/relay-deploy.sh"
	if [ -n "$sudo_pass_file" ]; then
		echo "[dry-run] ssh $host \"sudo -S -p '' bash /tmp/relay-deploy.sh\" < $sudo_pass_file"
	else
		echo "[dry-run] ssh $host \"sudo -n bash /tmp/relay-deploy.sh\""
	fi
	echo "[dry-run] 目标机上执行：docker load → 固定 .env 的 OTT_IMAGE → compose up -d --no-build → 健康检查"
	exit 0
fi

echo "== 导出镜像"
if command -v crane >/dev/null 2>&1; then
	crane pull --platform "$platform" "$image" "$tarball"
elif command -v docker >/dev/null 2>&1; then
	docker pull --platform "$platform" "$image"
	docker save -o "$tarball" "$image"
else
	die "本地既没有 crane 也没有 docker；装一个静态的 crane 即可：https://github.com/google/go-containerregistry/releases"
fi
[ -s "$tarball" ] || die "导出的 tar 是空的：$tarball"

# 校验 tar 里的架构，别等目标机 load 完才发现架构不对
config_entry="$(tar -xOf "$tarball" manifest.json | sed -n 's/.*"Config":"\([^"]*\)".*/\1/p')"
[ -n "$config_entry" ] || die "无法解析 manifest.json（不是 docker-archive？）"
tar_arch="$(tar -xOf "$tarball" "$config_entry" | sed -n 's/.*"architecture":"\([^"]*\)".*/\1/p')"
[ "$tar_arch" = "$expected_arch" ] || die "tar 内架构是 ${tar_arch:-未知}，期望 $expected_arch"
echo "== 校验通过：${tar_arch}，$(du -h "$tarball" | cut -f1)"

compose_args=""
if [ -n "$compose_file" ]; then
	compose_args="-f $compose_file"
fi

cat >"$remote_script" <<EOF
#!/usr/bin/env bash
set -euo pipefail
cd $(printf '%q' "$remote_dir") || { echo "部署目录不存在：$remote_dir" >&2; exit 1; }

echo "== docker load"
docker load -i $(printf '%q' "$remote_tarball")

loaded="\$(docker image inspect $(printf '%q' "$image") --format '{{.Os}}/{{.Architecture}}')"
echo "== 已载入：$image (\$loaded)"

# 固定 .env 的 OTT_IMAGE，否则下次不带变量执行 compose 会悄悄回退到旧标签
if [ -f .env ] && grep -q '^OTT_IMAGE=' .env; then
	cp -a .env ".env.bak-\$(date -u +%Y%m%dT%H%M%SZ)"
	sed -i "s|^OTT_IMAGE=.*|OTT_IMAGE=$(printf '%s' "$image" | sed 's/[|&\\]/\\&/g')|" .env
	echo "== .env 已指向该标签"
fi

echo "== compose up（跳过 pull）"
OTT_IMAGE=$(printf '%q' "$image") docker compose $compose_args up -d --no-build

echo "== 等待健康"
ok=0
for _ in \$(seq 1 60); do
	if curl -fsS -m 5 $(printf '%q' "$health_url") >/dev/null 2>&1; then ok=1; break; fi
	sleep 1
done
[ "\$ok" -eq 1 ] || { echo "健康检查失败：$health_url" >&2; docker compose $compose_args ps >&2; exit 1; }
curl -fsS -m 5 $(printf '%q' "$health_url")
echo
if [ -n "$(printf '%s' "$version_url")" ]; then
	curl -fsS -m 5 $(printf '%q' "$version_url") || true
	echo
fi
docker compose $compose_args ps

rm -f $(printf '%q' "$remote_tarball")
EOF
chmod +x "$remote_script"

echo "== 上传镜像（$(du -h "$tarball" | cut -f1)）"
# shellcheck disable=SC2086
scp $ssh_opts -q "$tarball" "$host:$remote_tarball"
# shellcheck disable=SC2086
scp $ssh_opts -q "$remote_script" "$host:/tmp/relay-deploy.sh"

echo "== 目标机部署"
if [ -n "$sudo_pass_file" ]; then
	tr -d '\r' <"$sudo_pass_file" | remote "sudo -S -p '' bash /tmp/relay-deploy.sh"
else
	remote "sudo -n bash /tmp/relay-deploy.sh"
fi

remote 'rm -f /tmp/relay-deploy.sh' || true

echo "== 完成：$image 已发布到 $host"
