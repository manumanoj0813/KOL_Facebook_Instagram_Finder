/**
 * names.js - every way a KOL's name can be written, from the roster row.
 * Used to auto-generate the search strings and by the post name check.
 */

/* common English first-name nicknames (formal -> nicknames). The reverse is built below. */
const NICKNAMES = {
    abigail: ['abby'], alexander: ['alex'], alexandra: ['alex', 'sandra'], andrew: ['andy', 'drew'], anthony: ['tony'],
    barbara: ['barb'], benjamin: ['ben'], catherine: ['cathy', 'kate'], katherine: ['kathy', 'kate', 'katie'],
    kathleen: ['kathy', 'kate'], charles: ['chuck', 'charlie'], christina: ['chris', 'tina'], christine: ['chris'],
    christopher: ['chris'], cynthia: ['cindy'], daniel: ['dan', 'danny'], david: ['dave'], deborah: ['debbie', 'deb'],
    donald: ['don'], douglas: ['doug'], edward: ['ed', 'ted'], elizabeth: ['liz', 'beth', 'betsy'], frederick: ['fred'],
    gregory: ['greg'], jacob: ['jake'], james: ['jim', 'jamie'], jeffrey: ['jeff'], jennifer: ['jen', 'jenny'],
    jessica: ['jess'], john: ['jack'], jonathan: ['jon'], joseph: ['joe'], joshua: ['josh'], judith: ['judy'],
    kenneth: ['ken'], lawrence: ['larry'], leonard: ['leo', 'len'], margaret: ['maggie', 'peggy'], matthew: ['matt'],
    michael: ['mike'], nicholas: ['nick'], pamela: ['pam'], patricia: ['pat', 'patty'], patrick: ['pat'],
    peter: ['pete'], philip: ['phil'], phillip: ['phil'], rebecca: ['becky'], richard: ['rick', 'rich', 'dick'],
    robert: ['bob', 'rob', 'bobby'], ronald: ['ron'], samantha: ['sam'], samuel: ['sam'], stephen: ['steve'],
    steven: ['steve'], susan: ['sue'], suzanne: ['sue'], theodore: ['ted', 'teddy'], thomas: ['tom'],
    timothy: ['tim'], victoria: ['vicky', 'tori'], william: ['bill', 'will', 'billy'], zachary: ['zach']
};
const FORMAL = {};
for (const [formal, nicks] of Object.entries(NICKNAMES)) {
    for (const n of nicks) (FORMAL[n] ||= []).push(formal);
}

/** Other first names the same person may use: Robert -> Bob, Rob, Bobby; Bob -> Robert. */
export function otherFirstNames(first) {
    const f = String(first || '').toLowerCase();
    return [...new Set([...(NICKNAMES[f] || []), ...(FORMAL[f] || [])])];
}

const CREDENTIALS =
    /(?:,|\s)+(?:MD|M\.D\.|DO|D\.O\.|PhD|Ph\.D\.|MPH|MS|MSc|MBBS|MBA|RN|NP|PA-C|FAAN|FACS|FACP|FAAP|FAAD|FRCP|FRCPC|DNP|PharmD|JD|Jr|Sr|II|III)\.?$/i;

/** No quotes, no "Dr." in front, no MD / PhD ... at the end, single spaces. */
export function cleanName(value) {
    // "Ronald (Ron) Maurice" -> "Ronald Maurice": a bracketed nickname is not part of the written name
    let name = String(value || '').replace(/\s*[(\[][^)\]]*[)\]]\s*/g, ' ').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim();
    name = name.replace(/^(?:dr|doctor|prof|professor)\.?\s+/i, '');
    let previous = '';
    while (name && name !== previous) {
        previous = name;
        name = name.replace(CREDENTIALS, '').trim();
    }
    return name.replace(/[,\s]+$/, '');
}

const cap = (w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : '');
const key = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Every written form of the KOL's name, main form first, no duplicates:
 *   KOL_Name, First Last, First M. Last, Name 1 / 2 / 3, nickname Last (Bob Smith), formal Last (Robert Smith).
 */
export function nameForms(kol) {
    const main = cleanName(kol?.name || kol?.KOL_Name);
    const mainWords = main.split(' ').filter(Boolean);
    const first = cleanName(kol?.firstName) || mainWords[0] || '';
    const last = cleanName(kol?.lastName) || (mainWords.length > 1 ? mainWords[mainWords.length - 1] : '');
    const middle = String(kol?.middleInitial || '').replace(/\./g, '').trim();

    const out = [];
    const seen = new Set();
    const add = (s) => {
        const n = cleanName(s);
        if (n.split(' ').length < 2) return;   // a single word is not a usable name search
        const k = key(n);
        if (!k || seen.has(k)) return;
        seen.add(k);
        out.push(n);
    };
    add(main);
    if (first && last) {
        add(`${first} ${last}`);
        if (middle) add(`${first} ${middle.length === 1 ? `${middle}.` : middle} ${last}`);
    }
    for (const n of [kol?.name1, kol?.name2, kol?.name3]) add(n);
    // a nickname written in the roster in brackets: "Ronald (Ron) Bernardin" -> "Ron Bernardin"
    if (last) {
        for (const source of [kol?.name, kol?.firstName]) {
            for (const m of String(source || '').matchAll(/[(\[]([A-Za-z][A-Za-z.' -]{0,20})[)\]]/g)) add(`${m[1].trim()} ${last}`);
        }
    }
    const regular = out.length;
    if (first && last) {
        for (const other of otherFirstNames(first)) add(`${cap(other)} ${last}`);
    }
    // nicknames last: nicknameForms are the forms[regular..] part
    return { forms: out, nicknameForms: out.slice(regular), first, last };
}

/** "Cleveland Clinic Foundation, Department of ..." -> "Cleveland Clinic" (short, searchable). */
export function shortAffiliation(value) {
    let a = String(value || '').split(/[,;|/(]/)[0].replace(/\s+/g, ' ').trim();
    a = a.replace(/\b(?:foundation|incorporated|inc|llc|ltd|corp(?:oration)?|pllc|p\.?c\.?|the)\b\.?/gi, ' ').replace(/\s+/g, ' ').trim();
    if (a.split(' ').length > 6) a = a.split(' ').slice(0, 6).join(' ');
    return a.length >= 3 ? a : '';
}

/** "Rheumatology - Pediatric" -> "Rheumatology" */
export function shortSpecialty(value) {
    const s = String(value || '').split(/[,;|/(-]/)[0].replace(/\s+/g, ' ').trim();
    return s.length >= 3 ? s : '';
}
