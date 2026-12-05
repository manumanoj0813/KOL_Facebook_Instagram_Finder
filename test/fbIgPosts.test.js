import { describe, it, expect } from 'vitest';
import { buildFbIgQueries, classifyFbIgUrl, plainKolName, cleanFbIgUrl, nameInResult } from '../src/fbIgPosts.js';

const kol = { kolId: 'K1', name: 'Dr. Jane A. Smith, MD, PhD', lastName: 'Smith' };

describe('buildFbIgQueries', () => {
  it('builds the six main searches in order with the plain name (auto off)', () => {
    expect(plainKolName(kol)).toBe('Jane A. Smith');
    expect(buildFbIgQueries(kol, { auto: false }).map((q) => q.query)).toEqual([
      '"Jane A. Smith" Facebook',
      '"Jane A. Smith", MD Facebook',
      '"Jane A. Smith", DR Facebook',
      '"Jane A. Smith" Instagram',
      '"Jane A. Smith", MD Instagram',
      '"Jane A. Smith", DR Instagram'
    ]);
  });
  it('no name -> no searches', () => {
    expect(buildFbIgQueries({ kolId: 'K2' })).toEqual([]);
  });
});

const POSTS = [
  ['https://www.facebook.com/ClevelandClinic/posts/pfbid02abcDEF123', 'Facebook', 'Post'],
  ['https://m.facebook.com/story.php?story_fbid=123456789&id=987654321', 'Facebook', 'Post'],
  ['https://www.facebook.com/permalink.php?story_fbid=123456789&id=1', 'Facebook', 'Post'],
  ['https://www.facebook.com/ClevelandClinic/videos/1234567890123/', 'Facebook', 'Video'],
  ['https://www.facebook.com/ClevelandClinic/videos/dr-smith-talks-lupus/1234567890123/', 'Facebook', 'Video'],
  ['https://www.facebook.com/watch/?v=1234567890', 'Facebook', 'Video'],
  ['https://www.facebook.com/videos/1234567890123/', 'Facebook', 'Video'],
  ['https://fb.watch/abcDEF12/', 'Facebook', 'Video'],
  ['https://www.facebook.com/reel/1234567890123', 'Facebook', 'Reel'],
  ['https://www.facebook.com/photo/?fbid=123456789&set=a.1', 'Facebook', 'Photo'],
  ['https://www.facebook.com/photo.php?fbid=123456789', 'Facebook', 'Photo'],
  ['https://www.facebook.com/ClevelandClinic/photos/a.10150/1234567890/', 'Facebook', 'Photo'],
  ['https://www.facebook.com/groups/lupussupport/posts/1234567890/', 'Facebook', 'Group post'],
  ['https://www.facebook.com/groups/lupussupport/permalink/1234567890/', 'Facebook', 'Group post'],
  ['https://www.facebook.com/share/p/1AbCdEfGh/', 'Facebook', 'Post'],
  ['https://www.facebook.com/share/v/1AbCdEfGh/', 'Facebook', 'Video'],
  ['https://www.instagram.com/p/C1a2B3c4D5e/', 'Instagram', 'Post'],
  ['https://www.instagram.com/p/C1a2B3c4D5e/?igsh=MWx0', 'Instagram', 'Post'],
  ['https://www.instagram.com/reel/C1a2B3c4D5e/', 'Instagram', 'Reel'],
  ['https://www.instagram.com/reels/C1a2B3c4D5e/', 'Instagram', 'Reel'],
  ['https://www.instagram.com/tv/C1a2B3c4D5e/', 'Instagram', 'Video'],
  ['https://www.instagram.com/drjanesmith/p/C1a2B3c4D5e/', 'Instagram', 'Post'],
  ['https://www.instagram.com/drjanesmith/reel/C1a2B3c4D5e/', 'Instagram', 'Reel']
];

const PROFILES = [
  'https://www.facebook.com/ClevelandClinic',
  'https://www.facebook.com/ClevelandClinic/',
  'https://www.facebook.com/drjanesmith/about',
  'https://www.facebook.com/drjanesmith/photos',
  'https://www.facebook.com/drjanesmith/videos',
  'https://www.facebook.com/drjanesmith/reels/',
  'https://www.facebook.com/profile.php?id=100012345678',
  'https://www.facebook.com/people/Jane-Smith/100012345678/',
  'https://www.facebook.com/pages/Jane-Smith-MD/123456789',
  'https://www.facebook.com/p/Jane-Smith-MD-100063712345678/',
  'https://www.instagram.com/drjanesmith/',
  'https://www.instagram.com/drjanesmith/reels/',
  'https://www.instagram.com/drjanesmith/tagged/'
];

