/**
 * sheets.js - minimal Google Sheets client (service account, no extra packages).
 * Reads the roster tab and writes the Facebook / Instagram tabs.
 */

import crypto from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';

export const quoteSheetName = (name) => `'${String(name || '').trim().replace(/'/g, "''")}'`;

export function cleanCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }
    return String(value).trim();
}

function parseServiceAccount(json) {
    let sa = json;
    if (!sa || typeof sa !== 'object') {
        const raw = String(json || '').trim();
        if (!raw) throw new Error('serviceAccountJson is empty.');
        try {
            sa = JSON.parse(raw);
        } catch (error) {
            throw new Error(`Invalid serviceAccountJson: ${error.message}`);
        }
    }
    if (!sa.client_email) throw new Error('Service account JSON is missing client_email.');
    if (!sa.private_key) throw new Error('Service account JSON is missing private_key.');
    // keys pasted as secrets often carry literal "\n"
    return { ...sa, private_key: String(sa.private_key).replace(/\\n/g, '\n') };
}

const b64url = (v) => Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

async function getAccessToken(sa) {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
        iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600
    }))}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const jwt = `${unsigned}.${b64url(signer.sign(sa.private_key))}`;
    const res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString()
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Google OAuth failed (${res.status}): ${text}`);
    const data = JSON.parse(text);
    if (!data.access_token) throw new Error('Google OAuth response contains no access_token.');
    return data.access_token;
}

/** Returns { request(path, { method, body }) } - path is relative to /v4/spreadsheets. */
export async function createSheetsClient({ serviceAccountJson }) {
    const sa = parseServiceAccount(serviceAccountJson);
    let token = await getAccessToken(sa);
    let tokenAt = Date.now();
    console.log(`[SHEETS] signed in as ${sa.client_email}`);

    const request = async (path, { method = 'GET', body } = {}) => {
        for (let attempt = 1; ; attempt += 1) {
            if (Date.now() - tokenAt > 45 * 60 * 1000) {
                token = await getAccessToken(sa);
                tokenAt = Date.now();
            }
            const res = await fetch(`${API}${path}`, {
                method,
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'application/json',
                    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
                },
                body: body !== undefined ? JSON.stringify(body) : undefined,
                signal: AbortSignal.timeout(60000)
            }).catch((error) => ({ ok: false, status: 0, text: async () => String(error?.message || error) }));
            const text = await res.text();
            if (res.ok) {
                return text ? JSON.parse(text) : null;
            }
            // quota (429) and server errors: wait and retry
            if ((res.status === 0 || res.status === 429 || res.status >= 500) && attempt < 6) {
                await new Promise((r) => setTimeout(r, 5000 * attempt));
                continue;
            }
            throw new Error(`Google Sheets API failed (${res.status}): ${text}`);
        }
    };
    return { request };
}

export async function readSheetValues({ client, spreadsheetId, sheetName }) {
    const data = await client.request(`/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(quoteSheetName(sheetName))}`);
    return Array.isArray(data?.values) ? data.values : [];
}

export async function ensureSheet({ client, spreadsheetId, sheetName }) {
    const meta = await client.request(`/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties`);
    const found = (meta?.sheets || []).find((s) => s?.properties?.title === sheetName);
    if (found) return found.properties;
    try {
        const res = await client.request(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
            method: 'POST',
            body: { requests: [{ addSheet: { properties: { title: sheetName } } }] }
        });
        console.log(`[SHEETS] created tab "${sheetName}"`);
        return res?.replies?.[0]?.addSheet?.properties;
    } catch (error) {
        if (/already exists/i.test(String(error?.message))) return null;
        throw error;
    }
}

export function clearSheet({ client, spreadsheetId, sheetName }) {
    return client.request(`/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(quoteSheetName(sheetName))}:clear`, { method: 'POST', body: {} });
}

export function writeValues({ client, spreadsheetId, range, values }) {
    return client.request(`/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
        method: 'PUT',
        body: { range, majorDimension: 'ROWS', values }
    });
}

export function appendValues({ client, spreadsheetId, sheetName, values }) {
    if (!values?.length) return null;
    const range = `${quoteSheetName(sheetName)}!A1`;
    return client.request(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: 'POST', body: { range, majorDimension: 'ROWS', values } }
    );
}

/* ------------------------------------------------------------------ */
/* ROSTER                                                             */
/* ------------------------------------------------------------------ */

/**
 * Roster rows -> KOLs. Columns (same as the press crawler roster):
 *   KOL_ID (or ID), KOL_Name (or Name), or First_Name / Middle_Initial / Last_Name,
 *   optional Name 1 / Name 2 / Name 3 (other spellings), Affiliation (or Primary_Affiliation /
 *   Parent_Organization) and Specialty - used for the auto search strings and the post name check.
 * Rows with the same KOL_ID are searched once.
 */
export function rosterToKols(rows) {
    if (!Array.isArray(rows) || rows.length < 2) return [];
    const headers = rows[0].map(cleanCell);
    const seen = new Set();
    const kols = [];
    for (let r = 1; r < rows.length; r += 1) {
        const row = {};
        headers.forEach((h, i) => {
            if (h) row[h] = cleanCell(rows[r]?.[i]);
        });
        if (!Object.values(row).some(Boolean)) continue;
        const kolId = row.KOL_ID || row.kolId || row.ID || '';
        const firstName = row.First_Name || row.firstName || '';
        const middle = row.Middle_Initial || row.middleInitial || '';
        const lastName = row.Last_Name || row.lastName || '';
        const name = row.KOL_Name || row.kolName || row.Name || [firstName, middle, lastName].filter(Boolean).join(' ');
        if (kolId) {
            if (seen.has(kolId)) continue;
            seen.add(kolId);
        }
        kols.push({
            kolId, name, firstName, middleInitial: middle, lastName,
            // extra spellings the roster may carry (press crawler roster: Name 1 / Name 2 / Name 3)
            name1: row['Name 1'] || row.name1 || '',
            name2: row['Name 2'] || row.name2 || '',
            name3: row['Name 3'] || row.name3 || '',
            affiliation: row.Affiliation || row.affiliation || row.Primary_Affiliation || row['Primary Affiliation'] ||
                row.Parent_Organization || row['Parent Organization'] || '',
            specialty: row.Specialty || row.specialty || row.Primary_Specialty || row['Primary Specialty'] || '',
            rowNumber: r + 1
        });
    }
    return kols;
}
