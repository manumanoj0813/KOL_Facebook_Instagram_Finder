# NotifyMe Facebook / Instagram Posts

An Apify actor that finds Facebook and Instagram **post** links for every KOL in a Google Sheet roster.

## What it does

For every KOL in the roster tab it runs the six main Google searches:

| # | Query |
|---|-------|
| 1 | `"KOL Name" Facebook` |
| 2 | `"KOL Name", MD Facebook` |
| 3 | `"KOL Name", DR Facebook` |
| 4 | `"KOL Name" Instagram` |
| 5 | `"KOL Name", MD Instagram` |
| 6 | `"KOL Name", DR Instagram` |

### Auto search strings (on by default)

After the six main searches, more searches are generated from the KOL's roster row, in this order:

| Kind | From the roster | Example |
|---|---|---|
| Name variant | First + Last, First + Middle initial + Last, `Name 1` / `Name 2` / `Name 3` | `"Robert Miller" Facebook`, `"Rob Miller" Instagram` |
| Affiliation | `Affiliation` (or `Primary_Affiliation` / `Parent_Organization`), shortened | `"Robert J. Miller" Cleveland Clinic Facebook` |
| Specialty | `Specialty`, shortened | `"Robert J. Miller" Rheumatology Instagram` |
| Nickname | common nicknames of the first name, both ways (Robert to Bob, Rob; Bob to Robert) | `"Bob Miller" Facebook` |

Each one runs for Facebook and for Instagram. Duplicates are removed, and **Max searches per KOL**
(default 20) caps the list from the end; the six main searches always run.
Turn **Auto search strings** off to run only the six main searches.

"KOL Name" is the roster name with quotes, a leading "Dr." and trailing credentials
(MD, PhD, ...) removed.

## Date range (weekly runs)

Set **Start date** and **End date** (YYYY-MM-DD). If both are left empty, the tool searches
the 7 days before the run day (today - 7 to today - 1).

1. Each search gets Google date limits: `after:<Start date - 1 day> before:<End date + 1 day>`.
2. The date Google shows for each post is then checked:
   * date inside Start to End: **kept** (Date check = `In range`)
   * date outside the range: **rejected** as `OUT_OF_DATE_RANGE (MM/DD/YYYY)` and listed in the Rejected tab
   * no date shown: **kept** and flagged `Date not shown - check` for QA

The date check reads "Dec 1, 2026", "1 Dec 2026", "2026-12-01", "3 days ago", "5 hours ago",
"yesterday" and "2 weeks ago". Relative dates count back from the day the actor runs.

Each search result link is sorted into one of three groups:

| Link | Result |
|------|--------|
| Facebook post, video, reel, photo, group post (`/posts/`, `/videos/<id>`, `/reel/`, `watch/?v=`, `fb.watch/`, `story.php?story_fbid=`, `permalink.php`, `photo?fbid=`, `/groups/<g>/posts/<id>`, `/share/p|v|r/`) | **kept** -> `Facebook_Instagram` |
| Instagram post, reel, video (`/p/<code>`, `/reel/<code>`, `/reels/<code>`, `/tv/<code>`, also under `/<user>/`) | **kept** -> `Facebook_Instagram` |
| Facebook / Instagram profile or page (`facebook.com/<name>`, its about/photos/videos tabs, `profile.php`, `/people/`, `/pages/`, `/p/<Name-id>`, `instagram.com/<user>`, `/<user>/reels`, `/<user>/tagged`) | **rejected** `PROFILE_PAGE` -> `Facebook_Instagram_Rejected` |
| Other Facebook / Instagram pages (events, group home pages, hashtags, explore, Instagram stories, plain `facebook.com/share/<id>` links) | **rejected** (reason given) -> `Facebook_Instagram_Rejected` |
| Any other website | **rejected** `OTHER_SITE` (counted in the log only) |

The same post found by several of the six searches becomes one row. The "Found by search" column lists every search that found it.

### Tab `Facebook_Instagram`
KOL_ID | KOL_Name | Platform | Post type | Title | Snippet | Date (as shown in search) | Date (MM/DD/YYYY) | Date check | Name check | Text from post | URL | Found by search | Added on

### Tab `Facebook_Instagram_Rejected`
KOL_ID | KOL_Name | Platform | Reason | Title | Date (as shown in search) | Text from post | URL | Found by search | Added on



## Post check: is the KOL in the post? (on by default)

