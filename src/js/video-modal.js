/**
 * WORDS OF PLAINNESS — shared video pop-up
 * =========================================
 *
 * One YouTube pop-up for /music/ (row Watch buttons, #watch= deep links) and
 * the home page anthem Watch button (CODE-SITE-44; moved out of music.njk
 * unchanged in behaviour). Markup: partials/video-modal.njk. Styles:
 * /css/video-modal.css.
 *
 * Any button with data-action="watch" and data-youtube-id opens the pop-up;
 * data-video-title gives its title. The iframe (youtube-nocookie.com) is
 * created on open and removed on close, so nothing loads from YouTube until a
 * reader asks for it. Opening pauses the site's own audio: the built-in player
 * (WopPlayer, queue and position left alone) and the home page anthem.
 *
 * Page scripts may call WopVideoModal.open(btn, cueOnly): cueOnly cues the
 * video without autoplay (the /music/ #watch= deep link).
 */
(function () {
    'use strict';

    var modal = null, frameBox, modalTitle, ytLink, closeBtn;
    var opener = null;

    function init() {
        if (modal) return true;
        var m = document.getElementById('videoModal');
        if (!m) return false;
        modal = m;
        frameBox = document.getElementById('videoModalFrame');
        modalTitle = document.getElementById('videoModalTitle');
        ytLink = document.getElementById('videoModalYt');
        closeBtn = document.getElementById('videoModalClose');
        modal.addEventListener('click', function (e) { if (e.target.hasAttribute('data-close')) closeVideo(); });
        closeBtn.addEventListener('click', closeVideo);
        return true;
    }

    function focusables() {
        return Array.prototype.slice.call(modal.querySelectorAll('button, a[href], iframe'));
    }

    function pauseSiteAudio() {
        // The built-in player; its queue and position are left alone.
        try { if (window.WopPlayer && window.WopPlayer.audio) window.WopPlayer.audio.pause(); } catch (_) {}
        // The home page anthem (anthem-player.js follows the audio's pause event).
        try {
            var anthem = document.getElementById('anthemAudio');
            if (anthem && !anthem.paused) anthem.pause();
        } catch (_) {}
    }

    function openVideo(btn, cueOnly) {
        if (!init()) return;
        var id = btn.getAttribute('data-youtube-id');
        if (!id || !/^[\w-]{11}$/.test(id)) return;
        opener = btn;
        pauseSiteAudio();
        var title = btn.getAttribute('data-video-title') || '';
        modalTitle.textContent = title;
        var ifr = document.createElement('iframe');
        ifr.src = 'https://www.youtube-nocookie.com/embed/' + id + '?' + (cueOnly ? '' : 'autoplay=1&') + 'rel=0';
        ifr.title = 'Video: ' + title;
        ifr.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen';
        ifr.setAttribute('allowfullscreen', '');
        ifr.referrerPolicy = 'strict-origin-when-cross-origin';
        frameBox.appendChild(ifr);
        ytLink.href = 'https://youtu.be/' + id;
        ytLink.setAttribute('aria-label', 'Open ' + title + ' on YouTube (new tab)');
        var sbw = window.innerWidth - document.documentElement.clientWidth;
        document.body.style.overflow = 'hidden';
        if (sbw > 0) document.body.style.paddingRight = sbw + 'px';
        modal.hidden = false;
        closeBtn.focus();
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('focusin', onFocusIn, true);
    }

    function closeVideo() {
        if (!modal || modal.hidden) return;
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('focusin', onFocusIn, true);
        frameBox.textContent = '';   // removing the iframe stops playback
        modal.hidden = true;
        document.body.style.overflow = '';
        document.body.style.paddingRight = '';
        if (opener) { try { opener.focus(); } catch (_) {} }
        opener = null;
    }

    function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeVideo(); return; }
        if (e.key !== 'Tab') return;
        var f = focusables();
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    function onFocusIn(e) {
        if (!modal.hidden && !modal.contains(e.target)) closeBtn.focus();
    }

    // Watch buttons. stopPropagation keeps the click from reaching a parent
    // that plays audio (a /music/ row, the home anthem play area).
    function bindWatchButtons() {
        document.querySelectorAll('[data-action="watch"][data-youtube-id]').forEach(function (btn) {
            btn.addEventListener('click', function (e) { e.stopPropagation(); openVideo(btn); });
        });
    }

    function start() {
        if (!init()) return;
        bindWatchButtons();
    }

    window.WopVideoModal = { open: openVideo, close: closeVideo };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