const OTHER_FB_IG = [
  ['https://www.facebook.com/events/1234567890/', 'EVENT_PAGE'],
  ['https://www.facebook.com/groups/lupussupport/', 'GROUP_PAGE'],
  ['https://www.facebook.com/hashtag/lupus', 'NOT_A_POST'],
  ['https://www.facebook.com/watch/', 'NOT_A_POST'],
  ['https://www.facebook.com/share/1AbCdEfGh/', 'FB_SHARE_LINK_UNKNOWN'],
  ['https://www.instagram.com/explore/tags/lupus/', 'NOT_A_POST'],
  ['https://www.instagram.com/stories/drjanesmith/3123456789/', 'STORY_NOT_A_POST'],
  ['https://www.instagram.com/reels/', 'NOT_A_POST']
];

const OTHER_SITES = [
  'https://www.healio.com/news/rheumatology/2026/jane-smith',
  'https://www.linkedin.com/posts/jane-smith_lupus-activity-123',
  'https://x.com/drjanesmith/status/123',
  'https://www.youtube.com/watch?v=abc123',
  'https://www.tiktok.com/@drjanesmith/video/123'
];

describe('classifyFbIgUrl', () => {
  it.each(POSTS)('keeps post %s', (url, platform, postType) => {
    const c = classifyFbIgUrl(url);
    expect(c.kind).toBe('post');
    expect(c.platform).toBe(platform);
    expect(c.postType).toBe(postType);
  });
  it.each(PROFILES)('rejects profile %s', (url) => {
    const c = classifyFbIgUrl(url);
    expect(c.kind).toBe('profile');
    expect(c.reason).toBe('PROFILE_PAGE');
  });
  it.each(OTHER_FB_IG)('rejects non-post FB/IG page %s', (url, reason) => {
    const c = classifyFbIgUrl(url);
    expect(c.kind).toBe('other');
    expect(c.reason).toBe(reason);
  });
  it.each(OTHER_SITES)('rejects other website %s', (url) => {
    const c = classifyFbIgUrl(url);
    expect(c.kind).toBe('other');
    expect(c.reason).toBe('OTHER_SITE');
  });
  it('unwraps Facebook / Google redirect links before deciding', () => {
    expect(classifyFbIgUrl('https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.healio.com%2Fnews').reason).toBe('OTHER_SITE');
    expect(classifyFbIgUrl('https://www.google.com/url?q=https://www.instagram.com/p/C1a2B3c4D5e/').kind).toBe('post');
  });
});

describe('cleanFbIgUrl', () => {
  it('drops tracking and keeps the post id', () => {
    expect(cleanFbIgUrl('https://m.facebook.com/story.php?story_fbid=123&id=9&mibextid=xyz&__cft__=a'))
      .toBe('https://www.facebook.com/story.php?story_fbid=123&id=9');
    expect(cleanFbIgUrl('https://instagram.com/p/C1a2B3c4D5e/?igsh=MWx0&utm_source=ig'))
      .toBe('https://www.instagram.com/p/C1a2B3c4D5e');
  });
});

describe('nameInResult', () => {
  it('Yes when the last name is in the title or snippet', () => {
    expect(nameInResult(kol, { title: 'Dr. Jane Smith on lupus care', snippet: '' })).toBe('Yes');
    expect(nameInResult(kol, { title: 'Cleveland Clinic', snippet: 'New lupus clinic opens' })).toBe('No');
  });
});

import { resolveDateWindow, withDateOperators, parseShownDate, dateCheck } from '../src/fbIgPosts.js';

const NOW = new Date('2026-12-05T10:00:00Z');
const WEEK = { start: '2026-11-28', end: '2026-12-04' };

