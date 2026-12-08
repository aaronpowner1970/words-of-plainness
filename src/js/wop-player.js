/**
 * WORDS OF PLAINNESS — Singleton Mini-Player
 * ==========================================
 * One sticky footer bar + lyrics drawer, one <audio> element. Any page
 * that triggers playback (Articles "Musical testimonies", chapter-page
 * Musical Testimony pill) calls WopPlayer.play(fileOrDescriptor). The
 * bar auto-hides until first play; volume persists via localStorage.
 *
 * Catalog: reads window.WOP_MUSIC_CATALOG (built by the musicCatalog
 * Eleventy filter). Descriptor keys used: file, audioUrl, title, style,
 * duration, lyricsUrl (optional WebVTT), lyricsHtml (formatted static
 * fallback). Passing just a file string looks it up in the catalog.
 *
 * PER-ARRANGEMENT LYRICS (Lyric-Sync Standard, sections 2-3)
 * ----------------------------------------------------------
 * Lyrics belong to the ARRANGEMENT (one mp3), not the song. Every arrangement
 * entry (a chapter's audio.testimony and each audio.testimony.alternates[]
 * item in chapter frontmatter; each collection[] item and its alternates[] in
 * src/_data/ministryMusic.json) may carry:
 *   lyrics          HTML in the section/verse/chorus/bridge format: this
 *                   arrangement's OWN sung words (a primary's are the page's
 *                   `lyrics:` block).
 *   lyricsSameAs    <mp3 stem> of the arrangement whose sheet this one sings,
 *                   recorded explicitly, never assumed. Every existing
 *                   alternate points at its primary.
 *   lyricsUrl       WebVTT timing file for this arrangement.
 *   lyricsVerified  YYYY-MM-DD, set when the author has listened through (G5).
 *                   Optional; not required for highlighting.
 *   lyricsSource    generation | transcribed. Recorded only; never displayed.
 * The musicCatalog filter (.eleventy.js) resolves lyricsSameAs and hands this
 * file a flat descriptor: lyricsHtml (the resolved sheet), lyricsUrl (nulled
 * at build time when the VTT fails the cue-count or text-match check), and
 * lyricsOwn (an alternate that sings its own words).
 *
 * Lyrics drawer is a progressive enhancement:
 *   • lyricsUrl set  → <track kind="metadata"> + cuechange highlights; the
 *                      active line is kept about 1/3 down the drawer by
 *                      scrollTop arithmetic on the drawer only (the page and
 *                      the sticky bar never move). Instant under
 *                      prefers-reduced-motion.
 *   • lyricsUrl null → renders lyricsHtml statically (no highlight).
 *   • lyricsOwn      → one quiet header line, "Lyrics as sung in this
 *                      arrangement".
 *   • section labels → with a VTT, each bracketed label from lyricsHtml
 *                      (<p class="section">) sits directly above the first
 *                      cue line of its section, but only when the sheet's
 *                      sung lines match the cues line for line by the
 *                      validator's rule (sheetLabelsByCue below). Labels are
 *                      headings, not cue lines: they never highlight and never
 *                      move the cue-to-line mapping. No match: one plain list,
 *                      as before. (Ruling MUSIC-DRAWER-SECTION-LABELS.)
 *
 * Auto-open: starting a track by a visitor gesture (title click, play
 * button, space bar, prev/next) opens the drawer when the arrangement has
 * lyrics. Closing the drawer by hand sets an in-memory page flag
 * (listenOnly, a closure variable: never localStorage, sessionStorage or
 * cookies) that suppresses every auto-open until the visitor reopens the
 * drawer by hand; a reload clears it. Scrolling the drawer by hand pauses
 * auto-follow for ~4s; highlighting continues.
 *
 * Listen deep link: #listen=<song-slug> cues (never plays) the song
 * named by a [data-listen-slug] anchor on the page, opens the lyrics
 * drawer, and leaves the play button glowing for the reader's tap.
 *
 * Continuous play (/music/): when a track ends the next arrangement in the queue (catalog
 * order) starts, its lyrics panel follows it (opens for lyrics, closes for an instrumental,
 * never overriding a visitor's listen-only choice) and the last track stops. setContinuous()
 * is driven by the page's "Continuous play" switch, remembered in localStorage.
 *
 * Playlist mode (OPT-IN, /music/ only):
 *   Call WopPlayer.setQueue([...files]) to activate — reveals shuffle,
 *   prev/next, and repeat (off / all / one) transport buttons, enables
 *   auto-advance on 'ended', and skip-on-error. Single-track callers
 *   (/articles/, chapter pages) don't call setQueue and get the plain
 *   bar unchanged. Behavior ported from the legacy src/js/music-player.js.
 */
