/**
 * fbIgPosts.js (v49)
 *
 * Facebook / Instagram POST collection - the rules, no network.
 *
 * For every KOL the six main searches are run:
 *   "Name" Facebook        "Name", MD Facebook        "Name", DR Facebook
 *   "Name" Instagram       "Name", MD Instagram       "Name", DR Instagram
 * plus (auto search strings) searches generated from the roster row - see buildFbIgQueries.
 *
 * From the results ONLY Facebook / Instagram post links are kept
 * (posts, videos, reels, photos, group posts). Profile / page links are
 * rejected (PROFILE_PAGE), other Facebook / Instagram pages are rejected
 * (NOT_A_POST), and every link on any other website is rejected (OTHER_SITE).
 */

import { cleanName, nameForms, shortAffiliation, shortSpecialty } from './names.js';

export const FBIG_PLATFORMS = ['Facebook', 'Instagram'];

/* ------------------------------------------------------------------ */
/* QUERIES                                                            */
/* ------------------------------------------------------------------ */

/** The KOL's plain name: no quotes, no "Dr." in front, no MD / PhD ... at the end. */
export function plainKolName(kol) {
    const name = cleanName(kol?.name || kol?.KOL_Name);
    if (name) return name;
    return cleanName(`${kol?.firstName || ''} ${kol?.lastName || ''}`);
}

/**
 * The search strings for one KOL.
 *
 * auto = false -> the six fixed searches:
 *   1 "Name" Facebook   2 "Name", MD Facebook   3 "Name", DR Facebook
 *   4 "Name" Instagram  5 "Name", MD Instagram  6 "Name", DR Instagram
 *
 * auto = true (default) -> the six above first, then generated from the roster row:
 *   every other written form of the name   "Jane A. Smith" Facebook / Instagram,
 *     (First Last, First M. Last,            "Jane Ann Smith" Facebook / Instagram,
 *      Name 1 / 2 / 3, nicknames)            "Bob Smith" Facebook / Instagram ...
 *   affiliation                            "Jane Smith" Cleveland Clinic Facebook / Instagram
 *   specialty                              "Jane Smith" Rheumatology Facebook / Instagram
 *   nicknames last                         "Bob Smith" Facebook / Instagram
 * Duplicates are removed; at most maxSearches per KOL (the six main searches always run).
 */
export function buildFbIgQueries(kol, { auto = true, maxSearches = 20 } = {}) {
    const { forms, nicknameForms } = nameForms(kol);
    const name = forms[0] || plainKolName(kol);
    if (!name || name.split(' ').length < 1) {
        return [];
    }
    const out = [];
    const seen = new Set();
    const add = (platform, query, kind) => {
        const k = query.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(k)) return;
        seen.add(k);
        out.push({ platform, query, kind });
    };
    for (const platform of FBIG_PLATFORMS) {
        add(platform, `"${name}" ${platform}`, 'Main name');
        add(platform, `"${name}", MD ${platform}`, 'Main name');
        add(platform, `"${name}", DR ${platform}`, 'Main name');
    }
    if (auto) {
        // order of priority (the max searches cap cuts from the end): name forms, affiliation, specialty, nicknames
        for (const form of forms.slice(1).filter((f) => !nicknameForms.includes(f))) {
            for (const platform of FBIG_PLATFORMS) add(platform, `"${form}" ${platform}`, 'Name variant');
        }
        const affiliation = shortAffiliation(kol?.affiliation);
        if (affiliation) {
            for (const platform of FBIG_PLATFORMS) add(platform, `"${name}" ${affiliation} ${platform}`, 'Affiliation');
        }
        const specialty = shortSpecialty(kol?.specialty);
        if (specialty) {
            for (const platform of FBIG_PLATFORMS) add(platform, `"${name}" ${specialty} ${platform}`, 'Specialty');
        }
        for (const form of nicknameForms) {
            for (const platform of FBIG_PLATFORMS) add(platform, `"${form}" ${platform}`, 'Nickname');
        }
    }
    const limit = Math.max(6, Math.floor(Number(maxSearches) || 20));
    return out.slice(0, auto ? limit : 6).map((q, i) => ({ ...q, number: i + 1 }));
}

/* ------------------------------------------------------------------ */
/* URL HELPERS                                                        */
/* ------------------------------------------------------------------ */

function parse(url) {
    try {
        return new URL(String(url || '').trim());
    } catch {
        return null;
    }
}

const endsWithHost = (h, d) => h === d || h.endsWith(`.${d}`);

function platformOfHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (endsWithHost(h, 'facebook.com') || endsWithHost(h, 'fb.com') || h === 'fb.watch' || h === 'fb.me') {
        return 'Facebook';
    }
    if (endsWithHost(h, 'instagram.com') || h === 'instagr.am') {
        return 'Instagram';
    }
    return '';
}

/** Redirect wrappers (l.facebook.com/l.php?u=..., l.instagram.com/?u=..., google.com/url?q=...) -> the real link. */
export function unwrapRedirect(url) {
    let current = String(url || '').trim();
    for (let i = 0; i < 3; i += 1) {
        const u = parse(current);
        if (!u) {
            return current;
        }
        const h = u.hostname.toLowerCase();
        const target =
            (h === 'l.facebook.com' || h === 'lm.facebook.com' || h === 'l.instagram.com') ? u.searchParams.get('u')
                : (/(^|\.)google\.[a-z.]+$/.test(h) && u.pathname === '/url') ? (u.searchParams.get('q') || u.searchParams.get('url'))
                    : null;
        if (!target) {
            return current;
        }
        current = target;
    }
    return current;
}

/* the query parts that identify a Facebook post / video / photo */
const FB_KEEP_PARAMS = ['v', 'story_fbid', 'fbid', 'id', 'set'];

/** A clean, comparable link: https, www host, no tracking (igsh, mibextid, __cft__ ...), no trailing slash. */
export function cleanFbIgUrl(url) {
    const u = parse(unwrapRedirect(url));
    if (!u) {
        return String(url || '').trim();
    }
    const platform = platformOfHost(u.hostname);
    if (!platform) {
        u.hash = '';
        return u.toString();
    }
    let host = u.hostname.toLowerCase();
    if (platform === 'Facebook' && host !== 'fb.watch' && host !== 'fb.me') {
        host = 'www.facebook.com';
    }
    if (platform === 'Instagram') {
        host = 'www.instagram.com';
    }
    const keep = platform === 'Facebook'
        ? FB_KEEP_PARAMS.filter((k) => u.searchParams.get(k)).map((k) => `${k}=${encodeURIComponent(u.searchParams.get(k))}`)
        : [];
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `https://${host}${path}${keep.length ? `?${keep.join('&')}` : ''}`;
}

/* ------------------------------------------------------------------ */
/* CLASSIFIER                                                         */
/* ------------------------------------------------------------------ */

/* Facebook first path parts that are NOT a profile / page name */
const FB_NOT_POST_ROOTS = new Set([
    'search', 'hashtag', 'login', 'login.php', 'help', 'marketplace', 'gaming', 'places', 'pages_reaction_units',
    'events', 'groups', 'watch', 'reels', 'stories', 'live', 'business', 'ads', 'privacy', 'policies', 'policy.php',
    'legal', 'settings', 'notifications', 'messages', 'friends', 'bookmarks', 'directory', 'media', 'sharer',
    'sharer.php', 'dialog', 'plugins', 'recover', 'r.php', 'reg', 'checkpoint', 'home.php', 'fundraisers',
    'donate', 'jobs', 'careers', 'news', 'l.php', 'tr', 'photos', 'videos', 'posts', 'about', 'stories.php'
]);

/* Facebook profile / page roots (followed by a name / id) */
const FB_PROFILE_ROOTS = new Set(['profile.php', 'pages', 'people', 'pg', 'public', 'p']);

/* Instagram first path parts that are NOT a username */
const IG_NOT_USER_ROOTS = new Set([
    'explore', 'accounts', 'direct', 'about', 'developer', 'legal', 'stories', 'web', 'emails', 'challenge',
    'privacy', 'session', 'oauth', 'login', 'signup', 'press', 'api', 'graphql', 'topics', 'locations',
    'directory', 'popular', 'ar', 'lite', 'download', 'sem', 'reels', 'reel', 'p', 'tv'
]);

const ID = /^[A-Za-z0-9_-]{5,}$/;

function result(platform, kind, postType, reason) {
    return { platform, kind, postType, reason };
}

