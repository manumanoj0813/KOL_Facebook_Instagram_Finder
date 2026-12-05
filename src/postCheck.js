/**
 * postCheck.js
 *
 * Opens every kept Facebook / Instagram post and checks that the KOL's name
 * (as written in the roster) is in the post itself.
 *
 * Facebook and Instagram show a login wall to logged-out visitors, so the
 * public EMBED version of the post is opened first (it shows the post text
 * without a login), then the normal post page:
 *   Instagram: https://www.instagram.com/p/<code>/embed/captioned/
 *   Facebook:  https://www.facebook.com/plugins/post.php?href=<post>   (video.php for videos / reels)
 *
 * Result per post (column "Name check"):
 *   VERIFIED      - the KOL's full name (roster) is in the post            -> kept
 *   LAST_NAME     - only the last name is in the post                      -> kept, flagged for QA
 *   NOT_IN_POST   - the post was read and the KOL's name is not in it      -> rejected
 *   NOT_OPENED    - the post could not be read (login wall / blocked)      -> kept, flagged for QA
 */

import { nameForms } from './names.js';

/* ------------------------------------------------------------------ */
/* NAME VARIANTS FROM THE ROSTER                                      */
/* ------------------------------------------------------------------ */

/** lower case, accents removed, punctuation -> space, single spaces */
export function fold(value) {
    return ` ${String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[\u2018\u2019'`]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()} `;
}

const CRED = new Set(['md', 'do', 'phd', 'mph', 'ms', 'msc', 'mbbs', 'mba', 'rn', 'np', 'pa', 'c', 'faan', 'facs', 'facp', 'faap',
    'faad', 'frcp', 'frcpc', 'dnp', 'pharmd', 'jd', 'dr', 'prof', 'mr', 'mrs', 'ms', 'jr', 'sr', 'ii', 'iii', 'iv']);

const words = (s) => fold(s).trim().split(' ').filter((w) => w && !CRED.has(w));

/**
 * The names to look for, from the roster row:
 *   full names: KOL_Name, First + Last, First + Middle + Last, Name 1 / Name 2 / Name 3, nickname + Last
 *   first / last name (for the "first ... last" and "last, first" forms and the last-name-only check)
 */
export function nameVariants(kol) {
    const nameWords = words(kol?.name);
    const first = words(kol?.firstName)[0] || nameWords[0] || '';
    const last = words(kol?.lastName).join(' ') || (nameWords.length > 1 ? nameWords[nameWords.length - 1] : '');
    const full = new Set();
    const add = (s) => {
        const w = words(s);
        if (w.length >= 2) full.add(` ${w.join(' ')} `);
    };
    add(kol?.name);
    add(`${first} ${last}`);
    add(`${kol?.firstName || ''} ${kol?.middleInitial || ''} ${kol?.lastName || ''}`);
    for (const n of [kol?.name1, kol?.name2, kol?.name3]) add(String(n || '').replace(/["\u201c\u201d]/g, ''));
    // nicknames (Robert Smith -> Bob Smith, Rob Smith) - the same forms the searches use
    for (const n of nameForms(kol).forms) add(n);
    return { full: [...full], first, last };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 'VERIFIED' | 'LAST_NAME' | 'NOT_IN_POST' for a piece of text */
export function nameInText(kol, text) {
    const t = fold(text);
    const v = nameVariants(kol);
    if (!v.last) return 'NOT_IN_POST';
    if (v.full.some((n) => t.includes(n))) return 'VERIFIED';
    if (v.first && v.last) {
        const F = esc(v.first);
        const L = esc(v.last);
        // "Jane A Smith", "Jane Anne Smith", "Smith Jane", "Smith, Jane" (punctuation is already a space)
        if (new RegExp(` ${F} (?:[a-z]{1,12} ){0,2}${L} `).test(t) || new RegExp(` ${L} ${F} `).test(t)) return 'VERIFIED';
        // first initial + last name: "J Smith", "J A Smith"
        if (new RegExp(` ${esc(v.first[0])} (?:[a-z] )?${L} `).test(t)) return 'VERIFIED';
    }
    // Instagram / Facebook handles: "drjanesmith", "janesmithmd" ("jane_smith_md" is already "jane smith md")
    if (v.first && v.last && t.includes(`${v.first}${v.last.replace(/ /g, '')}`)) return 'VERIFIED';
    if (t.includes(` ${v.last} `)) return 'LAST_NAME';
    return 'NOT_IN_POST';
}

/* ------------------------------------------------------------------ */
/* PAGE -> TEXT                                                       */
/* ------------------------------------------------------------------ */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };

export function decodeEntities(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+[0-9]*);/gi, (m, e) => {
        const k = e.toLowerCase();
        if (ENTITIES[k] !== undefined) return ENTITIES[k];
        if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
        if (k.startsWith('#')) return String.fromCodePoint(Number(k.slice(1)));
        return m;
    });
}

/** Facebook / Instagram put post text in JSON strings ("\u00e9", "\n") - unescape them. */
function unescapeJson(s) {
    return String(s || '').replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[nrt]/g, ' ').replace(/\\\//g, '/');
}

function metaContent(html, names) {
    const out = [];
    for (const n of names) {
        const re = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*>`, 'gi');
        for (const tag of html.match(re) || []) {
            const c = tag.match(/content=["']([^"']*)["']/i) || tag.match(/content="([^"]*)"/i);
            if (c) out.push(decodeEntities(c[1]));
        }
    }
    return out;
}

