/**
 * NotifyMe Facebook / Instagram Posts - Apify actor entry point.
 *
 * Reads the KOL roster tab of a Google Sheet, runs Google searches per KOL
 *   "Name" Facebook / "Name", MD Facebook / "Name", DR Facebook
 *   "Name" Instagram / "Name", MD Instagram / "Name", DR Instagram
 * plus auto-generated ones (name variants, affiliation, specialty from the roster)
 * and writes only Facebook / Instagram POST links to the "Facebook_Instagram" tab.
 * Profile links (and other non-post Facebook / Instagram pages) go to
 * "Facebook_Instagram_Rejected"; links on any other website are rejected.
 */

import { Actor } from 'apify';
import { createSheetsClient, readSheetValues, rosterToKols } from './sheets.js';
import { runFacebookInstagramSearch } from './fbIgSearch.js';
import { FBIG_SHEET, resolveDateWindow } from './fbIgPosts.js';

const errorText = (e) => String(e?.message || e || 'unknown error');
const clampInt = (v, def, min, max) => Math.min(max, Math.max(min, Math.floor(Number(v)) || def));

/** serviceAccountJson field, any field named like it, or the GOOGLE_SERVICE_ACCOUNT_JSON env var */
function serviceAccountFrom(input) {
    const direct = input?.serviceAccountJson ?? input?.googleServiceAccountJson;
    if (direct && (typeof direct === 'object' || String(direct).trim())) return direct;
    const key = Object.keys(input || {}).find((k) => /service.*account.*json/i.test(k) && String(input[k] || '').trim());
    if (key) return input[key];
    return process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
}

await Actor.init();