function classifyFacebook(u) {
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const low = parts.map((p) => p.toLowerCase());
    const q = (k) => u.searchParams.get(k);

    // fb.watch/<id> = a video
    if (host === 'fb.watch') {
        return parts[0] ? result('Facebook', 'post', 'Video', 'FB_WATCH_LINK') : result('Facebook', 'other', '', 'NOT_A_POST');
    }
    if (!parts.length) {
        return result('Facebook', 'other', '', 'NOT_A_POST');
    }

    // story.php / permalink.php ?story_fbid=...
    if ((low[0] === 'story.php' || low[0] === 'permalink.php') && q('story_fbid')) {
        return result('Facebook', 'post', 'Post', 'FB_STORY_FBID');
    }
    // photo.php?fbid=  /  photo/?fbid=
    if ((low[0] === 'photo.php' || low[0] === 'photo') && q('fbid')) {
        return result('Facebook', 'post', 'Photo', 'FB_PHOTO');
    }
    // watch/?v=  /  watch/live/?v=
    if (low[0] === 'watch') {
        return q('v') ? result('Facebook', 'post', 'Video', 'FB_WATCH_VIDEO') : result('Facebook', 'other', '', 'NOT_A_POST');
    }
    // reel/<id>
    if (low[0] === 'reel') {
        return parts[1] ? result('Facebook', 'post', 'Reel', 'FB_REEL') : result('Facebook', 'other', '', 'NOT_A_POST');
    }
    // share/p/<id> share/v/<id> share/r/<id> (mobile share links)
    if (low[0] === 'share') {
        const t = low[1];
        if (t === 'p' && parts[2]) return result('Facebook', 'post', 'Post', 'FB_SHARE_POST');
        if (t === 'v' && parts[2]) return result('Facebook', 'post', 'Video', 'FB_SHARE_VIDEO');
        if (t === 'r' && parts[2]) return result('Facebook', 'post', 'Reel', 'FB_SHARE_REEL');
        // share/<id> alone can be a profile or a post - cannot tell from the link
        return result('Facebook', 'other', '', 'FB_SHARE_LINK_UNKNOWN');
    }
    // groups/<g>/posts/<id>  groups/<g>/permalink/<id>
    if (low[0] === 'groups') {
        if ((low[2] === 'posts' || low[2] === 'permalink') && parts[3]) {
            return result('Facebook', 'post', 'Group post', 'FB_GROUP_POST');
        }
        if (low[2] === 'videos' && parts[3]) {
            return result('Facebook', 'post', 'Video', 'FB_GROUP_VIDEO');
        }
        return result('Facebook', 'other', '', parts[1] ? 'GROUP_PAGE' : 'NOT_A_POST');
    }
    // notes/<name>/<title>/<id> (old notes)
    if (low[0] === 'notes' && parts.length >= 3) {
        return result('Facebook', 'post', 'Note', 'FB_NOTE');
    }
    // events/<id> = an event page, not a post
    if (low[0] === 'events') {
        return result('Facebook', 'other', '', 'EVENT_PAGE');
    }
    // profile.php?id= / pages/<name>/<id> / people/<name>/<id> / p/<Name-id> / pg/<name>/... / public/<name>
    if (FB_PROFILE_ROOTS.has(low[0])) {
        return result('Facebook', 'profile', '', 'PROFILE_PAGE');
    }
    // videos/<id> at the root
    if (low[0] === 'videos' && parts[1] && ID.test(parts[parts.length - 1])) {
        return result('Facebook', 'post', 'Video', 'FB_VIDEO');
    }
    if (FB_NOT_POST_ROOTS.has(low[0])) {
        return result('Facebook', 'other', '', 'NOT_A_POST');
    }

    // <page>/... : low[0] is a profile or page name
    const sub = low[1];
    if (!sub) {
        return result('Facebook', 'profile', '', 'PROFILE_PAGE');
    }
    if (sub === 'posts' && parts[2]) {
        return result('Facebook', 'post', 'Post', 'FB_PAGE_POST');
    }
    if (sub === 'videos' && parts.length >= 3 && ID.test(parts[parts.length - 1])) {
        return result('Facebook', 'post', 'Video', 'FB_PAGE_VIDEO');
    }
    if (sub === 'photos' && parts.length >= 3 && (/^[0-9]{5,}$/.test(parts[parts.length - 1]) || q('fbid'))) {
        return result('Facebook', 'post', 'Photo', 'FB_PAGE_PHOTO');
    }
    if (sub === 'reels' && parts[2] && ID.test(parts[2])) {
        return result('Facebook', 'post', 'Reel', 'FB_PAGE_REEL');
    }
    if ((sub === 'activity' || sub === 'permalink') && parts[2]) {
        return result('Facebook', 'post', 'Post', 'FB_PAGE_POST');
    }
    // <page>/about, /photos, /videos, /reels, /posts, /reviews, /followers ... = tabs of the profile
    return result('Facebook', 'profile', '', 'PROFILE_PAGE');
}

