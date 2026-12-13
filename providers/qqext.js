const crypto = require('crypto');
const select = require('./select');
const request = require('../request');
const { getManagedCacheStorage } = require('../cache');
const { CancelRequest } = require('../cancel');
const { logScope } = require('../logger');

const logger = logScope('provider/qqext');

const API_TIMEOUT_MS = parseInt(process.env.QQEXT_TIMEOUT || '6000', 10);

const CYAPI_KEYS = [
	'1ffdf5733f5d538760e63d7e46ba17438d9f7b9dfc18c51be1109386fd74c3a1',
	'2baf39266d8ef0580aba937245d5bb569fe376f230ff508f1faa0922dc320fe4',
];

const NKI_KEYS = [
	'28fece925439b052792a97989c870ced3803a71c6b534f71e5a53338b2d31ef8',
	'c4c4f5fc36bad4cacb98839e14fea40277b35ea2eb1babdad7bbde128400f3b1',
];

const NOISY_TAGS = ['live', '伴奏', 'remix', 'dj', '翻唱', '片段', '纯音乐'];

const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

const randomSearchId = () => {
	const t = BigInt(Math.floor(Math.random() * 20) + 1) * 18014398509481984n;
	const n = BigInt(Math.floor(Math.random() * 4194305)) * 4294967296n;
	const r = BigInt(Date.now() % 86400000);
	return (t + n + r).toString();
};

const requestWithTimeout = (
	method,
	url,
	headers,
	body,
	timeoutMs = API_TIMEOUT_MS
) => {
	const cancelRequest = new CancelRequest();
	const timer = setTimeout(() => cancelRequest.cancel(), timeoutMs);
	return request(method, url, headers, body, undefined, cancelRequest).finally(
		() => clearTimeout(timer)
	);
};

const format = (song) => ({
	id: {
		song: song.mid || song.songmid,
		file: song.mid || song.songmid,
		duration: (song.interval || 0) * 1000,
	},
	name: song.title || song.name || song.songname || '',
	duration: (song.interval || 0) * 1000,
	album: {
		id: song.album ? song.album.mid || '' : song.albummid || '',
		name: song.album ? song.album.title || song.album.name || '' : song.albumname || '',
	},
	artists: (song.singer || []).map(({ mid, name }) => ({ id: mid, name })),
});

const deprioritizeNoisyVersions = (songs, info) => {
	const targetName = String(info.name || info.keyword || '').toLowerCase();
	const blocked = NOISY_TAGS.filter((tag) => !targetName.includes(tag));
	if (!blocked.length) return songs;

	const clean = [];
	const noisy = [];
	for (const song of songs) {
		const lower = song.name.toLowerCase();
		if (blocked.some((tag) => lower.includes(tag))) noisy.push(song);
		else clean.push(song);
	}
	return clean.concat(noisy);
};

const searchMobile = async (keyword) => {
	const payload = JSON.stringify({
		comm: {
			cv: 13020508,
			v: 13020508,
			QIMEI36: crypto.randomBytes(18).toString('hex'),
			ct: '11',
			tmeAppID: 'qqmusic',
			format: 'json',
			inCharset: 'utf-8',
			outCharset: 'utf-8',
			uid: String(Math.floor(Math.random() * 9e9) + 1e9),
		},
		req: {
			module: 'music.search.SearchCgiService',
			method: 'DoSearchForQQMusicMobile',
			param: {
				searchid: randomSearchId(),
				query: keyword,
				search_type: 0,
				num_per_page: 8,
				page_num: 1,
				highlight: 1,
				grp: 1,
			},
		},
	});

	const response = await requestWithTimeout(
		'POST',
		'https://u.y.qq.com/cgi-bin/musicu.fcg',
		{
			'content-type': 'application/json',
			origin: 'https://y.qq.com/',
			referer: 'https://y.qq.com/',
		},
		payload
	);
	const jsonBody = await response.json();
	return jsonBody?.req?.data?.body?.item_song || [];
};