/** The readable text of a post page: meta tags, title, visible text, JSON captions. */
export function pageText(html) {
    const h = String(html || '');
    const meta = metaContent(h, ['og:title', 'og:description', 'description', 'twitter:title', 'twitter:description']);
    const title = (h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const body = h
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ');
    // captions inside the page scripts ("text":"...", "caption":"...", "message":"...") - not "name", which
    // also lists commenters and suggested pages
    const json = [...h.matchAll(/"(?:text|caption|message|accessibility_caption)"\s*:\s*"((?:[^"\\]|\\.){3,2000})"/g)]
        .slice(0, 200).map((m) => unescapeJson(m[1]));
    return decodeEntities([meta.join(' \n '), title, body, json.join(' \n ')].join(' \n '))
        .replace(/\s+/g, ' ')
        .trim();
}

/** A login wall / error page instead of the post. */
export function isLoginWall(html, text) {
    const h = String(html || '');
    const t = String(text || '').toLowerCase();
    if (/id="login_form"|name="login_source"|\/accounts\/login\/?\?next=|"loginPage"|checkpoint\/block/i.test(h) && t.length < 3000) return true;
    if (/this content isn.t available|content not found|page isn.t available|sorry, this page isn.t available|log in to continue|you must log in/i.test(t) && t.length < 3000) return true;
    return false;
}