describe('date range', () => {
  it('no dates -> the 7 days before today', () => {
    expect(JSON.stringify(resolveDateWindow('', '', NOW))).toBe(JSON.stringify({ start: '2026-11-28', end: '2026-12-04', auto: true }));
  });
  it('given dates are used (date picker ISO accepted)', () => {
    expect(resolveDateWindow('2026-11-01T00:00:00.000Z', '2026-11-07', NOW).start).toBe('2026-11-01');
  });
  it('half-filled, reversed or bad dates stop the run', () => {
    for (const [s, e] of [['2026-11-01', ''], ['2026-11-08', '2026-11-01'], ['01/11/2026', '07/11/2026']]) {
      let threw = false;
      try { resolveDateWindow(s, e, NOW); } catch { threw = true; }
      expect(threw).toBe(true);
    }
  });
  it('adds Google date operators around the week', () => {
    expect(withDateOperators('"Jane Smith" Facebook', WEEK)).toBe('"Jane Smith" Facebook after:2026-11-27 before:2026-12-05');
  });
  it.each([
    ['Dec 1, 2026', '2026-12-01'], ['1 Dec 2026', '2026-12-01'], ['2026-11-30', '2026-11-30'],
    ['Sept 30, 2026', '2026-09-30'], ['3 days ago', '2026-12-02'], ['5 hours ago', '2026-12-05'],
    ['yesterday', '2026-12-04'], ['2 weeks ago', '2026-11-21'], ['a week ago', '2026-11-28'], ['', '']
  ])('reads shown date %s', (text, day) => {
    expect(parseShownDate(text, NOW)).toBe(day);
  });
  it('keeps in-range, rejects out-of-range, flags no date', () => {
    expect(dateCheck('Dec 1, 2026', WEEK, NOW).status).toBe('IN_RANGE');
    expect(dateCheck('Nov 28, 2026', WEEK, NOW).status).toBe('IN_RANGE');
    expect(dateCheck('Dec 4, 2026', WEEK, NOW).status).toBe('IN_RANGE');
    expect(dateCheck('Nov 27, 2026', WEEK, NOW).status).toBe('OUT_OF_RANGE');
    expect(dateCheck('Mar 4, 2025', WEEK, NOW).status).toBe('OUT_OF_RANGE');
    expect(dateCheck('5 hours ago', WEEK, NOW).status).toBe('OUT_OF_RANGE');
    expect(dateCheck('', WEEK, NOW).status).toBe('NO_DATE');
  });
});

describe('auto search strings', () => {
  const row = {
    kolId: 'K9', name: 'Robert J. Miller, MD', firstName: 'Robert', middleInitial: 'J', lastName: 'Miller',
    name1: '"Rob Miller"', affiliation: 'Cleveland Clinic Foundation, Department of Rheumatology', specialty: 'Rheumatology - Adult'
  };
  const q = buildFbIgQueries(row).map((x) => x.query);
  it('starts with the six main searches', () => {
    expect(JSON.stringify(q.slice(0, 6))).toBe(JSON.stringify([
      '"Robert J. Miller" Facebook', '"Robert J. Miller", MD Facebook', '"Robert J. Miller", DR Facebook',
      '"Robert J. Miller" Instagram', '"Robert J. Miller", MD Instagram', '"Robert J. Miller", DR Instagram'
    ]));
  });
  it('adds name forms, nicknames, affiliation and specialty, no duplicates', () => {
    for (const want of [
      '"Robert Miller" Facebook', '"Robert Miller" Instagram', '"Rob Miller" Facebook', '"Bob Miller" Instagram',
      '"Bobby Miller" Facebook', '"Robert J. Miller" Cleveland Clinic Facebook', '"Robert J. Miller" Rheumatology Instagram'
    ]) expect(q.includes(want)).toBe(true);
    expect(new Set(q.map((x) => x.toLowerCase())).size).toBe(q.length);
  });
  it('respects the max searches per KOL (never below the six main ones)', () => {
    expect(buildFbIgQueries(row, { maxSearches: 10 }).length).toBe(10);
    expect(buildFbIgQueries(row, { maxSearches: 2 }).length).toBe(6);
  });
  it('a roster nickname finds the formal name too', () => {
    const b = buildFbIgQueries({ name: 'Bob Miller' }).map((x) => x.query);
    expect(b.includes('"Robert Miller" Facebook')).toBe(true);
  });
  it('numbers the searches 1..n', () => {
    expect(buildFbIgQueries(row).map((x) => x.number).join(',')).toBe(Array.from({ length: q.length }, (_, i) => i + 1).join(','));
  });
});

describe('bracketed nicknames in the roster', () => {
  const ron = { name: 'Ronald (Ron) Maurice Bernardin III', firstName: 'Ronald (Ron)', lastName: 'Bernardin' };
  const q = buildFbIgQueries(ron).map((x) => x.query);
  it('no brackets inside the quoted name', () => {
    expect(q.some((x) => x.includes('('))).toBe(false);
    expect(q[0]).toBe('"Ronald Maurice Bernardin" Facebook');
  });
  it('the bracketed nickname becomes a name variant', () => {
    expect(q.includes('"Ronald Bernardin" Facebook')).toBe(true);
    expect(q.includes('"Ron Bernardin" Instagram')).toBe(true);
  });
});
