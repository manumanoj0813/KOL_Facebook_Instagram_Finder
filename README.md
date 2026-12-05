# NotifyMe Facebook / Instagram Posts

An Apify actor that finds Facebook and Instagram **post** links for every KOL in a Google Sheet roster.

## What it does

For every KOL in the roster tab it runs six Google searches:

| # | Query |
|---|-------|
| 1 | `"KOL Name" Facebook` |
| 2 | `"KOL Name", MD Facebook` |
| 3 | `"KOL Name", DR Facebook` |
| 4 | `"KOL Name" Instagram` |
| 5 | `"KOL Name", MD Instagram` |
| 6 | `"KOL Name", DR Instagram` |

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
KOL_ID | KOL_Name | Platform | Post type | Title | Snippet | Date (as shown in search) | Date (MM/DD/YYYY) | Date check | URL | Found by search | Name in search result | Added on

### Tab `Facebook_Instagram_Rejected`
KOL_ID | KOL_Name | Platform | Reason | Title | Date (as shown in search) | URL | Found by search | Added on

"Name in search result" (Yes or No) is a QA hint only and never drops a row. It is Yes
when the KOL's last name appears in the result's title, snippet or link.


## Roster tab

A header row and one KOL per row. It uses `KOL_ID` (or `ID`) and `KOL_Name` (or `Name`).
If there is no name column, it uses `First_Name`, `Middle_Initial` and `Last_Name`. Rows that repeat a KOL_ID are searched once.

## Input

| Field | Default | |
|---|---|---|
| `spreadsheetId` | required | Share the sheet with the service account as Editor |
| `serviceAccountJson` | required | Google service account key (whole JSON) |
| `startDate` / `endDate` | empty | The week to search (YYYY-MM-DD). Leave both empty to use the 7 days before today |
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
src/fbIgPosts.js           the queries and the post / profile / other link rules
src/serp.js                reads results from the Google SERP actor's output
src/sheets.js              minimal Google Sheets client (service account)
test/fbIgPosts.test.js     link-rule tests (npm test)
```

## Deploy

```
apify login
apify push
```
