import { describe, it, expect } from 'vitest';
import { nameInText, nameVariants, pageText, isLoginWall, pageDate, pagesToOpen, checkPost } from '../src/postCheck.js';

const kol = { kolId: 'K1', name: 'Jane A. Smith, MD', firstName: 'Jane', middleInitial: 'A', lastName: 'Smith', name1: '"Jane Ann Smith"' };

describe('nameInText (roster names)', () => {
  it.each([
    ['Congrats to Dr. Jane Smith on her lupus award', 'VERIFIED'],
    ['JANE A. SMITH, MD spoke at the summit', 'VERIFIED'],
    ['Jane Ann Smith joined our rheumatology team', 'VERIFIED'],
    ['Smith, Jane - grand rounds today', 'VERIFIED'],
    ['Dr. J. Smith explains lupus flares', 'VERIFIED'],
    ['Posted by @drjanesmith', 'VERIFIED'],
    ['Thanks Dr. Smith for the great talk', 'LAST_NAME'],
    ['Dr. John Doe on lupus care', 'NOT_IN_POST'],
    ['Smithson clinic opening', 'NOT_IN_POST']
  ])('%s -> %s', (text, status) => {
    expect(nameInText(kol, text)).toBe(status);
  });
  it('accents and case do not matter', () => {
    expect(nameInText({ name: 'José Núñez' }, 'Gracias al Dr. JOSE NUNEZ')).toBe('VERIFIED');
  });
  it('a nickname of the roster first name counts as the full name', () => {
    expect(nameInText({ name: 'Robert Miller', firstName: 'Robert', lastName: 'Miller' }, 'Great talk by Dr. Bob Miller today')).toBe('VERIFIED');
  });
  it('uses roster Name 1 / 2 / 3 spellings', () => {
    expect(nameVariants(kol).full).toEqual([' jane a smith ', ' jane smith ', ' jane ann smith ']);
  });
});

const IG_EMBED = `<html><head><title>Instagram</title></head><body>
<div class="Caption"><a class="CaptionUsername">clevelandclinic</a> Meet Dr. Jane Smith, our new lupus specialist! <br/>#lupus</div>
<time class="_1o9PC" datetime="2026-12-01T15:04:05.000Z">Dec 1</time></body></html>`;

const FB_PLUGIN = `<html><body><div class="_5pbx userContent"><p>Grand rounds today with Jane Smith, MD &amp; team.</p></div>
<abbr data-utime="1764720000" class="_5ptz">Wednesday</abbr></body></html>`;

const IG_LOGIN = `<html><head><meta property="og:title" content="Instagram"></head><body>
<form id="login_form"></form>Log in to continue</body></html>`;

const IG_OG = `<html><head><meta property="og:description" content="120 likes, 4 comments - clevelandclinic on November 30, 2026: &quot;Welcome Dr. Jane Smith&quot;"></head><body></body></html>`;

describe('reading post pages', () => {
  it('reads Instagram embed text and date', () => {
    expect(nameInText(kol, pageText(IG_EMBED))).toBe('VERIFIED');
    expect(pageDate(IG_EMBED)).toBe('2026-12-01');
  });
  it('reads Facebook plugin text and date', () => {
    expect(pageText(FB_PLUGIN)).toContain('Jane Smith, MD & team');
    expect(pageDate(FB_PLUGIN)).toBe('2025-12-03');
  });
  it('reads the og:description date of an Instagram post page', () => {
    expect(pageDate(IG_OG)).toBe('2026-11-30');
    expect(nameInText(kol, pageText(IG_OG))).toBe('VERIFIED');
  });
  it('spots a login wall', () => {
    expect(isLoginWall(IG_LOGIN, pageText(IG_LOGIN))).toBe(true);
    expect(isLoginWall(IG_EMBED, pageText(IG_EMBED))).toBe(false);
  });
  it('opens the embed page first', () => {
    expect(pagesToOpen('Instagram', 'https://www.instagram.com/reel/C1a2B3c4D5e')[0]).toBe('https://www.instagram.com/p/C1a2B3c4D5e/embed/captioned/');
    expect(pagesToOpen('Facebook', 'https://www.facebook.com/x/videos/123456789', 'Video')[0]).toContain('/plugins/video.php?href=');
    expect(pagesToOpen('Facebook', 'https://www.facebook.com/x/posts/pfbid0abc', 'Post')[0]).toContain('/plugins/post.php?href=');
  });
});

describe('checkPost', () => {
  const quiet = { log: () => {} };
  const fakeGet = (pages) => async (url) => {
    const hit = Object.entries(pages).find(([k]) => url.includes(k));
    if (!hit) return { status: 404, body: '' };
    return typeof hit[1] === 'number' ? { status: hit[1], body: '' } : { status: 200, body: hit[1] };
  };
  it('VERIFIED from the embed page', async () => {
    const r = await checkPost({ kol, platform: 'Instagram', url: 'https://www.instagram.com/p/C1a2B3c4D5e', get: fakeGet({ '/embed/': IG_EMBED }), logger: quiet });
    expect(r.status).toBe('VERIFIED');
    expect(r.pageDate).toBe('2026-12-01');
  });
  it('falls back to the post page when the embed is a login wall', async () => {
    const r = await checkPost({ kol, platform: 'Instagram', url: 'https://www.instagram.com/p/C1a2B3c4D5e', get: fakeGet({ '/embed/': IG_LOGIN, '/p/C1a2B3c4D5e': IG_OG }), logger: quiet });
    expect(r.status).toBe('VERIFIED');
  });
  it('NOT_IN_POST when the post is read and the name is missing', async () => {
    const other = IG_EMBED.replace(/Jane Smith/g, 'John Doe');
    const r = await checkPost({ kol, platform: 'Instagram', url: 'https://www.instagram.com/p/C1a2B3c4D5e', get: fakeGet({ 'instagram.com': other }), logger: quiet });
    expect(r.status).toBe('NOT_IN_POST');
  });
  it('NOT_OPENED when every page is blocked', async () => {
    const r = await checkPost({ kol, platform: 'Facebook', url: 'https://www.facebook.com/x/posts/pfbid0abc', get: fakeGet({ 'facebook.com': 403 }), logger: quiet });
    expect(r.status).toBe('NOT_OPENED');
  });
});