Every kept post is opened and its text is checked for the KOL's name **as written in the roster**.
Facebook and Instagram show a login wall to logged-out visitors, so the public embed version of the post
is opened first. It shows the post text without a login:

* Instagram: `https://www.instagram.com/p/<code>/embed/captioned/`
* Facebook: `https://www.facebook.com/plugins/post.php?href=<post>` (`video.php` for videos and reels)

If the embed shows a login wall, the normal post page is tried next. Each page gets two attempts, through
the Apify proxy (Residential by default).

| Name check | Meaning | Result |
|---|---|---|
| `Verified - KOL name in post` | The full name is in the post: `Jane Smith`, `Jane A. Smith`, `Smith, Jane`, `J. Smith`, a roster Name 1/2/3 spelling, or a handle such as `@drjanesmith` | kept |
| `Last name only - check` | Only the last name is in the post (e.g. "Dr. Smith") | kept, for QA |
| `Could not open post - check` | Login wall or blocked on every try | kept, for QA |
| `NAME_NOT_IN_POST` | The post was read and the KOL's name is not in it | **rejected** |

If the post shows its own date, that date replaces the search date for the date check.
A post dated outside the week is rejected as `OUT_OF_DATE_RANGE (MM/DD/YYYY, date in post)`.
The **Text from post** column shows the post text around the KOL's name.

Matching ignores case, accents and punctuation. The name checked is the roster's `KOL_Name` (with
"Dr." and credentials removed), `First_Name` + `Last_Name`, `First_Name` + `Middle_Initial` + `Last_Name`,
any `Name 1` / `Name 2` / `Name 3` columns, and common nicknames (Bob Smith for Robert Smith).

## Roster tab

A header row and one KOL per row. It uses `KOL_ID` (or `ID`) and `KOL_Name` (or `Name`).
If there is no name column, it uses `First_Name`, `Middle_Initial` and `Last_Name`. The optional
`Name 1` / `Name 2` / `Name 3`, `Affiliation` and `Specialty` columns are used for the auto search strings
and the post check. Rows that repeat a KOL_ID are searched once.

## Input

| Field | Default | |
|---|---|---|
| `spreadsheetId` | required | Share the sheet with the service account as Editor |
| `serviceAccountJson` | required | Google service account key (whole JSON) |
| `startDate` / `endDate` | empty | The week to search (YYYY-MM-DD). Leave both empty to use the 7 days before today |
| `autoSearchStrings` | `true` | Generate extra searches from the roster row (name forms, affiliation, specialty, nicknames) |
| `maxSearchesPerKol` | `20` | Maximum searches per KOL (6 to 60) |
| `verifyPosts` | `true` | Open each post and check the KOL name |
| `proxyConfiguration` | Apify Residential | Proxy used to open the posts |
| `pageConcurrency` | `5` | Posts opened at the same time |
| `inputSheet` | `Roster` | Roster tab |
| `outputSheet` | `Facebook_Instagram` | Tab for kept posts. Rejected links go to `<outputSheet>_Rejected` |
| `keepPreviousResults` | `false` | `false` clears both tabs at the start of a run |
| `resultsPerSearch` | `100` | Google results per search (a number or `all`) |
| `kolLimit` | `0` | Test runs use only the first N KOLs (`0` means all) |
| `countryCode` / `languageCode` | `US` / `en` | |
| `serpConcurrency` | `4` | Searches running at the same time (the SERP actor allows at most 5) |
| `kolConcurrency` | `2` | KOLs processed at the same time |
| `googleActorId` | `scraperlink/google-search-results-serp-scraper` | |

If Apify migrates the run, KOLs that already finished are skipped when it restarts, as long as the date range is the same.

## Files

```
.actor/actor.json          actor settings
.actor/input_schema.json   input form
src/main.js                entry point: input, roster, summary
src/fbIgSearch.js          runs the 6 searches per KOL and writes the two tabs
src/fbIgPosts.js           the queries, the post / profile / other link rules, the date range
src/postCheck.js           opens each post and checks the KOL name from the roster
src/names.js               every written form of a KOL's name (variants, nicknames), affiliation / specialty
src/serp.js                reads results from the Google SERP actor's output
src/sheets.js              minimal Google Sheets client (service account)
test/fbIgPosts.test.js     link-rule and date tests (npm test)
test/postCheck.test.js     post-check tests
```

## Deploy

```
apify login
apify push
```