/** The post date written in the page: datetime="...", data-utime="...", "on November 30, 2026", "taken_at" ... -> YYYY-MM-DD or '' */
export function pageDate(html) {
    const h = String(html || '');
    let m;
    if ((m = h.match(/datetime=["'](\d{4}-\d{2}-\d{2})T/i))) return m[1];
    if ((m = h.match(/data-utime=["'](\d{9,11})["']/i)) || (m = h.match(/"(?:taken_at(?:_timestamp)?|creation_time|publish_time|created_time)"\s*:\s*(\d{9,11})/))) {
        return new Date(Number(m[1]) * 1000).toISOString().slice(0, 10);
    }
    if ((m = h.match(/"(?:datePublished|uploadDate|dateCreated)"\s*:\s*"(\d{4}-\d{2}-\d{2})/))) return m[1];
    // Instagram og:description: "12 likes, 3 comments - user on November 30, 2026: ..."
    const og = metaContent(h, ['og:description', 'description']).join(' ');
    if ((m = og.match(/\bon ([A-Z][a-z]+ \d{1,2}, \d{4})/))) {
        const d = new Date(`${m[1]} 00:00:00 UTC`);
        if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
    return '';
}

/* ------------------------------------------------------------------ */
/* WHICH PAGES TO OPEN                                                */
/* ------------------------------------------------------------------ */

/** Embed page first (no login wall), then the post page itself. */
export function pagesToOpen(platform, url, postType = '') {
    const out = [];
    try {
        const u = new URL(url);
        if (platform === 'Instagram') {
            const m = u.pathname.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);
            if (m) out.push(`https://www.instagram.com/p/${m[2]}/embed/captioned/`);
        } else if (platform === 'Facebook') {
            const video = /video|reel/i.test(postType) || /\/(videos|reel|watch)\b|fb\.watch/.test(url);
            out.push(`https://www.facebook.com/plugins/${video ? 'video' : 'post'}.php?href=${encodeURIComponent(url)}&show_text=true&width=500`);
        }
    } catch { /* bad link - only the link itself */ }
    out.push(url);
    return out;
}

/* ------------------------------------------------------------------ */
/* OPEN + CHECK                                                       */
/* ------------------------------------------------------------------ */

let gotScrapingFn;
async function httpGet(url, proxyUrl) {
    if (gotScrapingFn === undefined) {
        try {
            ({ gotScraping: gotScrapingFn } = await import('got-scraping'));
        } catch {
            gotScrapingFn = null;   // not installed (local tests) -> plain fetch
        }
    }
    if (gotScrapingFn) {
        const r = await gotScrapingFn({
            url,
            proxyUrl,
            timeout: { request: 30000 },
            retry: { limit: 0 },
            throwHttpErrors: false,
            followRedirect: true,
            headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], locales: ['en-US'] }
        });
        return { status: r.statusCode, body: String(r.body || ''), finalUrl: r.url };
    }
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en-US' } });
    return { status: r.status, body: await r.text(), finalUrl: r.url };
}

/**
 * Open a post and check the KOL's name.
 * Returns { status: VERIFIED | LAST_NAME | NOT_IN_POST | NOT_OPENED, text, pageDate, openedUrl, note }
 */
export async function checkPost({ kol, platform, url, postType, newProxyUrl, get = httpGet, logger = console }) {
    let best = null;
    const notes = [];
    for (const page of pagesToOpen(platform, url, postType)) {
        for (let attempt = 1; attempt <= 2; attempt += 1) {
            let res;
            try {
                res = await get(page, newProxyUrl ? await newProxyUrl() : undefined);
            } catch (error) {
                notes.push(`${String(error?.code || error?.message || error).slice(0, 40)}`);
                continue;
            }
            if (res.status === 404 || res.status === 410) {
                notes.push(`HTTP ${res.status}`);
                break;
            }
            if (res.status >= 400) {
                notes.push(`HTTP ${res.status}`);
                continue;   // blocked / rate limited - try again with a new proxy IP
            }
            const text = pageText(res.body);
            if (isLoginWall(res.body, text) || text.length < 40) {
                notes.push('login wall');
                break;      // the same page will show the wall again - next page
            }
            const status = nameInText(kol, text);
            const result = { status, text, pageDate: pageDate(res.body), openedUrl: page, note: '' };
            if (status === 'VERIFIED') return result;
            if (!best || (best.status === 'NOT_IN_POST' && status === 'LAST_NAME')) best = result;
            break;
        }
    }
    if (best) return best;
    logger.log(`[FBIG OPEN] could not read the post (${notes.join(', ') || 'no answer'}) | ${url}`);
    return { status: 'NOT_OPENED', text: '', pageDate: '', openedUrl: '', note: notes.join(', ') || 'no answer' };
}

/** Short text around the KOL's name (or the start of the post) for the sheet. */
export function textAround(kol, text, size = 300) {
    const t = String(text || '');
    if (!t) return '';
    const v = nameVariants(kol);
    const low = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const at = v.last ? low.indexOf(v.last.split(' ')[0]) : -1;
    const start = at > 0 ? Math.max(0, at - Math.floor(size / 2)) : 0;
    return `${start > 0 ? '...' : ''}${t.slice(start, start + size).trim()}${start + size < t.length ? '...' : ''}`;
}

export const NAME_CHECK_LABEL = {
    VERIFIED: 'Verified - KOL name in post',
    LAST_NAME: 'Last name only - check',
    NOT_OPENED: 'Could not open post - check',
    NOT_CHECKED: 'Not checked (post check off)'
};