function classifyInstagram(u) {
    const parts = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const low = parts.map((p) => p.toLowerCase());
    if (!parts.length) {
        return result('Instagram', 'other', '', 'NOT_A_POST');
    }

    const postAt = (i) => {
        const t = low[i];
        const code = parts[i + 1];
        if (!code || !ID.test(code)) return null;
        if (t === 'p') return 'Post';
        if (t === 'reel' || t === 'reels') return 'Reel';
        if (t === 'tv') return 'Video';
        return null;
    };

    // p/<code>  reel/<code>  reels/<code>  tv/<code>
    const direct = postAt(0);
    if (direct) {
        return result('Instagram', 'post', direct, 'IG_POST');
    }
    if (['p', 'reel', 'reels', 'tv'].includes(low[0])) {
        return result('Instagram', 'other', '', 'NOT_A_POST');   // /reels/ listing, /p/ with no code
    }
    // stories expire after 24 h and highlights belong to the profile - not posts
    if (low[0] === 'stories') {
        return result('Instagram', 'other', '', 'STORY_NOT_A_POST');
    }
    if (IG_NOT_USER_ROOTS.has(low[0])) {
        return result('Instagram', 'other', '', 'NOT_A_POST');
    }
    // <user>/p/<code>  <user>/reel/<code>  <user>/tv/<code>
    const underUser = postAt(1);
    if (underUser) {
        return result('Instagram', 'post', underUser, 'IG_POST');
    }
    // <user>  <user>/tagged  <user>/reels  <user>/followers ... = the profile
    return result('Instagram', 'profile', '', 'PROFILE_PAGE');
}

/**
 * Decide what a search-result link is.
 * Returns { platform, kind: 'post' | 'profile' | 'other', postType, reason, url }
 *   kind 'post'    -> KEEP  (reason = which post pattern)
 *   kind 'profile' -> REJECT (PROFILE_PAGE)
 *   kind 'other'   -> REJECT (NOT_A_POST / EVENT_PAGE / GROUP_PAGE / STORY_NOT_A_POST / OTHER_SITE ...)
 */
export function classifyFbIgUrl(rawUrl) {
    const unwrapped = unwrapRedirect(rawUrl);
    const u = parse(unwrapped);
    if (!u || !/^https?:$/.test(u.protocol)) {
        return { ...result('', 'other', '', 'INVALID_URL'), url: String(rawUrl || '') };
    }
    const platform = platformOfHost(u.hostname);
    const url = cleanFbIgUrl(unwrapped);
    if (platform === 'Facebook') {
        return { ...classifyFacebook(u), url };
    }
    if (platform === 'Instagram') {
        return { ...classifyInstagram(u), url };
    }
    return { ...result('', 'other', '', 'OTHER_SITE'), url };
}

export const isFbIgPost = (url) => classifyFbIgUrl(url).kind === 'post';

/* ------------------------------------------------------------------ */
/* RESULT DETAILS                                                     */
/* ------------------------------------------------------------------ */

/** The date exactly as the search result shows it ("Mar 4, 2026", "3 days ago" ...). */
export function shownDate(result, snippet = '') {
    const raw = String(
        result?.date || result?.publishedDate || result?.publicationDate ||
        result?.datePublished || result?.dateText || result?.published || ''
    ).trim();
    if (raw) {
        return raw;
    }
    const m = String(snippet || '').match(/^\s*((?:[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})|(?:\d{1,2} [A-Z][a-z]{2,8} \d{4})|(?:\d+ (?:hours?|days?|weeks?|months?|years?) ago))\s*[\u00b7\u2014\u2013-]/);
    return m ? m[1] : '';
}

/* ------------------------------------------------------------------ */
/* DATE RANGE                                                         */
/* ------------------------------------------------------------------ */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

const isoDay = (d) => d.toISOString().slice(0, 10);
const addDays = (day, n) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS));

/**
 * The date window of the run.
 *   startDate + endDate given (YYYY-MM-DD) -> that window
 *   both empty -> the 7 days before today (today - 7 ... today - 1)
 * Throws on a half-filled or invalid window.
 */
export function resolveDateWindow(startDate, endDate, now = new Date()) {
    // the Apify date picker may send "2026-11-28" or "2026-11-28T00:00:00.000Z"
    const day = (v) => String(v || '').trim().replace(/^(\d{4}-\d{2}-\d{2})T.*$/, '$1');
    const s = day(startDate);
    const e = day(endDate);
    if (!s && !e) {
        const today = isoDay(now);
        return { start: addDays(today, -7), end: addDays(today, -1), auto: true };
    }
    if (!s || !e) {
        throw new Error('Give both Start date and End date (YYYY-MM-DD), or leave both empty for the last 7 days.');
    }
    if (!ISO_DAY.test(s) || !ISO_DAY.test(e) || Number.isNaN(Date.parse(s)) || Number.isNaN(Date.parse(e))) {
        throw new Error(`Dates must be YYYY-MM-DD (got start "${s}", end "${e}").`);
    }
    if (s > e) {
        throw new Error(`Start date ${s} is after End date ${e}.`);
    }
    return { start: s, end: e, auto: false };
}

