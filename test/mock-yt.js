// A pretend YouTube TV app for testing Loltube in a normal browser (no network needed).
// It offers the same internals Loltube uses: window._yttv (resolveCommand, KabukiInnerTubeClient)
// and answers with made-up videos in YouTube TV's answer shapes. Loaded before loltube.js.
(function () {
	const log = (window.__mockLog = []);
	const words = ['Northern', 'Lights', 'Orbit', 'Nine', 'Signals', 'Frostline', 'Starfall', 'Academy', 'Harbor', 'Echo', 'Lantern', 'Valley', 'Copper', 'Tide', 'Comet', 'Summit', 'Velvet', 'Atlas', 'Drift', 'Ember'];
	const channels = ['Pixel Kitchen', 'Trail Notes', 'Byte Garage', 'Studio Lumen', 'Night Owl Science', 'Coastline Films', 'Retro Rewind', 'Calm Beats'];
	const titles = [
		'I built a tiny cabin in 30 days',
		'The best budget TV settings nobody uses',
		'Exploring an abandoned observatory',
		'Ramen from scratch: the 48-hour broth',
		'Why the moon looks bigger near the horizon',
		'Lofi mix for late night coding',
		'Restoring a 1985 arcade cabinet',
		'Kayaking the northern fjords at dawn',
		'5 tricks for crispier fries',
		'How satellites stay in orbit',
		'Rainy café ambience, 3 hours',
		'Speedrunning a cozy farming game',
		'Making a guitar from one plank',
		'Night sky timelapse over the desert',
		'Tiny house tour: 12 square meters',
		'The science of perfect sourdough',
	];
	let n = 0;
	const id = () => 'vid' + ('000' + n++).slice(-4) + 'xY';
	const pick = (arr, i) => arr[i % arr.length];

	function tile(i, opts) {
		opts = opts || {};
		const vid = id();
		const overlays = [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: opts.live ? 'LIVE' : (3 + (i % 40)) + ':' + ('0' + ((i * 7) % 60)).slice(-2) }, style: opts.live ? 'LIVE' : 'DEFAULT' } }];
		if (opts.progress) overlays.push({ thumbnailOverlayResumePlaybackRenderer: { percentDurationWatched: opts.progress } });
		return {
			tileRenderer: {
				style: 'TILE_STYLE_YTLR_DEFAULT',
				contentId: vid,
				contentType: 'TILE_CONTENT_TYPE_VIDEO',
				tvhtml5ShelfRendererType: opts.short ? 'TVHTML5_TILE_RENDERER_TYPE_SHORTS' : undefined,
				header: { tileHeaderRenderer: { thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg', width: 480, height: 360 }] }, thumbnailOverlays: overlays } },
				metadata: {
					tileMetadataRenderer: {
						title: { simpleText: opts.title || pick(titles, i + n) },
						lines: [
							{ lineRenderer: { items: [{ lineItemRenderer: { text: { runs: [{ text: pick(channels, i) }] } } }] } },
							{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: (i % 9) + 1 + '.' + (i % 7) + 'M views' } } }, { lineItemRenderer: { text: { simpleText: '•' } } }, { lineItemRenderer: { text: { simpleText: (i % 11) + 1 + ' days ago' } } }] } },
						],
					},
				},
				onSelectCommand: opts.short ? { reelWatchEndpoint: { videoId: vid } } : { watchEndpoint: { videoId: vid } },
				onLongPressCommand: { showMenuCommand: { menu: { menuRenderer: { items: [] } } } },
			},
		};
	}

	function lockup(i) {
		const vid = id();
		return {
			lockupViewModel: {
				contentId: vid,
				contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
				contentImage: {
					thumbnailViewModel: {
						image: { sources: [{ url: 'https://i.ytimg.com/vi/' + vid + '/mqdefault.jpg', width: 320, height: 180 }] },
						overlays: [{ thumbnailOverlayBadgeViewModel: { thumbnailBadges: [{ thumbnailBadgeViewModel: { text: (8 + i) + ':12' } }] } }],
					},
				},
				metadata: {
					lockupMetadataViewModel: {
						title: { content: pick(titles, i * 3 + 1) },
						metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: pick(channels, i + 3) } }] }, { metadataParts: [{ text: { content: i + 2 + 'K views' } }, { text: { content: i + ' hours ago' } }] }] } },
					},
				},
				rendererContext: { commandContext: { onTap: { innertubeCommand: { watchEndpoint: { videoId: vid } } } } },
			},
		};
	}

	function channelTile(i) {
		const cid = 'UCmock' + i;
		return {
			tileRenderer: {
				contentId: cid,
				contentType: 'TILE_CONTENT_TYPE_CHANNEL',
				header: { tileHeaderRenderer: { thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/mock/' + cid + '.jpg', width: 176, height: 176 }] } } },
				metadata: { tileMetadataRenderer: { title: { simpleText: pick(channels, i) }, lines: [] } },
				onSelectCommand: { browseEndpoint: { browseId: cid } },
			},
		};
	}

	function shelf(title, items, extra) {
		return Object.assign({ shelfRenderer: { headerRenderer: { shelfHeaderRenderer: { title: { simpleText: title } } }, content: { horizontalListRenderer: { items } } } }, extra || {});
	}

	function range(k, fn) {
		const out = [];
		for (let i = 0; i < k; i++) out.push(fn(i));
		return out;
	}

	function homeResponse() {
		const shorts = shelf('Shorts', range(8, (i) => tile(i, { short: true })));
		shorts.shelfRenderer.tvhtml5ShelfRendererType = 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS';
		const recommended = range(12, (i) => tile(i));
		recommended.splice(3, 0, { adSlotRenderer: { adSlotMetadata: {} } }); // an ad between tiles
		return {
			responseContext: {},
			contents: {
				tvBrowseRenderer: {
					content: {
						tvSurfaceContentRenderer: {
							content: {
								sectionListRenderer: {
									contents: [
										{ tvMastheadRenderer: { title: 'BUY NOW' } }, // masthead ad
										shelf('Recommended', recommended),
										shelf('Continue watching', range(6, (i) => tile(i + 20, { progress: 15 + i * 12 }))),
										{ adSlotRenderer: {} },
										shelf('Latest from your subscriptions', range(10, (i) => lockup(i))),
										shorts,
										shelf('Live now', range(5, (i) => tile(i + 40, { live: true }))),
										shelf('Channels you might like', range(8, (i) => channelTile(i))),
									],
									continuations: [{ nextContinuationData: { continuation: 'CONT_HOME_1' } }],
								},
							},
						},
					},
				},
			},
		};
	}

	function moreResponse() {
		return {
			continuationContents: {
				sectionListContinuation: {
					contents: [shelf('Trending in music', range(9, (i) => tile(i + 60))), shelf('Because you watched space videos', range(9, (i) => lockup(i + 9)))],
				},
			},
		};
	}

	function gridResponse(title, k) {
		return {
			contents: {
				tvBrowseRenderer: {
					content: {
						tvSurfaceContentRenderer: { content: { gridRenderer: { header: { gridHeaderRenderer: { title: { simpleText: title } } }, items: range(k, (i) => tile(i + 80)) } } },
					},
				},
			},
		};
	}

	function subsResponse() {
		return {
			contents: {
				tvBrowseRenderer: {
					content: {
						tvSecondaryNavRenderer: {
							sections: [
								{
									tvSecondaryNavSectionRenderer: {
										tabs: [{ tabRenderer: { title: 'All', selected: true, content: { tvSurfaceContentRenderer: { content: { gridRenderer: { items: range(14, (i) => lockup(i + 30)) } } } } } }].concat(
											range(6, (i) => ({ tabRenderer: { title: pick(channels, i), thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/mock/UCsub' + i + '.jpg' }] }, endpoint: { browseEndpoint: { browseId: 'UCsub' + i } } } }))
										),
									},
								},
							],
						},
					},
				},
			},
		};
	}

	function channelResponse(browseId) {
		return {
			contents: {
				tvBrowseRenderer: {
					content: {
						tvSurfaceContentRenderer: {
							content: { sectionListRenderer: { contents: [shelf('Videos', range(10, (i) => tile(i + 100))), shelf('Popular', range(8, (i) => lockup(i + 50)))] } },
						},
					},
				},
			},
		};
	}

	function guideResponse() {
		const e = (title, icon, ep) => ({ guideEntryRenderer: { formattedTitle: { simpleText: title }, icon: { iconType: icon }, navigationEndpoint: ep } });
		return {
			items: [
				{
					guideSectionRenderer: {
						items: [
							e('Search', 'SEARCH', { searchEndpoint: { query: '' } }),
							e('Home', 'TAB_HOME', { browseEndpoint: { browseId: 'default' } }),
							e('Subscriptions', 'SUBSCRIPTIONS', { browseEndpoint: { browseId: 'FEsubscriptions' } }),
							e('Library', 'TAB_LIBRARY', { browseEndpoint: { browseId: 'FEmy_youtube' } }),
							e('Music', 'YOUTUBE_MUSIC', { browseEndpoint: { browseId: 'FEmusic_mock' } }),
							e('Gaming', 'GAMING', { browseEndpoint: { browseId: 'FEgaming_mock' } }),
							e('Settings', 'SETTINGS', { applicationSettingsEndpoint: {} }),
						],
					},
				},
			],
		};
	}

	function answer(req) {
		const p = req.payload || {};
		if (req.path === '/youtubei/v1/guide') return guideResponse();
		if (p.continuation) return moreResponse();
		if (p.browseId === 'default') return homeResponse();
		if (p.browseId === 'FEsubscriptions') return subsResponse();
		if (p.browseId === 'FEmy_youtube') return gridResponse('Watch later', 11);
		if (/^UC/.test(p.browseId || '')) return channelResponse(p.browseId);
		if (p.browseId === 'FEmusic_mock') return { contents: { sectionListRenderer: { contents: [shelf('Music mixes', range(8, (i) => tile(i + 140)))] } } };
		return { contents: {} };
	}

	const client = {
		fetch(req) {
			log.push({ fetch: req.path, payload: req.payload || null });
			return {
				subscribe(ok, fail) {
					setTimeout(() => {
						if (window.__mockFail) return fail && fail(new Error('mock failure'));
						// Through JSON.parse, like real network answers, so Loltube's hooks see them.
						ok(JSON.parse(JSON.stringify(answer(req))));
					}, window.__mockDelay || 250);
				},
			};
		},
	};

	function playerScreen(videoId) {
		let el = document.getElementById('mock-player');
		if (!el) {
			el = document.createElement('div');
			el.id = 'mock-player';
			el.className = 'html5-video-player';
			el.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:#000;color:#fff;font:48px sans-serif;display:flex;align-items:center;justify-content:center;z-index:10';
			const v = document.createElement('video');
			v.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%';
			el.appendChild(v);
			el.appendChild(document.createElement('span'));
			el.getVideoData = () => ({ video_id: videoId });
			document.body.appendChild(el);
		}
		el.lastChild.textContent = 'YouTube player (mock): ' + videoId;
		el.style.display = videoId ? 'flex' : 'none';
	}

	const instance = {
		resolveCommand(cmd) {
			log.push({ resolve: cmd });
			if (cmd.watchEndpoint) location.hash = '#/watch?v=' + cmd.watchEndpoint.videoId;
			else if (cmd.searchEndpoint) location.hash = '#/search';
			else if (cmd.browseEndpoint) location.hash = '#/browse?c=' + cmd.browseEndpoint.browseId;
			return true;
		},
	};

	window.addEventListener('hashchange', () => {
		const m = /watch\?v=([^&]+)/.exec(location.hash);
		playerScreen(m ? m[1] : null);
	});
	// Back on the mock player = YouTube closing it.
	document.addEventListener('keydown', (ev) => {
		if (ev.keyCode === 27 && /watch/.test(location.hash)) location.hash = '#/';
	});

	// YouTube's app takes a moment to start.
	setTimeout(() => {
		const services = new Map([['KabukiInnerTubeClient', client], ['CurrentIdentityService', { get: () => Promise.resolve({ id: 'me' }) }]]);
		// Newer YouTube TV builds answer get() with { type, value } entries.
		const registry = window.__mockWrap ? { j: services, get: (n) => (services.has(n) ? { type: 1, value: services.get(n) } : undefined) } : services;
		window._yttv = {
			a1: { instance },
			b2: { mappings: registry },
		};
		if (window.__mockLoggedOut) window.ytcfg = { get: (k) => (k === 'LOGGED_IN' ? false : undefined) };
		// YouTube loads its menu at startup.
		JSON.parse(JSON.stringify(guideResponse()));
	}, window.__mockBoot || 400);

	window.__mock = { homeResponse, guideResponse, answer };
})();
