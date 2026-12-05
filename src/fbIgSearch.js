/**
 * fbIgSearch.js
 *
 * For every roster KOL the six searches
 * from fbIgPosts.js are sent to the Google SERP actor; Facebook / Instagram
 * POST links are written to the "Facebook_Instagram" tab, Facebook /
 * Instagram profile and other non-post links to "Facebook_Instagram_Rejected",
 * and links on any other website are rejected (counted in the log).
 */

import { Actor } from 'apify';
import { appendValues, clearSheet, ensureSheet, readSheetValues, writeValues } from './sheets.js';
import { extractResults, getResultSnippet, getResultTitle, getResultUrl } from './serp.js';
import {
    buildFbIgQueries,
    classifyFbIgUrl,
    dateCheck,
    withDateOperators,
    FBIG_HEADERS,
    FBIG_REJECTED_HEADERS,
    nameInResult,
    shownDate
} from './fbIgPosts.js';

const quoteTab = (name) => `'${String(name).replace(/'/g, "''")}'`;
const errorText = (e) => String(e?.message || e || 'unknown error');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** At most `max` jobs at a time (the SERP actor allows 5 concurrent runs). */
function createLimiter(max) {
    let active = 0;
    const waiting = [];
    const next = () => {
        while (active < max && waiting.length) {
            const { fn, resolve, reject } = waiting.shift();
            active += 1;
            Promise.resolve().then(fn).then(resolve, reject).finally(() => {
                active -= 1;
                next();
            });
        }
    };
    return (fn) => new Promise((resolve, reject) => {
        waiting.push({ fn, resolve, reject });
        next();
    });
}

/** One Google search through the SERP actor -> raw result objects. */
async function serpSearch({ query, actorId, googleLimit, countryCode, languageCode, logger }) {
    const limit = String(googleLimit).trim().toLowerCase() === 'all'
        ? 'all'
        : String(Math.max(10, Math.round(Number(googleLimit) || 100)));
    const actorInput = {
        keyword: query,
        include_merged: false,
        limit,
        start: 0,
        page: 1,
        country: countryCode || 'US',
        gl: countryCode || 'US',
        hl: languageCode || 'en'
    };

    let lastError;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
        try {
            const run = await Actor.call(actorId, actorInput);
            if (!run?.defaultDatasetId) {
                throw new Error('no dataset returned');
            }
            const data = await (await Actor.openDataset(run.defaultDatasetId)).getData({ clean: false });
            const items = data.items || [];
            const limited = items.find((i) => /rate limit|concurrent runs/i.test(String(i?.error || '')));
            if (limited) {
                throw new Error(`SERP_RATE_LIMIT: ${limited.error}`);
            }
            return extractResults(items);
        } catch (error) {
            lastError = error;
            const rateLimited = /SERP_RATE_LIMIT/.test(errorText(error));
            if (!rateLimited && attempt >= 2) {
                break;
            }
            logger.log(`[FBIG SERP ${rateLimited ? 'RATE LIMIT' : 'ERROR'}] attempt ${attempt}: ${errorText(error)} | ${query}`);
            await sleep(rateLimited ? 8000 * attempt + Math.floor(Math.random() * 4000) : 2000 * attempt);
        }
    }
    throw lastError || new Error(`search failed: ${query}`);
}

/**
 * Run the Facebook / Instagram mode for every KOL.
 * Returns { kols, searches, failedSearches, posts, noDate, outOfRange, profiles, otherFbIg, otherSites }.
 */
