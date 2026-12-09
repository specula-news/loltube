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
		if (req.path === '/youtubei/v1/account/accounts_list') {
			return { contents: [{ accountSectionListRenderer: { contents: [{ accountItemSectionRenderer: { contents: [{ accountItem: { accountName: { simpleText: 'Ermin Test' }, accountPhoto: { thumbnails: [{ url: 'https://yt3.ggpht.com/mock/me.jpg' }] }, channelHandle: { simpleText: '@lolish3k' }, isSelected: true } }] } }] } }] };
		}
		if (p.continuation && /^cmt/.test(p.continuation)) {
			const page = Number(p.continuation.slice(3)) || 1;
			const comment = (i) => ({ commentThreadRenderer: { comment: { commentRenderer: { authorText: { simpleText: '@viewer' + i }, contentText: { runs: [{ text: 'Comment number ' + i + ' on page ' + page }] }, publishedTimeText: { simpleText: i + ' days ago' }, voteCount: { simpleText: String(i * 3) }, authorThumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/mock/c' + i + '.jpg' }] } } } } });
			const items = range(6, (i) => comment(i + (page - 1) * 6 + 1));
			if (page < 2) items.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'cmt' + (page + 1) } } } });
			return { onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems: items } }] };
		}
		if (p.continuation) return moreResponse();
		if (p.browseId === 'default') return homeResponse();
		// Like a real TV in guest mode: YouTube's own page gets a signed-out, empty Subscriptions answer.
		if (p.browseId === 'FEsubscriptions' && window.__mockSubsEmpty)
			return { responseContext: { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'logged_in', value: '0' }] }] }, contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content: { sectionListRenderer: { contents: [] } } } } } } };
		if (p.browseId === 'FEsubscriptions') return subsResponse();
		if (p.browseId === 'FEmy_youtube') return gridResponse('Watch later', 11);
		if (/^UC/.test(p.browseId || '')) return channelResponse(p.browseId);
		if (p.browseId === 'FEmusic_mock') return { contents: { sectionListRenderer: { contents: [shelf('Music mixes', range(8, (i) => tile(i + 140)))] } } };
		if (req.path === '/youtubei/v1/next') {
			const rel = range(10, (i) => tile(i + 200));
			return {
				contents: {
					singleColumnWatchNextResults: {
						results: {
							results: {
								contents: [
									{ videoPrimaryInfoRenderer: { viewCount: { videoViewCountRenderer: { viewCount: { simpleText: '1,234,567 views' } } }, dateText: { simpleText: 'Dec 1, 2026' } } },
									{ likeButtonRenderer: { likeStatus: 'INDIFFERENT', likeCount: 4321 } },
									{
										videoSecondaryInfoRenderer: {
											owner: { videoOwnerRenderer: { title: { runs: [{ text: 'Pixel Kitchen' }] }, thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/mock/UCpixel.jpg' }] }, navigationEndpoint: { browseEndpoint: { browseId: 'UCpixelkitchen' } }, subscriberCountText: { simpleText: '120K subscribers' } } },
											subscribeButton: { subscribeButtonRenderer: { subscribed: false, channelId: 'UCpixelkitchen' } },
											attributedDescription: { content: 'A calm trip along the fjords.\n\nFilmed at sunrise with a small boat.' },
										},
									},
									{ menuServiceItemRenderer: { text: { simpleText: 'All' }, icon: { iconType: 'NOTIFICATIONS_ACTIVE' }, serviceEndpoint: { modifyChannelNotificationPreferenceEndpoint: { params: 'bell-all' } } } },
									{ menuServiceItemRenderer: { text: { simpleText: 'Personalized' }, icon: { iconType: 'NOTIFICATIONS_NONE' }, isSelected: true, serviceEndpoint: { modifyChannelNotificationPreferenceEndpoint: { params: 'bell-some' } } } },
									{ menuServiceItemRenderer: { text: { simpleText: 'None' }, icon: { iconType: 'NOTIFICATIONS_OFF' }, serviceEndpoint: { modifyChannelNotificationPreferenceEndpoint: { params: 'bell-none' } } } },
								],
							},
						},
						autoplay: { autoplay: { sets: [{ autoplayVideo: rel[0].tileRenderer.onSelectCommand }] } },
						pivot: { sectionListRenderer: { contents: [shelf('Up next', rel)] } },
					},
				},
				engagementPanels: [{ engagementPanelSectionListRenderer: { panelIdentifier: 'engagement-panel-comments-section', content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'cmt1' } } } }] } }] } } } }],
			};
		}
		if (req.path === '/youtubei/v1/search') return { contents: { sectionListRenderer: { contents: [shelf('Results for ' + p.query, range(9, (i) => tile(i + 240))), shelf('Channels', range(4, (i) => lockup(i + 260)))] } } };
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
					}, (req.payload && req.payload.continuation && window.__mockContDelay) || window.__mockDelay || 250);
				},
			};
		},
	};

	// A <video> that pretends to play (time runs, play/pause/seek work) without any media.
	function fakeVideo(v, dur) {
		let t = 0;
		let paused = true;
		let ended = false;
		let rate = 1;
		let last = performance.now();
		const run = () => {
			const now = performance.now();
			if (!paused && !ended) {
				t += ((now - last) / 1000) * rate;
				if (t >= dur) {
					t = dur;
					ended = true;
					paused = true;
					v.dispatchEvent(new Event('ended'));
				}
			}
			last = now;
		};
		setInterval(run, 50);
		Object.defineProperties(v, {
			currentTime: { get: () => (run(), t), set: (x) => ((t = Math.max(0, Math.min(dur, x))), (ended = false), v.dispatchEvent(new Event('seeked'))) },
			duration: { get: () => dur },
			paused: { get: () => paused },
			ended: { get: () => ended },
			readyState: { get: () => 4 },
			playbackRate: { get: () => rate, set: (x) => ((rate = x), v.dispatchEvent(new Event('ratechange'))) },
			buffered: { get: () => ({ length: 1, start: () => 0, end: () => Math.min(dur, t + 40) }) },
			videoWidth: { get: () => 1920 },
			videoHeight: { get: () => 1080 },
		});
		v.play = () => {
			paused = false;
			ended = false;
			last = performance.now();
			v.dispatchEvent(new Event('play'));
			return Promise.resolve();
		};
		v.pause = () => {
			paused = true;
			v.dispatchEvent(new Event('pause'));
		};
	}

	let current = null;
	let quality = 'auto';
	let captions = null;
	function playerScreen(videoId) {
		let el = document.getElementById('mock-player');
		if (!el) {
			el = document.createElement('div');
			el.id = 'mock-player';
			el.className = 'html5-video-player';
			el.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:#000;color:#fff;font:48px sans-serif;display:flex;align-items:center;justify-content:center;z-index:10';
			const v = document.createElement('video');
			v.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;background:linear-gradient(135deg,#1d3557,#457b9d 50%,#e63946)';
			fakeVideo(v, 300);
			el.appendChild(v);
			el.appendChild(document.createElement('span'));
			el.getVideoData = () => ({ video_id: current, title: 'Mock video ' + current, author: 'Mock channel' });
			el.playVideo = () => v.play();
			el.pauseVideo = () => v.pause();
			el.seekTo = (x) => (v.currentTime = x);
			el.getDuration = () => 300;
			el.getAvailableQualityLevels = () => ['hd1080', 'hd720', 'large', 'auto'];
			el.getPlaybackQuality = () => quality;
			el.setPlaybackQualityRange = (q) => (quality = q);
			el.getOption = (m, o) => (o === 'tracklist' ? [{ languageCode: 'en', displayName: 'English' }, { languageCode: 'sv', displayName: 'Swedish', kind: 'asr' }] : captions);
			el.setOption = (m, o, val) => (captions = val && val.languageCode ? val : null);
			el.loadModule = () => {};
			document.body.appendChild(el);
		}
		el.lastChild.textContent = 'YouTube player (mock): ' + videoId;
		el.style.display = videoId ? 'flex' : 'none';
		const v = el.querySelector('video');
		if (!videoId) {
			v.pause();
			current = null;
			return;
		}
		if (current !== videoId) {
			current = videoId;
			v.currentTime = 0;
			v.pause();
			// Like signed-out YouTube from a data centre: "confirm you're not a bot" before it plays.
			if (window.__mockBlocked) botCheck(() => v.play());
			else setTimeout(() => current === videoId && v.play(), 400);
		}
	}

	// YouTube TV's real markup for its questions (as recorded on Android emulators).
	function node(tag, attrs, kids) {
		const el = document.createElement(tag);
		for (const k in attrs || {}) el.setAttribute(k, attrs[k]);
		for (const c of kids || []) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
		return el;
	}
	const text = (t, size) => node('yt-formatted-string', { style: 'display:block;font-size:' + (size || 20) + 'px' }, [t]);
	const QR = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/><path d="M1 1h7v7H1zM13 1h7v7h-7zM1 13h7v7H1zM10 10h2v2h-2zM14 14h3v3h-3z" fill="#000"/></svg>');
	function overlayStage() {
		let st = document.querySelector('yt-unified-overlay-stage');
		if (!st) {
			st = node('yt-unified-overlay-stage', { style: 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:20;display:block' });
			document.body.appendChild(st);
		}
		return st;
	}
	function menuButton(label, onPress) {
		const b = node('ytlr-button', { role: 'menuitem', tabindex: '-1', style: 'display:block;padding:10px;background:#333;margin:6px 0' }, [text(label)]);
		b.addEventListener('click', onPress);
		return node('ytlr-menu-item', { style: 'display:block' }, [b]);
	}
	function botCheck(onDone) {
		const dlg = node('ytlr-overlay-section-renderer', { role: 'dialog', style: 'display:flex;position:absolute;left:0;top:0;right:0;bottom:0;background:#111;color:#fff;padding:60px' }, [
			node('div', { style: 'width:40%' }, [
				text('Sign in to confirm you’re not a bot', 44),
				text('This helps protect our community'),
				menuButton('Sign in with your phone', () => {
					log.push({ pressed: 'Sign in with your phone' });
					dlg.remove();
					onDone();
				}),
				menuButton('Sign in with your remote', () => log.push({ pressed: 'remote' })),
			]),
			node('div', { style: 'width:50%' }, [
				node('ytlr-qr-code-renderer', { style: 'display:block;width:300px;height:200px;background:url("' + QR + '") center/contain no-repeat' }),
				text('Scan QR code or go to'),
				text('yt.be/activate', 26),
				text('Enter the code'),
				text('KPT-TZL-CRGF', 26),
			]),
		]);
		overlayStage().appendChild(dlg);
	}
	// "Who's watching?" (as on a real TV in guest mode): your account, Add account, a kid account,
	// Watch as guest. Like YouTube's tiles, these only answer to the remote (focus + OK), not clicks.
	function accountSelector() {
		let route = document.querySelector('yt-route');
		if (!route) {
			route = node('yt-route', { style: 'position:fixed;left:0;top:0;right:0;bottom:0;display:block;z-index:15;background:#000;color:#fff' });
			document.body.appendChild(route);
		}
		const items = [];
		const tileEl = (label, action) => {
			const t = node('ytlr-tile-renderer', { role: 'button', tabindex: '-1', style: 'display:inline-block;width:150px;height:200px;margin:20px;background:#222' }, [
				node('ytlr-thumbnail-details', { style: 'display:block;width:150px;height:150px;background:#555' }),
				text(label),
			]);
			t.addEventListener('click', () => log.push({ pressed: label, via: 'click' }));
			t.__label = label;
			t.__action = action;
			items.push(t);
			return t;
		};
		const guest = node('yt-button-container', { role: 'button', tabindex: '-1', style: 'display:inline-block;padding:10px;background:#333' }, [text('Watch as guest')]);
		guest.__label = 'Watch as guest';
		guest.__action = () => page.remove();
		const page = node('ytlr-account-selector', { style: 'display:block;padding:60px' }, [
			text('You are in guest mode'),
			tileEl('CHONK', () => {
				page.remove();
				window.ytcfg = { get: (k) => (k === 'LOGGED_IN' ? true : undefined) };
			}),
			tileEl('Add account', () => {}),
			tileEl('Add a kid account', () => {}),
			node('div', {}, [guest]),
		]);
		items.push(guest);
		route.appendChild(page);
		items[0].focus();
		document.addEventListener('keydown', (ev) => {
			if (!page.isConnected) return;
			const i = items.indexOf(document.activeElement);
			if (i < 0) return;
			const tiles = items.length - 1;
			if (ev.keyCode === 39 && i < tiles - 1) items[i + 1].focus();
			else if (ev.keyCode === 37 && i > 0 && i < tiles) items[i - 1].focus();
			else if (ev.keyCode === 40 && i < tiles) guest.focus();
			else if (ev.keyCode === 38 && i === tiles) items[0].focus();
			else if (ev.keyCode === 13) {
				log.push({ pressed: items[i].__label, via: 'key' });
				items[i].__action();
			}
		});
	}
	// YouTube's welcome screen as real TVs show it now (seen in the device test): "Sign in with Google",
	// a code, and only "More options" and "Terms & Privacy" as buttons. Watch as guest is behind More options.
	function welcomeScreen() {
		let route = document.querySelector('yt-route');
		if (!route) {
			route = node('yt-route', { style: 'position:fixed;left:0;top:0;right:0;bottom:0;display:block;z-index:15;background:#000;color:#fff' });
			document.body.appendChild(route);
		}
		let items = [];
		const btn = (label, action) => {
			const b = node('yt-button-container', { role: 'button', tabindex: '-1', style: 'display:block;padding:10px;margin:8px 0;background:#333;width:260px' }, [text(label)]);
			b.__label = label;
			b.__action = action;
			b.addEventListener('click', () => log.push({ pressed: label, via: 'click' }));
			return b;
		};
		const more = btn('More options', () => {
			// YouTube's list behind More options
			const list = node('ytlr-welcome-options', { style: 'display:block;margin-top:20px' });
			const opts = [btn('Sign in with your remote', () => {}), btn('Add a kids profile', () => {}), btn('Watch as guest', () => page.remove())];
			for (const o of opts) list.appendChild(o);
			page.appendChild(list);
			items = opts;
			opts[0].focus();
		});
		const terms = btn('Terms & Privacy', () => {});
		const page = node('ytlr-welcome', { style: 'display:flex;gap:60px;padding:60px' }, [
			node('div', {}, [text('Sign in with Google', 44), text('Watch your favorite videos'), text('Keep your history private'), text('Add a kids profile'), more]),
			node('div', {}, [text('Scan QR code or go to'), text('yt.be/activate', 26), text('Enter the code'), text('VSM-JPK-LPLJ', 26), terms]),
		]);
		items = [more, terms];
		route.appendChild(page);
		more.focus();
		document.addEventListener('keydown', (ev) => {
			if (!page.isConnected) return;
			const i = items.indexOf(document.activeElement);
			if (i < 0) return;
			if ((ev.keyCode === 40 || ev.keyCode === 39) && i < items.length - 1) items[i + 1].focus();
			else if ((ev.keyCode === 38 || ev.keyCode === 37) && i > 0) items[i - 1].focus();
			else if (ev.keyCode === 13) {
				log.push({ pressed: items[i].__label, via: 'key' });
				items[i].__action();
			}
		});
	}
	if (window.__mockWelcome) setTimeout(welcomeScreen, 600);
	else if (window.__mockLoggedOut) setTimeout(accountSelector, 600);
	window.__mockShowAccounts = accountSelector;
	function signInPage() {
		let route = document.querySelector('yt-route');
		if (!route) {
			route = node('yt-route', { style: 'position:fixed;left:0;top:0;right:0;bottom:0;display:block;z-index:15;background:#000;color:#fff' });
			document.body.appendChild(route);
		}
		const pageEl = node('ytlr-sign-in-page', { style: 'display:block;padding:60px' }, [
			text('Sign in to YouTube', 44),
			node('ytlr-qr-code-renderer', { style: 'display:block;width:240px;height:240px;background:url("' + QR + '") center/contain no-repeat' }),
			text('Go to'),
			text('yt.be/activate', 26),
			text('ABCD-EFGH', 26),
		]);
		route.appendChild(pageEl);
		window.__mockFinishSignIn = () => {
			pageEl.remove();
			window.ytcfg = { get: (k) => (k === 'LOGGED_IN' ? true : undefined) };
		};
	}

	const instance = {
		resolveCommand(cmd) {
			log.push({ resolve: cmd });
			if (cmd.watchEndpoint) location.hash = '#/watch?v=' + cmd.watchEndpoint.videoId;
			else if (cmd.searchEndpoint) location.hash = '#/search';
			else if (cmd.browseEndpoint) location.hash = '#/browse?c=' + cmd.browseEndpoint.browseId;
			else if (cmd.signInEndpoint) signInPage();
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
		// Signed in to YouTube's own screens unless the test says otherwise.
		if (!window.ytcfg) window.ytcfg = { get: (k) => (k === 'LOGGED_IN' ? !window.__mockLoggedOut : k === 'INNERTUBE_CONTEXT' && window.__mockSubsEmpty ? { client: { clientName: 'TVHTML5', clientVersion: '7.20261201' } } : undefined) };
		// YouTube loads its menu at startup.
		JSON.parse(JSON.stringify(guideResponse()));
	}, window.__mockBoot || 400);

	window.__mock = { homeResponse, guideResponse, answer };
})();