(function () {
    'use strict';

    var VOLUME_KEY = 'wop-music-volume';
    var FOLLOW_PAUSE_MS = 4000;   // auto-follow rests this long after a manual scroll

    // Listen-only flag: in memory ONLY (a reload resets it by design).
    var listenOnly = false;

    var P = {
        audio: null,
        root: null,
        els: {},
        currentFile: null,
        currentDesc: null,
        vttTrackEl: null,
        vttLines: [],       // array of {el, cue}
        activeLineEl: null,
        followResumeAt: 0,      // epoch ms; auto-follow is paused until then
        followTimer: null,
        advancing: false,       // true while an auto-advance (no gesture) starts a track
        continuous: true,       // playlist mode: start the next arrangement when one ends (/music/ toggle)
        loadToken: 0,
        prefersReducedMotion: false,
        initialized: false,

        // Playlist mode (opt-in via setQueue). Ignored when queue is empty.
        queue: [],           // ordered file names
        queueIndex: -1,      // index of currentFile in queue, or -1 if off-queue
        shuffle: false,
        shuffleOrder: [],
        repeat: 'off',       // 'off' | 'all' | 'one'

        // Public API — resolve a file id or descriptor and start playback.
        play: function (arg) {
            if (!this.initialized) this.init();
            var desc = this.resolve(arg);
            if (!desc || !desc.audioUrl) return;

            if (this.currentFile === desc.file && this.audio.src) {
                this.togglePlay();
                return;
            }

            this.load(desc);
            // Lyrics panel follows the track: opens for an arrangement with lyrics (unless the
            // visitor chose listen-only), closes for an instrumental (no panel, flag untouched).
            if (this.hasLyrics()) this.autoOpenDrawer(); else this.closeDrawer();
            var thisToken = this.loadToken;
            this.els.btnPlay.classList.add('wp-loading');

            var self = this;
            this.audio.play().catch(function (err) {
                if (thisToken !== self.loadToken) return;         // superseded
                // Always clear the loading spinner — AbortError (superseded
                // load) and NotAllowedError (autoplay blocked) used to return
                // early leaving wp-loading stuck on the play button forever.
                self.els.btnPlay.classList.remove('wp-loading');
                if (err && err.name === 'AbortError') return;
                if (err && err.name === 'NotAllowedError') {
                    // Autoplay blocked (Safari/iOS/Firefox on deep-link entry
                    // and gesture-less plays). The bar stays visible with the
                    // track loaded and the play button keeps glowing (load()
                    // set .wp-glow; only a real 'playing' event clears it).
                    return;
                }
                console.warn('WopPlayer: play failed —', err && err.message);
            });
        },

        // Public API — open the bar with a track loaded but NOT playing.
        // Used by #listen= deep links: no play() without a user gesture.
        cue: function (arg) {
            if (!this.initialized) this.init();
            var desc = this.resolve(arg);
            if (!desc || !desc.audioUrl) return false;
            if (this.currentFile !== desc.file || !this.audio.src) {
                this.audio.preload = 'metadata';   // show the duration
                this.load(desc);
            }
            return true;
        },

        // Shared by play() and cue(): swap in a new track, show the bar,
        // and light the play-button glow until playback actually starts.
        load: function (desc) {
            this.loadToken++;

            this.currentFile = desc.file;
            this.currentDesc = desc;
            // In playlist mode, track the queue index so prev/next and
            // auto-advance work regardless of whether this play was triggered
            // by the transport or by a direct row click (including off-queue
            // rows like an alternate clicked while scope is Core Journey).
            this.queueIndex = this.queue.length ? this.queue.indexOf(desc.file) : -1;

            this.audio.pause();
            this.detachVttTrack();
            this.audio.src = desc.audioUrl;
            this.updateMeta(desc);
            this.attachLyrics(desc);
            this.showBar();
            this.setPlayIcon(false);
            this.root.classList.add('wp-glow');
        },

        // ── Playlist mode API (opt-in — /music/ activates; other pages don't) ──

        setQueue: function (files) {
            if (!this.initialized) this.init();
            this.queue = Array.isArray(files) ? files.slice() : [];
            // Recompute queueIndex against the new queue so the transport
            // handles the currently-playing track correctly if it's still in.
            this.queueIndex = this.currentFile ? this.queue.indexOf(this.currentFile) : -1;
            if (this.shuffle) this.generateShuffleOrder();
            this.root.classList.toggle('wp-playlist-mode', this.queue.length > 0);
        },

        clearQueue: function () {
            this.setQueue([]);
        },

        playlistMode: function () {
            return this.queue.length > 0;
        },

        // Continuous play on/off (the /music/ page persists the choice). Off: a track
        // that ends simply stops; repeat-one still loops.
        setContinuous: function (on) {
            this.continuous = !!on;
        },

        playIndex: function (i) {
            if (i < 0 || i >= this.queue.length) return;
            this.play(this.queue[i]);
        },

        // Auto-advance / skip-on-error (continuous play). The drawer still follows the
        // track, and a visitor's listen-only choice still holds.
        playAdvance: function (i) {
            this.advancing = true;
            try { this.playIndex(i); } finally { this.advancing = false; }
        },

        prev: function () {
            if (!this.playlistMode() || !this.queue.length) return;
            // Restart current if we're more than 3s in — familiar player behavior.
            if (this.audio.currentTime > 3) { this.audio.currentTime = 0; return; }
            var i = this.getAdjacentIndex(-1);
            if (i !== -1) this.playIndex(i);
        },

        next: function () {
            if (!this.playlistMode() || !this.queue.length) return;
            var i = this.getAdjacentIndex(1);
            if (i !== -1) this.playIndex(i);
        },

        getAdjacentIndex: function (direction) {
            var n = this.queue.length;
            if (!n) return -1;
            // If off-queue (queueIndex=-1), prev/next drops us into the queue
            // at the start (or end) instead of no-op.
            if (this.queueIndex === -1) {
                if (this.shuffle) return this.shuffleOrder[direction > 0 ? 0 : this.shuffleOrder.length - 1];
                return direction > 0 ? 0 : n - 1;
            }
            if (this.shuffle) {
                var pos = this.shuffleOrder.indexOf(this.queueIndex);
                var np = pos + direction;
                if (np >= 0 && np < this.shuffleOrder.length) return this.shuffleOrder[np];
                if (this.repeat === 'all') {
                    return direction > 0 ? this.shuffleOrder[0]
                                         : this.shuffleOrder[this.shuffleOrder.length - 1];
                }
                return -1;
            }
            var ni = this.queueIndex + direction;
            if (ni >= 0 && ni < n) return ni;
            if (this.repeat === 'all') return direction > 0 ? 0 : n - 1;
            return -1;
        },

        getNextAutoAdvance: function () {
            // Auto-advance never wraps on its own — end-of-list needs repeat=all
            // to reshuffle and restart. Off-queue direct plays fall through to
            // the start of the queue so the reader isn't stranded.
            if (!this.queue.length) return -1;
            if (this.queueIndex === -1) {
                return this.shuffle ? (this.shuffleOrder[0] || 0) : 0;
            }
            if (this.shuffle) {
                var pos = this.shuffleOrder.indexOf(this.queueIndex);
                var np = pos + 1;
                return np < this.shuffleOrder.length ? this.shuffleOrder[np] : -1;
            }
            var ni = this.queueIndex + 1;
            return ni < this.queue.length ? ni : -1;
        },

        toggleShuffle: function () {
            this.shuffle = !this.shuffle;
            this.els.btnShuffle.classList.toggle('wp-active', this.shuffle);
            this.els.btnShuffle.setAttribute('aria-pressed', this.shuffle ? 'true' : 'false');
            this.els.btnShuffle.title = 'Shuffle: ' + (this.shuffle ? 'On' : 'Off');
            if (this.shuffle) this.generateShuffleOrder();
            else this.shuffleOrder = [];
        },

        generateShuffleOrder: function () {
            // Fisher-Yates, ported from legacy music-player.js.
            var n = this.queue.length;
            this.shuffleOrder = [];
            for (var i = 0; i < n; i++) this.shuffleOrder.push(i);
            for (var j = n - 1; j > 0; j--) {
                var k = Math.floor(Math.random() * (j + 1));
                var tmp = this.shuffleOrder[j];
                this.shuffleOrder[j] = this.shuffleOrder[k];
                this.shuffleOrder[k] = tmp;
            }
        },

        toggleRepeat: function () {
            var modes = ['off', 'all', 'one'];
            var i = modes.indexOf(this.repeat);
            this.repeat = modes[(i + 1) % modes.length];
            var b = this.els.btnRepeat;
            b.classList.toggle('wp-active', this.repeat !== 'off');
            b.title = 'Repeat: ' + (this.repeat === 'off' ? 'Off'
                                   : this.repeat === 'all' ? 'All' : 'One');
            this.els.repeatBadge.style.display = this.repeat === 'one' ? 'block' : 'none';
        },

        resolve: function (arg) {
            if (!arg) return null;
            if (typeof arg === 'string') {
                var cat = window.WOP_MUSIC_CATALOG || {};
                return cat[arg] || null;
            }
            // Descriptor object; ensure audioUrl fallback from file
            if (!arg.audioUrl && arg.file) {
                arg.audioUrl = 'https://media.wordsofplainness.org/web/' + arg.file;
            }
            return arg;
        },

        init: function () {
            if (this.initialized) return;
            this.initialized = true;
            this.prefersReducedMotion = window.matchMedia &&
                window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            this.buildDom();
            this.bindEvents();
            this.loadVolume();
        },

        buildDom: function () {
            var root = document.createElement('div');
            root.id = 'wopPlayer';
            root.className = 'wp';
            root.setAttribute('hidden', '');
            root.innerHTML = [
                '<div class="wp-bar" role="region" aria-label="Music player">',
                    // Transport (playlist mode only — hidden by CSS unless .wp has .wp-playlist-mode).
                    '<button class="wp-btn wp-tx wp-shuffle" type="button" title="Shuffle: Off" aria-label="Toggle shuffle" aria-pressed="false">',
                        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
                    '</button>',
                    '<button class="wp-btn wp-tx wp-prev" type="button" aria-label="Previous track">',
                        '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="19 20 9 12 19 4 19 20"/><rect x="4" y="4" width="2" height="16"/></svg>',
                    '</button>',
                    '<button class="wp-btn wp-play" type="button" aria-label="Play/Pause">',
                        '<svg class="wp-icon-play" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><polygon points="5 3 20 12 5 21"/></svg>',
                        '<svg class="wp-icon-pause" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" style="display:none"><rect x="5" y="3" width="4" height="18"/><rect x="15" y="3" width="4" height="18"/></svg>',
                    '</button>',
                    '<button class="wp-btn wp-tx wp-next" type="button" aria-label="Next track">',
                        '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4"/><rect x="18" y="4" width="2" height="16"/></svg>',
                    '</button>',
                    '<button class="wp-btn wp-tx wp-repeat" type="button" title="Repeat: Off" aria-label="Cycle repeat mode">',
                        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
                        '<span class="wp-repeat-badge" aria-hidden="true">1</span>',
                    '</button>',
                    '<div class="wp-meta">',
                        '<div class="wp-title" aria-live="polite">—</div>',
                        '<div class="wp-style"></div>',
                    '</div>',
                    '<div class="wp-scrub">',
                        '<span class="wp-time wp-time-cur">0:00</span>',
                        '<input type="range" class="wp-progress" min="0" max="1000" value="0" step="1" aria-label="Seek">',
                        '<span class="wp-time wp-time-tot">0:00</span>',
                    '</div>',
                    '<div class="wp-vol">',
                        '<button class="wp-btn wp-mute" type="button" aria-label="Toggle mute">',
                            '<svg class="wp-icon-vol" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
                            '<svg class="wp-icon-mute" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="display:none"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
                        '</button>',
                        '<input type="range" class="wp-volume" min="0" max="100" value="80" aria-label="Volume">',
                    '</div>',
                    '<button class="wp-btn wp-lyrics-toggle" type="button" aria-expanded="false" aria-controls="wopDrawer">',
                        '<span>Lyrics</span>',
                        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 15 12 9 18 15"/></svg>',
                    '</button>',
                    '<button class="wp-btn wp-close" type="button" aria-label="Close player">',
                        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
                    '</button>',
                    '<audio class="wp-audio" preload="none"></audio>',
                '</div>',
                '<div class="wp-drawer" id="wopDrawer" hidden>',
                    '<div class="wp-drawer-inner">',
                        '<p class="wp-drawer-note" hidden>Lyrics as sung in this arrangement</p>',
                        '<div class="wp-drawer-body" aria-live="off"></div>',
                    '</div>',
                '</div>'
            ].join('');
            document.body.appendChild(root);

            this.root = root;
            this.audio = root.querySelector('.wp-audio');
            this.els = {
                bar:          root.querySelector('.wp-bar'),
                btnShuffle:   root.querySelector('.wp-shuffle'),
                btnPrev:      root.querySelector('.wp-prev'),
                btnPlay:      root.querySelector('.wp-play'),
                btnNext:      root.querySelector('.wp-next'),
                btnRepeat:    root.querySelector('.wp-repeat'),
                repeatBadge:  root.querySelector('.wp-repeat-badge'),
                iconPlay:     root.querySelector('.wp-icon-play'),
                iconPause:    root.querySelector('.wp-icon-pause'),
                title:        root.querySelector('.wp-title'),
                style:        root.querySelector('.wp-style'),
                timeCur:      root.querySelector('.wp-time-cur'),
                timeTot:      root.querySelector('.wp-time-tot'),
                progress:     root.querySelector('.wp-progress'),
                btnMute:      root.querySelector('.wp-mute'),
                iconVol:      root.querySelector('.wp-icon-vol'),
                iconMute:     root.querySelector('.wp-icon-mute'),
                volume:       root.querySelector('.wp-volume'),
                btnLyrics:    root.querySelector('.wp-lyrics-toggle'),
                btnClose:     root.querySelector('.wp-close'),
                drawer:       root.querySelector('.wp-drawer'),
                drawerNote:   root.querySelector('.wp-drawer-note'),
                drawerBody:   root.querySelector('.wp-drawer-body')
            };
        },

        bindEvents: function () {
            var self = this, a = this.audio;

            a.addEventListener('play',           function () { self.setPlayIcon(true); self.els.btnPlay.classList.remove('wp-loading'); });
            // The glow's job is done once sound starts; it never returns on
            // pause. ('playing', not 'play', so it holds through buffering.)
            a.addEventListener('playing',        function () { self.root.classList.remove('wp-glow'); });
            a.addEventListener('pause',          function () { self.setPlayIcon(false); });
            a.addEventListener('loadedmetadata', function () { self.els.timeTot.textContent = fmt(a.duration); });
            a.addEventListener('timeupdate',     function () { self.onTimeUpdate(); });
            a.addEventListener('ended',          function () { self.onEnded(); });
            a.addEventListener('error', function () {
                self.els.btnPlay.classList.remove('wp-loading');
                console.warn('WopPlayer: audio error', a.error);
                // Skip-on-error: in playlist mode, jump to the next track so a
                // single missing file doesn't stall the whole queue.
                if (self.playlistMode()) {
                    var nxt = self.getNextAutoAdvance();
                    if (nxt !== -1) setTimeout(function () { self.playAdvance(nxt); }, 400);
                }
            });

            this.els.btnPlay.addEventListener('click',    function () { self.togglePlay(); });
            this.els.btnClose.addEventListener('click',   function () { self.stopAndHide(); });
            // A visitor's click on the Lyrics button is a hand toggle: closing
            // sets the listen-only flag, opening clears it.
            this.els.btnLyrics.addEventListener('click',  function () { self.toggleDrawer(true); });
            // Manual browse of the drawer pauses auto-follow (highlighting continues).
            ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'].forEach(function (ev) {
                self.els.drawer.addEventListener(ev, function () { self.pauseFollow(); }, { passive: true });
            });
            this.els.btnPrev.addEventListener('click',    function () { self.prev(); });
            this.els.btnNext.addEventListener('click',    function () { self.next(); });
            this.els.btnShuffle.addEventListener('click', function () { self.toggleShuffle(); });
            this.els.btnRepeat.addEventListener('click',  function () { self.toggleRepeat(); });

            this.els.progress.addEventListener('input', function (e) {
                if (!a.duration) return;
                a.currentTime = (parseFloat(e.target.value) / 1000) * a.duration;
            });

            this.els.volume.addEventListener('input', function (e) {
                var v = parseInt(e.target.value, 10);
                a.volume = v / 100;
                a.muted = false;
                try { localStorage.setItem(VOLUME_KEY, String(v)); } catch (_) {}
                self.updateMuteIcon();
            });

            this.els.btnMute.addEventListener('click', function () {
                a.muted = !a.muted;
                self.updateMuteIcon();
            });

            // Keyboard: space toggles playback while the bar is visible and
            // focus isn't in a text field.
            document.addEventListener('keydown', function (e) {
                if (self.root.hasAttribute('hidden')) return;
                var t = e.target;
                if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
                if (e.code === 'Space') {
                    e.preventDefault();
                    self.togglePlay();
                }
            });
        },

        togglePlay: function () {
            if (!this.audio.src) return;
            if (this.audio.paused) {
                this.autoOpenDrawer();
                this.audio.play().catch(function () {});
            } else {
                this.audio.pause();
            }
        },

        onTimeUpdate: function () {
            var a = this.audio;
            this.els.timeCur.textContent = fmt(a.currentTime);
            if (a.duration) {
                this.els.progress.value = String((a.currentTime / a.duration) * 1000);
            }
        },

        onEnded: function () {
            this.setPlayIcon(false);
            this.els.progress.value = '0';
            this.els.timeCur.textContent = '0:00';
            this.clearActiveLine();

            if (!this.playlistMode()) return;

            // Repeat-one loops the same track regardless of shuffle.
            if (this.repeat === 'one') {
                this.audio.currentTime = 0;
                var self = this;
                this.audio.play().catch(function () {});
                return;
            }

            if (!this.continuous) return;

            var nxt = this.getNextAutoAdvance();
            if (nxt !== -1) {
                this.playAdvance(nxt);
                return;
            }
            if (this.repeat === 'all') {
                // End of pass with repeat-all: reshuffle (if shuffling) and restart from top.
                if (this.shuffle) this.generateShuffleOrder();
                this.playAdvance(this.shuffle ? this.shuffleOrder[0] : 0);
            }
            // Else: end of list, no repeat — leave the bar showing but idle.
        },

        setPlayIcon: function (isPlaying) {
            this.els.iconPlay.style.display  = isPlaying ? 'none' : '';
            this.els.iconPause.style.display = isPlaying ? '' : 'none';
            this.els.btnPlay.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
        },

        updateMeta: function (desc) {
            this.els.title.textContent = desc.title || '';
            var style = desc.style || '';
            if (!desc.isMinistry && desc.chapter) {
                style = (style ? style + ' · ' : '') + 'Chapter ' + desc.chapter;
            }
            this.els.style.textContent = style;
        },

        updateMuteIcon: function () {
            var muted = this.audio.muted || this.audio.volume === 0;
            this.els.iconVol.style.display  = muted ? 'none' : '';
            this.els.iconMute.style.display = muted ? '' : 'none';
        },

        loadVolume: function () {
            var raw;
            try { raw = localStorage.getItem(VOLUME_KEY); } catch (_) { raw = null; }
            var v = raw == null ? 80 : parseInt(raw, 10);
            if (isNaN(v)) v = 80;
            this.audio.volume = v / 100;
            this.els.volume.value = String(v);
            this.updateMuteIcon();
        },

        showBar: function () {
            if (this.root.hasAttribute('hidden')) {
                this.root.removeAttribute('hidden');
                document.body.classList.add('wp-visible');
            }
        },

        stopAndHide: function () {
            this.audio.pause();
            this.audio.removeAttribute('src');
            try { this.audio.load(); } catch (_) {}
            this.detachVttTrack();
            this.clearActiveLine();
            this.els.drawerBody.innerHTML = '';
            this.els.drawerNote.hidden = true;
            this.closeDrawer();
            this.currentFile = null;
            this.currentDesc = null;
            this.root.setAttribute('hidden', '');
            this.root.classList.remove('wp-glow');
            document.body.classList.remove('wp-visible');
            this.setPlayIcon(false);
        },

        // ── Lyrics ──────────────────────────────────────────────

        // byVisitor: true only for the Lyrics button. Hand-closing sets the
        // listen-only flag; hand-opening clears it.
        toggleDrawer: function (byVisitor) {
            if (this.els.drawer.hasAttribute('hidden')) {
                if (byVisitor === true) listenOnly = false;
                this.openDrawer();
            } else {
                if (byVisitor === true) listenOnly = true;
                this.closeDrawer();
            }
        },

        hasLyrics: function () {
            var d = this.currentDesc;
            return !!(d && (d.lyricsUrl || d.lyricsHtml));
        },

        // Default experience: playback started by a visitor opens the drawer,
        // unless they have chosen listen-only for this page session.
        autoOpenDrawer: function () {
            if (listenOnly || !this.hasLyrics()) return;
            if (this.els.drawer.hasAttribute('hidden')) this.openDrawer();
        },

        openDrawer: function () {
            this.els.drawer.removeAttribute('hidden');
            this.els.btnLyrics.setAttribute('aria-expanded', 'true');
            this.root.classList.add('wp-drawer-open');
            // Put the currently-active line in place on open.
            this.followResumeAt = 0;
            if (this.activeLineEl) this.scrollLineIntoView(this.activeLineEl, true);
        },

        closeDrawer: function () {
            this.els.drawer.setAttribute('hidden', '');
            this.els.btnLyrics.setAttribute('aria-expanded', 'false');
            this.root.classList.remove('wp-drawer-open');
        },

        // A manual scroll/touch/key in the drawer rests auto-follow for ~4s,
        // then snaps back to the sung line without waiting for the next cue.
        pauseFollow: function () {
            var self = this;
            this.followResumeAt = Date.now() + FOLLOW_PAUSE_MS;
            if (this.followTimer) clearTimeout(this.followTimer);
            this.followTimer = setTimeout(function () {
                self.followTimer = null;
                self.followResumeAt = 0;
                if (self.activeLineEl && !self.els.drawer.hasAttribute('hidden')) {
                    self.scrollLineIntoView(self.activeLineEl, true);
                }
            }, FOLLOW_PAUSE_MS + 30);
        },

        attachLyrics: function (desc) {
            this.els.drawerBody.innerHTML = '';
            this.vttLines = [];
            this.activeLineEl = null;
            // Quiet header line only for an alternate that sings its own words.
            this.els.drawerNote.hidden = !(desc.isAlternate && desc.lyricsOwn);

            if (desc.lyricsUrl) {
                this.attachVttTrack(desc.lyricsUrl, desc.lyricsHtml);
            } else if (desc.lyricsHtml) {
                var wrap = document.createElement('div');
                wrap.className = 'wp-static-lyrics';
                wrap.innerHTML = desc.lyricsHtml;
                this.els.drawerBody.appendChild(wrap);
            } else {
                var empty = document.createElement('p');
                empty.className = 'wp-lyrics-empty';
                empty.textContent = 'Lyrics not available for this testimony.';
                this.els.drawerBody.appendChild(empty);
            }
        },

        // sheetHtml: this arrangement's lyricsHtml, read only for its section
        // labels (renderVttLines). The cues alone still make the lines.
        attachVttTrack: function (vttUrl, sheetHtml) {
            // <track> requires the audio element to be CORS-enabled ONLY when
            // the track src is cross-origin from the page. Same-origin VTTs
            // (shipped under /assets/lyrics/) work without CORS on either
            // side, which lets the pilot avoid a Cloudflare-dashboard round
            // trip to expand R2 bucket CORS beyond the two production hosts.
            if (isCrossOrigin(vttUrl)) this.audio.crossOrigin = 'anonymous';
            var t = document.createElement('track');
            t.kind = 'metadata';
            t.src = vttUrl;
            t.default = true;
            this.audio.appendChild(t);
            this.vttTrackEl = t;

            var self = this;
            t.addEventListener('load', function () {
                self.renderVttLines(t.track, sheetHtml);
                if (t.track) t.track.mode = 'hidden'; // fires cuechange without rendering native captions
                if (t.track) {
                    t.track.addEventListener('cuechange', function () {
                        self.onCueChange(t.track);
                    });
                }
            });
            // Some browsers won't fire 'load' if src is empty/errors — no-op is fine.
        },

        // One <li> per cue, in cue order; vttLines[i] is cue i. When the sheet
        // matches (sheetLabelsByCue), a label heading goes in before cue i's
        // line wherever the sheet has one, and the lines continue in a new
        // list. The <li> elements, their order and data-cue-index are the
        // same either way.
        renderVttLines: function (track, sheetHtml) {
            if (!track || !track.cues) return;
            var body = this.els.drawerBody;
            body.innerHTML = '';
            var labelsAt = sheetLabelsByCue(sheetHtml, track.cues);
            var list = document.createElement('ol');
            list.className = 'wp-vtt-lines';
            for (var i = 0; i < track.cues.length; i++) {
                if (labelsAt && labelsAt[i]) {
                    if (list.firstChild) {
                        body.appendChild(list);
                        list = document.createElement('ol');
                        list.className = 'wp-vtt-lines';
                    }
                    appendSheetLabels(body, labelsAt[i]);
                }
                var cue = track.cues[i];
                var li = document.createElement('li');
                li.className = 'wp-vtt-line';
                li.textContent = cue.text;
                li.dataset.cueIndex = String(i);
                list.appendChild(li);
                this.vttLines.push({ el: li, cue: cue });
            }
            body.appendChild(list);
            // A label after the sheet's last line (none today) stays last.
            if (labelsAt && labelsAt[track.cues.length]) appendSheetLabels(body, labelsAt[track.cues.length]);
        },

        onCueChange: function (track) {
            var active = track.activeCues && track.activeCues[0];
            if (!active) return;
            for (var i = 0; i < this.vttLines.length; i++) {
                if (this.vttLines[i].cue === active) {
                    this.setActiveLine(this.vttLines[i].el);
                    return;
                }
            }
        },

        setActiveLine: function (el) {
            if (this.activeLineEl === el) return;
            if (this.activeLineEl) this.activeLineEl.classList.remove('wp-vtt-active');
            this.activeLineEl = el;
            el.classList.add('wp-vtt-active');
            if (!this.els.drawer.hasAttribute('hidden')) this.scrollLineIntoView(el);
        },

        // Moves ONLY the drawer's own scroll container (scrollTop arithmetic,
        // never scrollIntoView, which can drag the page and the sticky bar
        // with it). The active line sits about 1/3 down the drawer. `force`
        // overrides the post-manual-scroll rest.
        scrollLineIntoView: function (el, force) {
            if (!force && Date.now() < this.followResumeAt) return;
            var d = this.els.drawer;
            if (d.hasAttribute('hidden') || !d.clientHeight) return;
            var delta = el.getBoundingClientRect().top - d.getBoundingClientRect().top;
            var top = Math.max(0, d.scrollTop + delta - d.clientHeight / 3);
            var reduce = this.prefersReducedMotion;
            try {
                d.scrollTo({ top: top, behavior: (reduce || force) ? 'auto' : 'smooth' });
            } catch (_) {
                d.scrollTop = top;
            }
        },

        clearActiveLine: function () {
            if (this.activeLineEl) this.activeLineEl.classList.remove('wp-vtt-active');
            this.activeLineEl = null;
        },

        detachVttTrack: function () {
            if (this.vttTrackEl && this.vttTrackEl.parentNode) {
                this.vttTrackEl.parentNode.removeChild(this.vttTrackEl);
            }
            this.vttTrackEl = null;
            this.vttLines = [];
            this.activeLineEl = null;
            // Drop CORS mode so the next plain-mp3 track loads without needing
            // the CDN to send Access-Control-Allow-Origin headers.
            this.audio.removeAttribute('crossorigin');
        }
    };

    function fmt(seconds) {
        if (!seconds || !isFinite(seconds)) return '0:00';
        var m = Math.floor(seconds / 60);
        var s = Math.floor(seconds % 60);
        return m + ':' + (s < 10 ? '0' + s : s);
    }

    // ── Section labels from the sheet (MUSIC-DRAWER-SECTION-LABELS) ──
    //
    // sheetLabelsByCue(html, cues) returns { cueIndex: [<p class="section">,
    // ...] } for the labels of this arrangement's sheet, or null when the
    // sheet has no labels or does not match the cues. Lines are read the way
    // tools/wop_lyrics_extract.py extract_lines() reads them: every <p> is
    // sung except .section (its NON_SUNG set), a <br> at any depth ends a
    // line, whitespace is collapsed and empty lines are dropped. They are
    // compared the way tools/wop_validate_lyrics.py compares them: the
    // counts must be equal, then norm() must be equal line for line. Any
    // difference returns null and the drawer shows no labels for that
    // arrangement. The sheet's own text is never changed.
    var SHEET_LABEL_CLASS = 'section';

    function sheetLabelsByCue(html, cues) {
        if (!html || !cues || !cues.length) return null;
        var tpl = document.createElement('template');
        if (!('content' in tpl)) return null;
        tpl.innerHTML = html;               // inert: nothing in a template loads or runs
        var paras = tpl.content.querySelectorAll('p');
        var lines = [], at = {}, found = false;
        for (var i = 0; i < paras.length; i++) {
            var p = paras[i];
            if (p.classList.contains(SHEET_LABEL_CLASS)) {
                (at[lines.length] = at[lines.length] || []).push(p);
                found = true;
                continue;
            }
            var buf = [];
            walkSheetLines(p, buf, lines);
            flushSheetLine(buf, lines);
        }
        if (!found || lines.length !== cues.length) return null;
        for (var j = 0; j < lines.length; j++) {
            if (normLyric(lines[j]) !== normLyric(cues[j].text)) return null;
        }
        return at;
    }

    function walkSheetLines(node, buf, lines) {
        for (var c = node.firstChild; c; c = c.nextSibling) {
            if (c.nodeType === 3) buf.push(c.nodeValue);
            else if (c.nodeType === 1) {
                if (c.nodeName === 'BR') flushSheetLine(buf, lines);
                else walkSheetLines(c, buf, lines);
            }
        }
    }

    function flushSheetLine(buf, lines) {
        var text = buf.join('').replace(/\s+/g, ' ').trim();
        if (text) lines.push(text);
        buf.length = 0;
    }

    // wop_validate_lyrics.py norm(): unescape entities; curly quotes to
    // straight; en dash, em dash and horizontal bar to a hyphen; whitespace
    // collapsed; case folded.
    function normLyric(s) {
        return unescapeHtml(String(s))
            .replace(/[‘’]/g, "'")
            .replace(/[“”]/g, '"')
            .replace(/[–—―]/g, '-')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    var entityBox = null;
    function unescapeHtml(s) {
        if (s.indexOf('&') === -1) return s;
        entityBox = entityBox || document.createElement('textarea');
        entityBox.innerHTML = s;            // a textarea decodes entities and never parses tags
        return entityBox.value;
    }

    // A label is a heading (role=heading, level 3), outside every lyric
    // list, holding a copy of the sheet label's own content (its <strong>
    // and its punctuation exactly as the sheet has them).
    function appendSheetLabels(body, sections) {
        for (var k = 0; k < sections.length; k++) {
            var h = document.createElement('p');
            h.className = 'wp-vtt-label';
            h.setAttribute('role', 'heading');
            h.setAttribute('aria-level', '3');
            var kids = sections[k].childNodes;
            for (var m = 0; m < kids.length; m++) h.appendChild(document.importNode(kids[m], true));
            body.appendChild(h);
        }
    }

    function isCrossOrigin(url) {
        // Relative URLs are always same-origin.
        if (!/^https?:\/\//i.test(url)) return false;
        try {
            return new URL(url, window.location.href).origin !== window.location.origin;
        } catch (_) {
            return true;
        }
    }

    // Deep-link handler — /music/?play=FILENAME arms and plays the track.
    // Runs after init so P.play() has a built DOM and event bindings. Reads
    // ?play=, decodes it, requires the file to exist in WOP_MUSIC_CATALOG,
    // then calls P.play(). If autoplay policy blocks the play() promise, the
    // bar stays open and the play button keeps its .wp-glow until the first
    // real 'playing' event (see load() and bindEvents). The ?play= parameter
    // is stripped with history.replaceState so a refresh doesn't re-fire.
    //
    // On /music/, also scroll the matching playlist row into view and mark
    // it as the current row so the reader sees where the track lives.
    //
    // Optional &lyrics=1 opens the lyrics drawer once the track has LOADED
    // (P.play() attaches lyrics synchronously before calling audio.play()),
    // so the drawer shows even when autoplay is blocked and the player lands
    // in the armed-but-paused state. Absent the parameter, behaviour is
    // unchanged. It is stripped alongside ?play= below.
    function processDeepLink() {
        var params = new URLSearchParams(window.location.search);
        var raw = params.get('play');
        var wantLyrics = !!params.get('lyrics') && params.get('lyrics') !== '0';
        if (!raw) return;
        var file;
        try { file = decodeURIComponent(raw); } catch (_) { file = raw; }

        var catalog = window.WOP_MUSIC_CATALOG || {};
        if (!catalog[file]) return;

        // /music/-specific decoration: scroll the row into view and mark it.
        if (window.location.pathname.replace(/\/+$/, '') === '/music') {
            var row = document.querySelector(
                '.playlist-row[data-play-file="' + cssEscape(file) + '"]'
            );
            if (row) {
                row.classList.add('playlist-row--current');
                try { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
                catch (_) { row.scrollIntoView(); }
            }
        }

        P.play(file);
        if (wantLyrics) P.openDrawer();

        // Strip ?play= (and &lyrics=) so refresh doesn't re-fire. Preserve
        // any other params.
        params.delete('play');
        params.delete('lyrics');
        var qs = params.toString();
        var newUrl = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
        try { history.replaceState(null, '', newUrl); } catch (_) {}
    }

    // Minimal CSS.escape polyfill for the row selector — modern browsers
    // have it natively; fall back to a safe passthrough for older ones.
    function cssEscape(s) {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(s);
        return String(s).replace(/["\\]/g, '\\$&');
    }

    // Listen deep link — #listen=<song-slug> on any page whose markup
    // carries a matching [data-listen-slug][data-listen-file] anchor
    // (components/listen-anchor.njk). Opens the bar with the song's primary
    // arrangement cued, opens the lyrics drawer, and moves focus to the
    // glowing play button. It never calls play(): the reader starts the
    // music. Unknown or malformed slugs fall through silently. The hash is
    // left in place so the address bar stays shareable.
    function processListenFragment() {
        var m = /^#listen=([^&#]+)$/.exec(window.location.hash || '');
        if (!m) return;
        var slug;
        try { slug = decodeURIComponent(m[1]).toLowerCase(); } catch (_) { return; }

        var anchors = document.querySelectorAll('[data-listen-slug][data-listen-file]');
        var file = null;
        for (var i = 0; i < anchors.length; i++) {
            if (anchors[i].getAttribute('data-listen-slug') === slug) {
                file = anchors[i].getAttribute('data-listen-file');
                break;
            }
        }
        if (!file || !P.cue(file)) return;

        P.openDrawer();
        // The bar is position:fixed, so it is already in view; focus
        // without letting the browser scroll the page underneath it.
        try { P.els.btnPlay.focus({ preventScroll: true }); }
        catch (_) { P.els.btnPlay.focus(); }
    }

    function start() {
        P.init();
        processDeepLink();
        processListenFragment();
        window.addEventListener('hashchange', processListenFragment);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }

    window.WopPlayer = P;
})();