export async function runFacebookInstagramSearch({
    kols,
    client,
    spreadsheetId,
    postsSheet,
    rejectedSheet,
    actorId,
    googleLimit = '100',
    countryCode = 'US',
    languageCode = 'en',
    serpConcurrency = 3,
    kolConcurrency = 2,
    keepPrevious = false,
    dateWindow,
    logger = console
}) {
    const PROGRESS_KEY = 'NOTIFYME_FBIG_PROGRESS';
    const saved = await Actor.getValue(PROGRESS_KEY);
    const resume = Boolean(saved && saved.spreadsheetId === spreadsheetId && saved.postsSheet === postsSheet && saved.start === dateWindow?.start && saved.end === dateWindow?.end);
    const done = new Set(resume ? saved.done || [] : []);

    // tabs: new run = cleared with headers; resumed run (Apify migration) or keepPrevious = kept
    for (const [name, headers] of [[postsSheet, FBIG_HEADERS], [rejectedSheet, FBIG_REJECTED_HEADERS]]) {
        await ensureSheet({ client, spreadsheetId, sheetName: name });
        if (!resume && !keepPrevious) {
            await clearSheet({ client, spreadsheetId, sheetName: name });
        }
        if (!resume) {
            if (!keepPrevious) {
                await writeValues({ client, spreadsheetId, range: `${quoteTab(name)}!A1`, values: [headers] });
            } else {
                // keepPrevious: write headers only when the tab is still empty
                try {
                    const existing = await readSheetValues({ client, spreadsheetId, sheetName: name });
                    if (!existing?.length) {
                        await writeValues({ client, spreadsheetId, range: `${quoteTab(name)}!A1`, values: [headers] });
                    }
                } catch {
                    await writeValues({ client, spreadsheetId, range: `${quoteTab(name)}!A1`, values: [headers] });
                }
            }
        }
    }
    if (resume) {
        logger.log(`[FBIG RESUME] ${done.size} KOL(s) already finished will be skipped.`);
    }

    const saveProgress = async () => {
        try {
            await Actor.setValue(PROGRESS_KEY, { spreadsheetId, postsSheet, start: dateWindow?.start, end: dateWindow?.end, savedAt: new Date().toISOString(), done: [...done] });
        } catch (error) {
            logger.log(`[FBIG RESUME] could not save progress: ${errorText(error)}`);
        }
    };
    Actor.on('migrating', saveProgress);

    const serpLimiter = createLimiter(serpConcurrency);
    const totals = { kols: 0, searches: 0, failedSearches: 0, posts: 0, noDate: 0, outOfRange: 0, profiles: 0, otherFbIg: 0, otherSites: 0 };
    const runAt = new Date();
    const mdy = (day) => (day ? `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}` : '');
    const addedOn = `Added on ${new Date().toLocaleDateString('en-US')}`;

    const processKol = async (kol, index) => {
        const kolId = String(kol?.kolId || kol?.KOL_ID || '').trim();
        const kolName = String(kol?.name || kol?.KOL_Name || '').trim();
        const key = kolId || kolName || `row-${index + 1}`;
        if (done.has(key)) {
            return;
        }
        const queries = buildFbIgQueries(kol);
        if (!queries.length) {
            logger.log(`[FBIG] ${key}: no name - skipped.`);
            return;
        }

        // url -> row data; the same post found by several searches = one row
        const posts = new Map();
        const rejected = new Map();
        let other = 0;

        await Promise.all(queries.map(async (q) => {
            let results = [];
            try {
                results = await serpLimiter(() => serpSearch({ query: withDateOperators(q.query, dateWindow), actorId, googleLimit, countryCode, languageCode, logger }));
                totals.searches += 1;
            } catch (error) {
                totals.failedSearches += 1;
                logger.log(`[FBIG SEARCH FAILED] ${kolName} | Search ${q.number} | ${q.query} | ${errorText(error)}`);
                return;
            }
            logger.log(`[FBIG SEARCH] ${kolName} | Search ${q.number}: ${results.length} result(s) | ${withDateOperators(q.query, dateWindow)}`);
            const label = `Search ${q.number}: ${q.query}`;

            for (const r of results) {
                const rawUrl = getResultUrl(r);
                if (!rawUrl) continue;
                const c = classifyFbIgUrl(rawUrl);
                const title = getResultTitle(r);
                const snippet = getResultSnippet(r);

                if (c.kind === 'post') {
                    const row = posts.get(c.url);
                    if (row) {
                        if (!row.found.includes(label)) row.found.push(label);
                        continue;
                    }
                    const shown = shownDate(r, snippet);
                    const check = dateCheck(shown, dateWindow, runAt);
                    if (check.status === 'OUT_OF_RANGE') {
                        // a post, but its date is outside Start date - End date
                        if (!rejected.has(c.url)) {
                            rejected.set(c.url, { platform: c.platform, reason: `OUT_OF_DATE_RANGE (${mdy(check.day)})`, title, shown, found: label });
                        }
                        logger.log(`[FBIG REJECT] OUT_OF_DATE_RANGE ${check.day} | ${c.url}`);
                        continue;
                    }
                    posts.set(c.url, {
                        platform: c.platform,
                        postType: c.postType,
                        title,
                        snippet,
                        date: shown,
                        day: mdy(check.day),
                        dateStatus: check.status === 'IN_RANGE' ? 'In range' : 'Date not shown - check',
                        nameShown: nameInResult(kol, { title, snippet, url: c.url }),
                        found: [label]
                    });
                    logger.log(`[FBIG KEEP] ${c.platform} ${c.postType} | ${check.status} | ${c.url}`);
                } else if (c.platform) {
                    // a Facebook / Instagram link that is not a post (profile, page, event, story ...)
                    if (!rejected.has(c.url)) {
                        rejected.set(c.url, { platform: c.platform, reason: c.reason, title, shown: '', found: label });
                    }
                    logger.log(`[FBIG REJECT] ${c.reason} | ${c.url}`);
                } else {
                    other += 1;
                    logger.log(`[FBIG REJECT] OTHER_SITE | ${c.url}`);
                }
            }
        }));

        const postRows = [...posts.entries()].map(([url, p]) => [
            kolId, kolName, p.platform, p.postType, p.title, String(p.snippet || '').slice(0, 500), p.date,
            p.day, p.dateStatus, url, p.found.join(' | '), p.nameShown, addedOn
        ]);
        const rejectedRows = [...rejected.entries()].map(([url, r]) => [
            kolId, kolName, r.platform, r.reason, r.title, r.shown || '', url, r.found, addedOn
        ]);
        try {
            if (postRows.length) {
                await appendValues({ client, spreadsheetId, sheetName: postsSheet, values: postRows });
            }
            if (rejectedRows.length) {
                await appendValues({ client, spreadsheetId, sheetName: rejectedSheet, values: rejectedRows });
            }
        } catch (error) {
            logger.log(`[FBIG] ${kolName}: sheet write failed: ${errorText(error)}`);
            throw error;
        }

        const profiles = [...rejected.values()].filter((r) => r.reason === 'PROFILE_PAGE').length;
        const outOfRange = [...rejected.values()].filter((r) => r.reason.startsWith('OUT_OF_DATE_RANGE')).length;
        const noDate = [...posts.values()].filter((p) => p.dateStatus !== 'In range').length;
        totals.kols += 1;
        totals.posts += postRows.length;
        totals.noDate += noDate;
        totals.outOfRange += outOfRange;
        totals.profiles += profiles;
        totals.otherFbIg += rejectedRows.length - profiles - outOfRange;
        totals.otherSites += other;
        logger.log(
            `[FBIG] ${kolName || key}: ${postRows.length} post(s) kept (${noDate} without a shown date) | ` +
            `${outOfRange} post(s) outside the date range | ${profiles} profile link(s) rejected | ` +
            `${rejectedRows.length - profiles - outOfRange} other FB/IG link(s) rejected | ${other} other-site link(s) rejected`
        );
        done.add(key);
        await saveProgress();
        await Actor.setStatusMessage(`Facebook/Instagram: ${done.size}/${kols.length} KOLs | ${totals.posts} post(s)`);
    };

    // a few KOLs at a time; the SERP limiter caps the searches across all of them
    const queue = kols.map((kol, i) => [kol, i]);
    const workers = Array.from({ length: Math.max(1, Math.min(kolConcurrency, queue.length)) }, async () => {
        while (queue.length) {
            const [kol, i] = queue.shift();
            try {
                await processKol(kol, i);
            } catch (error) {
                logger.log(`[FBIG] KOL ${kol?.name || i + 1} failed: ${errorText(error)}`);
            }
        }
    });
    await Promise.all(workers);

    // finished: the next run is a fresh run
    try {
        await Actor.setValue(PROGRESS_KEY, null);
    } catch { /* ignore */ }
    return totals;
}
