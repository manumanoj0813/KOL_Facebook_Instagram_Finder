/**
 * serp.js - pull the organic results out of the Google SERP actor's dataset rows.
 * The actor's output shape varies (organic_results / organicResults / results ...),
 * so every nested object that has a link is treated as a result.
 */

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

const LINK_KEYS = ['url', 'link', 'resultUrl', 'destinationUrl', 'href', 'targetUrl', 'target_url'];
const LIST_KEYS = ['results', 'organicResults', 'organic_results', 'items', 'data', 'organic', 'searchResults', 'search_results', 'entries', 'links'];

function parseMaybeJson(v) {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if (!t.startsWith('{') && !t.startsWith('[')) return v;
    try {
        return JSON.parse(t);
    } catch {
        return v;
    }
}

function collect(value, out, depth = 0) {
    if (depth > 10 || value == null) return;
    value = parseMaybeJson(value);
    if (Array.isArray(value)) {
        value.forEach((v) => collect(v, out, depth + 1));
        return;
    }
    if (typeof value !== 'object') return;
    if (LINK_KEYS.some((k) => value[k])) {
        out.push(value);
        return;
    }
    for (const k of LIST_KEYS) {
        if (Object.prototype.hasOwnProperty.call(value, k)) collect(value[k], out, depth + 1);
    }
}

/** dataset rows -> unique result objects */
export function extractResults(rows) {
    const out = [];
    collect(rows, out);
    const seen = new Set();
    return out.filter((r) => {
        const key = getResultUrl(r) || JSON.stringify(r);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export const getResultUrl = (r) => clean(LINK_KEYS.map((k) => r?.[k]).find(Boolean) || '');
export const getResultTitle = (r) => clean(r?.title || r?.resultTitle || r?.name || r?.heading || r?.headline || '');
export const getResultSnippet = (r) => clean(r?.description || r?.snippet || r?.text || r?.content || r?.summary || '');