const searchClientCp = async (keyword) => {
	const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=8&p=1&w=${encodeURIComponent(keyword)}`;
	const response = await requestWithTimeout('GET', url, {
		referer: 'https://y.qq.com/',
	});
	const jsonBody = await response.json();
	return jsonBody?.data?.song?.list || [];
};

const search = async (info) => {
	let list = [];
	try {
		list = await searchMobile(info.keyword);
	} catch (err) {
		logger.debug({ keyword: info.keyword, err: err?.message }, 'searchMobile failed');
	}
	if (!list.length) {
		try {
			list = await searchClientCp(info.keyword);
		} catch (err) {
			logger.debug({ keyword: info.keyword, err: err?.message }, 'searchClientCp failed');
		}
	}
	if (!list.length) return Promise.reject();
	const formatted = deprioritizeNoisyVersions(list.map(format), info);
	const matched = select(formatted, info);
	return matched ? matched.id : Promise.reject();
};

const pickQualityUrl = (data) => {
	if (!data || typeof data !== 'object') return null;
	if (select.ENABLE_FLAC) {
		return (
			data.song_play_url_sq ||
			data.song_play_url_hq ||
			data.song_play_url_standard ||
			data.song_play_url ||
			null
		);
	}
	return (
		data.song_play_url_hq ||
		data.song_play_url_standard ||
		data.song_play_url ||
		data.song_play_url_sq ||
		null
	);
};

const fetchFromVkeys = async (mid) => {
	const qualities = select.ENABLE_FLAC ? [10, 8] : [8];
	for (const quality of qualities) {
		try {
			const url = `https://api.vkeys.cn/music/tencent/song/link?mid=${encodeURIComponent(mid)}&quality=${quality}`;
			const res = await requestWithTimeout('GET', url);
			const json = await res.json();
			const playUrl = json?.data?.url;
			if (typeof playUrl === 'string' && playUrl.startsWith('http')) {
				return playUrl;
			}
		} catch (err) {
			logger.debug({ mid, quality, err: err?.message }, 'vkeys failed');
		}
	}
	return null;
};

const fetchFromCyapi = async (mid) => {
	const key = pickRandom(CYAPI_KEYS);
	const url = `https://cyapi.top/API/qq_music.php?apikey=${key}&type=json&mid=${encodeURIComponent(mid)}&quality=lossless`;
	const res = await requestWithTimeout('GET', url);
	const json = await res.json();
	return typeof json?.url === 'string' && json.url.startsWith('http')
		? json.url
		: null;
};

const fetchFromTang = async (mid) => {
	const url = `https://tang.api.s01s.cn/music_open_api.php?mid=${encodeURIComponent(mid)}`;
	const res = await requestWithTimeout('GET', url);
	const json = await res.json();
	const playUrl = pickQualityUrl(json);
	return typeof playUrl === 'string' && playUrl.startsWith('http')
		? playUrl
		: null;
};

const fetchFromNki = async (mid) => {
	const key = pickRandom(NKI_KEYS);
	const url = `https://api.nki.pw/API/music_open_api.php?mid=${encodeURIComponent(mid)}&apikey=${key}`;
	const res = await requestWithTimeout('GET', url);
	const json = await res.json();
	const playUrl = pickQualityUrl(json);
	return typeof playUrl === 'string' && playUrl.startsWith('http')
		? playUrl
		: null;
};

const PARSERS = [
	{ name: 'vkeys', fn: fetchFromVkeys },
	{ name: 'cyapi', fn: fetchFromCyapi },
	{ name: 'tang', fn: fetchFromTang },
	{ name: 'nki', fn: fetchFromNki },
];

const verifyAudioUrl = async (playUrl, durationMs) => {
	const response = await requestWithTimeout('GET', playUrl, {
		range: 'bytes=0-8191',
		'accept-encoding': 'identity',
	});
	try {
		if (response.statusCode < 200 || response.statusCode > 299) {
			return false;
		}
		const contentType = String(response.headers['content-type'] || '').toLowerCase();
		if (contentType.includes('text/html') || contentType.includes('application/json')) {
			return false;
		}
		const contentRange = String(response.headers['content-range'] || '');
		const match = contentRange.match(/\/(\d+)$/);
		const totalBytes = match
			? parseInt(match[1], 10)
			: parseInt(response.headers['content-length'] || '0', 10);
		// Reject obvious 30s preview clips when the full track is longer than 60s.
		if (durationMs > 60000 && totalBytes > 0 && totalBytes < 1024 * 1024) {
			logger.debug({ playUrl, totalBytes, durationMs }, 'Rejected likely preview clip');
			return false;
		}
		return true;
	} finally {
		response.destroy();
	}
};

const track = async (id) => {
	const mid = id && id.song ? id.song : id;
	const durationMs = (id && id.duration) || 0;
	if (!mid) return Promise.reject();

	for (const parser of PARSERS) {
		try {
			const playUrl = await parser.fn(mid);
			if (!playUrl) continue;
			const ok = await verifyAudioUrl(playUrl, durationMs);
			if (ok) {
				logger.debug({ mid, parser: parser.name }, 'Resolved QQ audio URL');
				return playUrl;
			}
		} catch (err) {
			logger.debug({ mid, parser: parser.name, err: err?.message }, 'Parser failed');
		}
	}
	return Promise.reject();
};

const cs = getManagedCacheStorage('provider/qqext');
const check = (info) => cs.cache(info, () => search(info)).then(track);

module.exports = { check, track };
