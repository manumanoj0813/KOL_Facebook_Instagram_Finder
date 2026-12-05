/**
 * fbIgSearch.js
 *
 * For every roster KOL the searches
 * from fbIgPosts.js (the six main ones + auto-generated ones) are sent to the Google SERP actor; Facebook / Instagram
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
    shownDate
} from './fbIgPosts.js';
import { checkPost, textAround, NAME_CHECK_LABEL } from './postCheck.js';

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

/*
 * The search actor refused because of the Apify plan / credit (e.g. "Free tier limit reached
 * (100 searches). An Apify paid plan is required to continue"). Retrying cannot help, so the
 * whole run stops with this message instead of running every search for nothing.
 */
const QUOTA = /free tier limit|paid plan is required|upgrade (?:your|to a) (?:paid )?plan|monthly usage (?:hard )?limit|usage limit (?:reached|exceeded)|insufficient (?:credit|funds|balance)|not enough (?:credit|usage)|exceeded? (?:the |your )?(?:monthly|plan|free) (?:limit|quota|credit)/i;

export class SerpQuotaError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SerpQuotaError';
    }
}

const isOfficialGoogleActor = (actorId) => /^apify[/~]google-search-scraper$/i.test(String(actorId || '').trim());

/** The search actor's input: scraperlink/google-search-results-serp-scraper (default) or apify/google-search-scraper. */
function serpInput({ actorId, query, googleLimit, countryCode, languageCode }) {
    const all = String(googleLimit).trim().toLowerCase() === 'all';
    const n = Math.max(10, Math.round(Number(googleLimit) || 100));
    if (isOfficialGoogleActor(actorId)) {
        return {
            queries: query,
            resultsPerPage: all ? 100 : Math.min(100, n),
            maxPagesPerQuery: all ? 3 : Math.max(1, Math.ceil(n / 100)),
            countryCode: String(countryCode || 'US').toLowerCase(),
            languageCode: String(languageCode || 'en').toLowerCase(),
            mobileResults: false,
            saveHtml: false,
            saveHtmlToKeyValueStore: false,
            includeUnfilteredResults: false
        };
    }
    return {
        keyword: query,
        include_merged: false,
        limit: all ? 'all' : String(n),
        start: 0,
        page: 1,
        country: countryCode || 'US',
        gl: countryCode || 'US',
        hl: languageCode || 'en'
    };
}