let failure = null;
try {
    const input = (await Actor.getInput()) || {};

    const SPREADSHEET_ID = String(input.spreadsheetId || '').trim();
    const SERVICE_ACCOUNT_JSON = serviceAccountFrom(input);
    const INPUT_SHEET = String(input.inputSheet || 'Roster').trim();
    const POSTS_SHEET = String(input.outputSheet || FBIG_SHEET).trim();
    const REJECTED_SHEET = `${POSTS_SHEET}_Rejected`;
    const GOOGLE_ACTOR_ID = String(input.googleActorId || 'scraperlink/google-search-results-serp-scraper').trim();
    const RESULTS_PER_SEARCH = String(input.resultsPerSearch || '100').trim();
    const COUNTRY_CODE = String(input.countryCode || 'US').trim().toUpperCase();
    const LANGUAGE_CODE = String(input.languageCode || 'en').trim().toLowerCase();
    const SERP_CONCURRENCY = clampInt(input.serpConcurrency, 4, 1, 5);
    const KOL_CONCURRENCY = clampInt(input.kolConcurrency, 2, 1, 10);
    const KOL_LIMIT = Math.max(0, Math.floor(Number(input.kolLimit) || 0));
    const VERIFY_POSTS = input.verifyPosts !== false;
    const AUTO_SEARCH_STRINGS = input.autoSearchStrings !== false;
    const MAX_SEARCHES_PER_KOL = clampInt(input.maxSearchesPerKol, 20, 6, 60);
    const PAGE_CONCURRENCY = clampInt(input.pageConcurrency, 5, 1, 20);

    const DATE_WINDOW = resolveDateWindow(input.startDate, input.endDate);

    if (!SPREADSHEET_ID) throw new Error('spreadsheetId is required.');
    if (!SERVICE_ACCOUNT_JSON) throw new Error('serviceAccountJson is required (the Google service account key).');

    console.log('============================================================');
    console.log('NOTIFYME FACEBOOK / INSTAGRAM POSTS');
    console.log('============================================================');
    console.log(`Date range: ${DATE_WINDOW.start} -> ${DATE_WINDOW.end}${DATE_WINDOW.auto ? ' (no dates given: the last 7 days)' : ''}`);
    console.log(`Roster tab: ${INPUT_SHEET}`);
    console.log(`Posts tab: ${POSTS_SHEET} | rejected tab: ${REJECTED_SHEET}`);
    console.log(`Google actor: ${GOOGLE_ACTOR_ID} | results per search: ${RESULTS_PER_SEARCH} | ${COUNTRY_CODE}/${LANGUAGE_CODE}`);
    console.log(`Search concurrency: ${SERP_CONCURRENCY} | KOL concurrency: ${KOL_CONCURRENCY}`);
    console.log(`Search strings: ${AUTO_SEARCH_STRINGS ? `AUTO - 6 main + name variants / affiliation / specialty, max ${MAX_SEARCHES_PER_KOL} per KOL` : 'the 6 main searches only'}`);
    console.log(`Open each post and check the KOL name: ${VERIFY_POSTS ? `YES (${PAGE_CONCURRENCY} pages at a time)` : 'NO'}`);

    // proxy for opening the posts (Facebook / Instagram block datacenter IPs quickly - residential works best)
    let newProxyUrl = null;
    if (VERIFY_POSTS) {
        try {
            const proxyConfiguration = await Actor.createProxyConfiguration(
                input.proxyConfiguration || { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] }
            );
            if (proxyConfiguration) {
                newProxyUrl = () => proxyConfiguration.newUrl(`s${Math.floor(Math.random() * 1e9)}`);
                console.log('[PROXY] posts are opened through the Apify proxy');
            }
        } catch (error) {
            console.log(`[PROXY] not available (${errorText(error)}) - posts are opened without a proxy`);
        }
    }

    const client = await createSheetsClient({ serviceAccountJson: SERVICE_ACCOUNT_JSON });
    const kols = rosterToKols(await readSheetValues({ client, spreadsheetId: SPREADSHEET_ID, sheetName: INPUT_SHEET }));
    if (!kols.length) {
        throw new Error(`No KOLs found in tab "${INPUT_SHEET}" (needs a header row with KOL_ID and KOL_Name, or First_Name / Last_Name).`);
    }
    if (KOL_LIMIT > 0 && kols.length > KOL_LIMIT) {
        console.log(`[INPUT] kolLimit=${KOL_LIMIT}: running the first ${KOL_LIMIT} of ${kols.length} KOLs (test run).`);
        kols.splice(KOL_LIMIT);
    }
    console.log(`[INPUT] ${kols.length} KOL(s)`);

    const totals = await runFacebookInstagramSearch({
        kols,
        client,
        spreadsheetId: SPREADSHEET_ID,
        postsSheet: POSTS_SHEET,
        rejectedSheet: REJECTED_SHEET,
        actorId: GOOGLE_ACTOR_ID,
        googleLimit: RESULTS_PER_SEARCH,
        countryCode: COUNTRY_CODE,
        languageCode: LANGUAGE_CODE,
        serpConcurrency: SERP_CONCURRENCY,
        kolConcurrency: KOL_CONCURRENCY,
        keepPrevious: input.keepPreviousResults === true,
        dateWindow: DATE_WINDOW,
        verifyPosts: VERIFY_POSTS,
        pageConcurrency: PAGE_CONCURRENCY,
        newProxyUrl,
        autoSearchStrings: AUTO_SEARCH_STRINGS,
        maxSearchesPerKol: MAX_SEARCHES_PER_KOL
    });

    console.log('============================================================');
    console.log(
        `DONE | KOLs: ${totals.kols} | searches: ${totals.searches} (failed: ${totals.failedSearches}) | ` +
        `posts kept: ${totals.posts} (name verified ${totals.verified}, last name only ${totals.lastNameOnly}, not opened ${totals.notOpened}; ` +
        `${totals.noDate} without a date) | posts without the KOL name: ${totals.nameNotInPost} | ` +
        `posts outside ${DATE_WINDOW.start}..${DATE_WINDOW.end}: ${totals.outOfRange} | ` +
        `profile links rejected: ${totals.profiles} | ` +
        `other FB/IG links rejected: ${totals.otherFbIg} | other-site links rejected: ${totals.otherSites}`
    );
    console.log('============================================================');
    await Actor.setStatusMessage(`Done (${DATE_WINDOW.start} to ${DATE_WINDOW.end}): ${totals.posts} Facebook/Instagram post link(s) for ${totals.kols} KOL(s)`);

    if (totals.searches === 0 && totals.failedSearches > 0) {
        throw new Error('Every search failed - see the [FBIG SEARCH FAILED] lines.');
    }
} catch (error) {
    failure = error;
    console.error(`[FATAL] ${errorText(error)}`);
}

if (failure) {
    await Actor.fail(`Run failed: ${errorText(failure)}`);
} else {
    await Actor.exit();
}
