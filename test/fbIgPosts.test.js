import { describe, it, expect } from 'vitest';
import { buildFbIgQueries, classifyFbIgUrl, plainKolName, cleanFbIgUrl, nameInResult } from '../src/fbIgPosts.js';

const kol = { kolId: 'K1', name: 'Dr. Jane A. Smith, MD, PhD', lastName: 'Smith' };

describe('buildFbIgQueries', () => {
  it('builds the six searches in order with the plain name', () => {
    expect(plainKolName(kol)).toBe('Jane A. Smith');
    expect(buildFbIgQueries(kol).map((q) => q.query)).toEqual([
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