/** One Google search through the SERP actor -> raw result objects. */
async function serpSearch({ query, actorId, googleLimit, countryCode, languageCode, logger }) {
    const actorInput = serpInput({ actorId, query, googleLimit, countryCode, languageCode });

    let lastError;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
        try {
            let run;
            try {
                // log: null - the search actor's own log is not copied into this log ("Logging is too fast")
                run = await Actor.call(actorId, actorInput, { log: null });
            } catch (error) {
                if (QUOTA.test(errorText(error))) throw new SerpQuotaError(errorText(error));
                throw error;
            }
            if (!run?.defaultDatasetId) {
                throw new Error('no dataset returned');
            }
            if (run.status && run.status !== 'SUCCEEDED') {
                const msg = `search actor run ${run.status}${run.statusMessage ? `: ${run.statusMessage}` : ''}`;
                if (QUOTA.test(msg)) throw new SerpQuotaError(msg);
                throw new Error(msg);
            }
            const data = await (await Actor.openDataset(run.defaultDatasetId)).getData({ clean: false });
            const items = data.items || [];
            const itemText = JSON.stringify(items).slice(0, 20000);
            if (QUOTA.test(itemText)) {
                throw new SerpQuotaError((itemText.match(QUOTA) || [''])[0]);
            }
            const limited = items.find((i) => /rate limit|concurrent runs/i.test(String(i?.error || '')));
            if (limited) {
                throw new Error(`SERP_RATE_LIMIT: ${limited.error}`);
            }
            const results = extractResults(items);
            if (!results.length) {
                // no results: the actor may have written a plan / credit refusal only to its log
                try {
                    const runLog = String((await Actor.apifyClient.log(run.id).get()) || '');
                    const hit = runLog.split('\n').find((line) => QUOTA.test(line));
                    if (hit) throw new SerpQuotaError(hit.replace(/^\S+\s+/, '').trim());
                } catch (error) {
                    if (error instanceof SerpQuotaError) throw error;
                    /* log not readable - treat as a real "0 results" */
                }
            }
            return results;
        } catch (error) {
            if (error instanceof SerpQuotaError) throw error;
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
 * Returns { kols, searches, failedSearches, posts, noDate, outOfRange, verified, lastNameOnly, notOpened, nameNotInPost, profiles, otherFbIg, otherSites }.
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
    verifyPosts = true,
    pageConcurrency = 5,
    newProxyUrl = null,
    autoSearchStrings = true,
    maxSearchesPerKol = 20,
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
    const totals = { kols: 0, searches: 0, failedSearches: 0, posts: 0, noDate: 0, outOfRange: 0, verified: 0, lastNameOnly: 0, notOpened: 0, nameNotInPost: 0, profiles: 0, otherFbIg: 0, otherSites: 0 };
    const pageLimiter = createLimiter(pageConcurrency);
    let quotaStop = null;   // set when the search actor refuses (plan / credit) - the run stops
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
        const queries = buildFbIgQueries(kol, { auto: autoSearchStrings, maxSearches: maxSearchesPerKol });
        if (!queries.length) {
            logger.log(`[FBIG] ${key}: no name - skipped.`);
            return;
        }
        logger.log(`[FBIG] ${kolName || key}: ${queries.length} search(es) - ${[...new Set(queries.map((q) => q.kind))].join(', ')}`);

        // url -> row data; the same post found by several searches = one row
        const posts = new Map();
        const rejected = new Map();
        let other = 0;

        await Promise.all(queries.map(async (q) => {
            let results = [];
            try {
                results = await serpLimiter(() => {
                    if (quotaStop) throw quotaStop;
                    return serpSearch({ query: withDateOperators(q.query, dateWindow), actorId, googleLimit, countryCode, languageCode, logger });
                });
                totals.searches += 1;
            } catch (error) {
                if (error instanceof SerpQuotaError) {
                    if (!quotaStop) {
                        quotaStop = error;
                        logger.log(`[FBIG STOP] the search actor refused: ${errorText(error)}`);
                    }
                    return;
                }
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

        if (quotaStop) {
            throw quotaStop;   // this KOL is not finished - it is searched again in the next run
        }

        /*
         * Open every post and check the KOL's name (roster) in the post itself.
         *   VERIFIED / LAST_NAME / NOT_OPENED -> kept (the last two flagged for QA)
         *   NOT_IN_POST                       -> rejected (NAME_NOT_IN_POST)
         * A date written in the post replaces the search date for the date check.
         */
        await Promise.all([...posts.entries()].map(([url, p]) => pageLimiter(async () => {
            if (!verifyPosts) {
                p.nameCheck = NAME_CHECK_LABEL.NOT_CHECKED;
                p.postText = '';
                return;
            }
            const chk = await checkPost({ kol, platform: p.platform, url, postType: p.postType, newProxyUrl, logger });
            p.postText = textAround(kol, chk.text);
            if (chk.status === 'NOT_IN_POST') {
                posts.delete(url);
                rejected.set(url, { platform: p.platform, reason: 'NAME_NOT_IN_POST', title: p.title, shown: p.date, found: p.found.join(' | '), postText: p.postText });
                logger.log(`[FBIG CHECK] NAME_NOT_IN_POST | ${url}`);
                return;
            }
            if (chk.pageDate) {
                const inRange = chk.pageDate >= dateWindow.start && chk.pageDate <= dateWindow.end;
                if (!inRange) {
                    posts.delete(url);
                    rejected.set(url, { platform: p.platform, reason: `OUT_OF_DATE_RANGE (${mdy(chk.pageDate)}, date in post)`, title: p.title, shown: p.date, found: p.found.join(' | '), postText: p.postText });
                    logger.log(`[FBIG CHECK] OUT_OF_DATE_RANGE ${chk.pageDate} (date in post) | ${url}`);
                    return;
                }
                p.day = mdy(chk.pageDate);
                p.dateStatus = 'In range (date in post)';
            }
            p.nameCheck = NAME_CHECK_LABEL[chk.status];
            logger.log(`[FBIG CHECK] ${chk.status}${chk.note ? ` (${chk.note})` : ''} | ${url}`);
        })));

        const postRows = [...posts.entries()].map(([url, p]) => [
            kolId, kolName, p.platform, p.postType, p.title, String(p.snippet || '').slice(0, 500), p.date,
            p.day, p.dateStatus, p.nameCheck, p.postText, url, p.found.join(' | '), addedOn
        ]);
        const rejectedRows = [...rejected.entries()].map(([url, r]) => [
            kolId, kolName, r.platform, r.reason, r.title, r.shown || '', r.postText || '', url, r.found, addedOn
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

        const rej = [...rejected.values()];
        const kept = [...posts.values()];
        const profiles = rej.filter((r) => r.reason === 'PROFILE_PAGE').length;
        const outOfRange = rej.filter((r) => r.reason.startsWith('OUT_OF_DATE_RANGE')).length;
        const nameNotInPost = rej.filter((r) => r.reason === 'NAME_NOT_IN_POST').length;
        const noDate = kept.filter((p) => !String(p.dateStatus).startsWith('In range')).length;
        const count = (label) => kept.filter((p) => p.nameCheck === label).length;
        totals.kols += 1;
        totals.posts += postRows.length;
        totals.noDate += noDate;
        totals.outOfRange += outOfRange;
        totals.verified += count(NAME_CHECK_LABEL.VERIFIED);
        totals.lastNameOnly += count(NAME_CHECK_LABEL.LAST_NAME);
        totals.notOpened += count(NAME_CHECK_LABEL.NOT_OPENED);
        totals.nameNotInPost += nameNotInPost;
        totals.profiles += profiles;
        totals.otherFbIg += rejectedRows.length - profiles - outOfRange - nameNotInPost;
        totals.otherSites += other;
        logger.log(
            `[FBIG] ${kolName || key}: ${postRows.length} post(s) kept ` +
            `(name verified ${count(NAME_CHECK_LABEL.VERIFIED)}, last name only ${count(NAME_CHECK_LABEL.LAST_NAME)}, ` +
            `not opened ${count(NAME_CHECK_LABEL.NOT_OPENED)}; ${noDate} without a date) | ` +
            `${nameNotInPost} post(s) without the KOL name | ${outOfRange} post(s) outside the date range | ` +
            `${profiles} profile link(s) rejected | ${other} other-site link(s) rejected`
        );
        done.add(key);
        await saveProgress();
        await Actor.setStatusMessage(`Facebook/Instagram: ${done.size}/${kols.length} KOLs | ${totals.posts} post(s)`);
    };

    // a few KOLs at a time; the SERP limiter caps the searches across all of them
    const queue = kols.map((kol, i) => [kol, i]);
    const workers = Array.from({ length: Math.max(1, Math.min(kolConcurrency, queue.length)) }, async () => {
        while (queue.length && !quotaStop) {
            const [kol, i] = queue.shift();
            try {
                await processKol(kol, i);
            } catch (error) {
                if (error instanceof SerpQuotaError) break;
                logger.log(`[FBIG] KOL ${kol?.name || i + 1} failed: ${errorText(error)}`);
            }
        }
    });
    await Promise.all(workers);

    if (quotaStop) {
        // keep the progress: a new run with the same sheet and dates skips the KOLs already finished
        await saveProgress();
        throw new SerpQuotaError(
            `The Google search actor (${actorId}) refused to search: "${errorText(quotaStop)}". ` +
            `${done.size} of ${kols.length} KOL(s) were finished before it stopped. ` +
            'Your Apify plan / credit for that actor is used up - upgrade the plan, run this actor from the Apify ' +
            'account the press crawler uses, or set "Google SERP actor" to apify/google-search-scraper. ' +
            'Then start again with the same sheet and dates: finished KOLs are skipped.'
        );
    }

    // finished: the next run is a fresh run
    try {
        await Actor.setValue(PROGRESS_KEY, null);
    } catch { /* ignore */ }
    return totals;
}
