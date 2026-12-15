import assert from "node:assert/strict";
import { it } from "node:test";
import {
	assertPublicUrl,
	buildVodPlaylist,
	isAuthorized,
	isPrivateIp,
	resolvePublicBase,
	selectAudioStream,
	validateDurationSeconds,
} from "../../deploy/transcoder/server.mjs";

it("isAuthorized fails closed when no token is configured unless opted in", () => {
	assert.equal(isAuthorized({ headers: {} }, "", false), false);
	assert.equal(isAuthorized({ headers: {} }, "", true), true);
	assert.equal(
		isAuthorized({ headers: { authorization: "Bearer secret" } }, "secret", false),
		true,
	);
	assert.equal(
		isAuthorized({ headers: { "x-transcoder-token": "secret" } }, "secret", false),
		true,
	);
	assert.equal(
		isAuthorized({ headers: { authorization: "Bearer wrong" } }, "secret", false),
		false,
	);
	assert.equal(
		isAuthorized({ headers: { authorization: "Bearer short" } }, "much-longer", false),
		false,
	);
});

it("isPrivateIp and assertPublicUrl reject private/special IPv4 and IPv6 addresses", async () => {
	const privateIps = [
		"127.0.0.1",
		"10.0.0.1",
		"169.254.169.254",
		"192.0.2.1",
		"198.51.100.1",
		"203.0.113.1",
		"::1",
		"0:0:0:0:0:0:0:1",
		"::7f00:1",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"64:ff9b::127.0.0.1",
		"100::1",
		"2001::1",
		"2001:db8::1",
		"2002:7f00:1::1",
		"fc00::1",
		"fe80::1",
		"fec0::1",
	];
	for (const ip of privateIps) {
		assert.equal(isPrivateIp(ip), true, `expected ${ip} to be private`);
	}
	assert.equal(isPrivateIp("8.8.8.8"), false);
	assert.equal(isPrivateIp("2001:4860:4860::8888"), false);

	await assert.rejects(() => assertPublicUrl("http://[::1]/a.mp4"));
	await assert.rejects(() => assertPublicUrl("http://[::ffff:127.0.0.1]/a.mp4"));
	const publicV6 = await assertPublicUrl("http://[2001:4860:4860::8888]/a.mp4");
	assert.equal(publicV6.hostname, "[2001:4860:4860::8888]");
});

it("validateDurationSeconds and buildVodPlaylist reject non-finite or excessive durations", () => {
	assert.equal(validateDurationSeconds(Number.POSITIVE_INFINITY), null);
	assert.equal(validateDurationSeconds(Number.NaN), null);
	assert.equal(validateDurationSeconds(0), null);
	assert.equal(validateDurationSeconds(-10), null);
	assert.equal(validateDurationSeconds(1e9), null);
	assert.equal(validateDurationSeconds(1440), 1440);

	assert.throws(() =>
		buildVodPlaylist({
			totalSegments: Number.POSITIVE_INFINITY,
			duration: Number.POSITIVE_INFINITY,
			pipeline: { segmentType: "mpegts", segmentExt: "ts" },
		}),
	);
	assert.throws(() =>
		buildVodPlaylist({
			totalSegments: 100_000,
			duration: 600_000,
			pipeline: { segmentType: "mpegts", segmentExt: "ts" },
		}),
	);
});

it("selectAudioStream honors an explicit stream index or falls back to the default track", () => {
	const streams = [
		{ index: 1, codec: "aac", channels: 2, isDefault: false },
		{ index: 3, codec: "ac3", channels: 6, isDefault: true },
	];
	assert.equal(selectAudioStream(streams, null)?.index, 3);
	assert.equal(selectAudioStream(streams, 1)?.index, 1);
	assert.equal(selectAudioStream(streams, 9), null);
	assert.equal(selectAudioStream([], null), null);
	assert.equal(selectAudioStream(null, 1), null);
});

it("resolvePublicBase sanitizes X-Forwarded-Proto and X-Forwarded-Host", () => {
	const safe = resolvePublicBase({
		headers: {
			"x-forwarded-proto": "https",
			"x-forwarded-host": "transcode.example.com:8443",
		},
	});
	assert.equal(safe, "https://transcode.example.com:8443");

	const hostile = resolvePublicBase({
		headers: {
			"x-forwarded-proto": "javascript",
			"x-forwarded-host": "evil.example/injected?x=1",
		},
	});
	assert.equal(hostile, "http://127.0.0.1:8095");
});