/**
 * Google date operators for the window. after: starts one day early so posts
 * from the Start date itself are not lost; the shown-date check below keeps the
 * exact window. before: is the day after the End date.
 */
export function withDateOperators(query, window) {
    if (!window?.start || !window?.end) return query;
    return `${query} after:${addDays(window.start, -1)} before:${addDays(window.end, 1)}`;
}

/**
 * The date Google shows for a result -> YYYY-MM-DD, or '' when there is none / it cannot be read.
 * Reads "Mar 4, 2026", "4 Mar 2026", "2026-03-04", "3 days ago", "5 hours ago", "2 weeks ago", "yesterday".
 */
export function parseShownDate(text, now = new Date()) {
    const t = String(text || '').trim().toLowerCase();
    if (!t) return '';
    const today = Date.parse(`${isoDay(now)}T00:00:00Z`);
    let m;
    if ((m = t.match(/\b(\d{4})-(\d{2})-(\d{2})/))) {
        return `${m[1]}-${m[2]}-${m[3]}`;
    }
    if ((m = t.match(/\b([a-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/)) && MONTHS[m[1].slice(0, 3)] !== undefined) {
        return isoDay(new Date(Date.UTC(Number(m[3]), MONTHS[m[1].slice(0, 3)], Number(m[2]))));
    }
    if ((m = t.match(/\b(\d{1,2}) ([a-z]{3,9})\.? (\d{4})\b/)) && MONTHS[m[2].slice(0, 3)] !== undefined) {
        return isoDay(new Date(Date.UTC(Number(m[3]), MONTHS[m[2].slice(0, 3)], Number(m[1]))));
    }
    if (/\b(just now|today|\d+ (?:seconds?|secs?|minutes?|mins?|hours?|hrs?) ago)\b/.test(t)) {
        return isoDay(new Date(today));
    }
    if (/\byesterday\b/.test(t)) {
        return isoDay(new Date(today - DAY_MS));
    }
    if ((m = t.match(/\b(\d+|an?) (days?|weeks?|months?|years?) ago\b/))) {
        const n = /^an?$/.test(m[1]) ? 1 : Number(m[1]);
        const unit = m[2].replace(/s$/, '');
        const days = unit === 'day' ? n : unit === 'week' ? n * 7 : unit === 'month' ? n * 30 : n * 365;
        return isoDay(new Date(today - days * DAY_MS));
    }
    return '';
}

/**
 * Is the post inside the window?
 *   'IN_RANGE'      - shown date inside the window -> keep
 *   'OUT_OF_RANGE'  - shown date outside the window -> reject
 *   'NO_DATE'       - Google shows no readable date -> keep, flagged for QA
 */
export function dateCheck(shown, window, now = new Date()) {
    const day = parseShownDate(shown, now);
    if (!day) return { status: 'NO_DATE', day: '' };
    return { status: day >= window.start && day <= window.end ? 'IN_RANGE' : 'OUT_OF_RANGE', day };
}

/** Yes / No: does the search result's title, snippet or link show the KOL's last name? (for QA only - never used to drop a row) */
export function nameInResult(kol, { title = '', snippet = '', url = '' } = {}) {
    const name = plainKolName(kol);
    const last = String(kol?.lastName || name.split(' ').pop() || '').trim().toLowerCase();
    if (!last) {
        return 'No';
    }
    const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const hay = `${fold(title)} ${fold(snippet)} ${fold(decodeURIComponent(String(url || '')))}`;
    return hay.includes(fold(last)) ? 'Yes' : 'No';
}

export const FBIG_SHEET = 'Facebook_Instagram';
export const FBIG_REJECTED_SHEET = 'Facebook_Instagram_Rejected';
export const FBIG_HEADERS = [
    'KOL_ID', 'KOL_Name', 'Platform', 'Post type', 'Title', 'Snippet', 'Date (as shown in search)',
    'Date (MM/DD/YYYY)', 'Date check', 'Name check', 'Text from post', 'URL', 'Found by search', 'Added on'
];
export const FBIG_REJECTED_HEADERS = ['KOL_ID', 'KOL_Name', 'Platform', 'Reason', 'Title', 'Date (as shown in search)', 'Text from post', 'URL', 'Found by search', 'Added on'];
