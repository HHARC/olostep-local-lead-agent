// Local Lead Agent: find businesses -> research each one -> score -> write outreach.
// Every step that touches the web goes through Olostep.
const { scrape, answer } = require('./olostep');

const SITE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One sentence on what this business does and who it serves' },
    services: { type: 'array', items: { type: 'string' }, description: 'Main services or products, max 6' },
    email: { type: 'string' },
    phone: { type: 'string' },
    whatsapp: { type: 'string', description: 'WhatsApp number or wa.me link if present' },
    socials: { type: 'array', items: { type: 'string' }, description: 'Instagram/Facebook/TikTok/LinkedIn URLs' },
    has_online_booking: { type: 'boolean', description: 'Can customers book or order online on this site?' },
    has_whatsapp_button: { type: 'boolean' },
    issues: { type: 'array', items: { type: 'string' }, description: 'Up to 3 things on this website that cost the business customers, most important first, written as a visitor would notice them (e.g. "menu has no prices", "no way to book or order online", "no WhatsApp or call button on mobile", "design looks outdated", "slow or broken pages"). Do not mention missing email addresses, and never refer to "the provided content" or the scrape.' },
    personal_hook: { type: 'string', description: 'One specific, genuine detail about this business, written to the owner in second person starting with "you", with normal capitalisation for names and places, e.g. "you offer evening appointments for working families" or "you have been serving Kashmiri food in Lahore since 1947". Not generic praise.' },
  },
};

const NO_SITE_FORMAT = {
  summary: '',
  services: [],
  phone: '',
  email: '',
  instagram: '',
  facebook: '',
  other_listings: [],
  personal_hook: '',
};

function firstArrayOfObjects(obj, depth = 0) {
  if (!obj || depth > 4) return null;
  if (Array.isArray(obj) && obj.length && typeof obj[0] === 'object') return obj;
  if (typeof obj === 'object') {
    for (const v of Object.values(obj)) {
      const found = firstArrayOfObjects(v, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function normBusiness(b) {
  const pick = (...keys) => { for (const k of keys) if (b[k] !== undefined && b[k] !== null && b[k] !== '' && b[k] !== 'NOT_FOUND') return b[k]; return ''; };
  return {
    name: String(pick('title', 'name', 'business_name')).trim(),
    category: String(pick('categoryName', 'category', 'type')),
    address: String(pick('address', 'location', 'street')),
    phone: String(pick('phone', 'phoneNumber', 'phone_number')),
    website: String(pick('website', 'site')),
    rating: Number(pick('totalScore', 'rating', 'stars')) || null,
    reviews: Number(String(pick('reviewsCount', 'reviews', 'review_count')).replace(/[^\d]/g, '')) || null,
    mapsUrl: b.placeId ? `https://www.google.com/maps/place/?q=place_id:${b.placeId}` : String(pick('google_maps_url', 'placeUrl')),
    hours: Array.isArray(b.openingHours) ? b.openingHours.map(h => `${h.day} ${h.hours}`) : [],
    closed: !!(b.permanentlyClosed || b.temporarilyClosed),
  };
}

const mapsSearch = q => `https://www.google.com/maps/search/${encodeURIComponent(q).replace(/%20/g, '+')}`;

// Exact Google Maps data for one place via Olostep's Google Maps parser.
async function mapsLookup(query) {
  const r = await scrape(mapsSearch(query), { parser: '@olostep/google-maps', formats: ['json'], wait: 4000, removeCss: 'none' });
  const one = Array.isArray(r.json) ? r.json[0] : r.json;
  return one && (one.title || one.name) ? normBusiness(one) : null;
}

function sameBusiness(a, b) {
  const t = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(w => w.length > 2);
  const A = new Set(t(a)), B = t(b);
  return B.filter(w => A.has(w)).length >= Math.min(2, B.length);
}

// Step 1: find businesses. Olostep Answers researches the web for the list,
// then Olostep's Google Maps parser fills in exact phone, rating, reviews and website for each.
async function findBusinesses(category, area, limit, log) {
  log(`Asking Olostep Answers for ${category} in ${area}`);
  let list = [];
  let sources = [];
  for (let round = 0; round < 3 && list.length < limit; round++) {
    const need = limit - list.length;
    const exclude = list.length ? ` Do not include these, I already have them: ${list.map(b => b.name).join('; ')}.` : '';
    try {
      const r = await answer(
        `Find ${Math.max(need, 3)} different real, currently operating ${category} businesses located in ${area}. ` +
          `Look at Google Maps, local directories, review sites, "best ${category} in ${area}" lists and social media. ` +
          `Give each business's exact name as shown on Google Maps, street address, phone number and website (empty if they have none). ` +
          `Return as many as you can find, small businesses included.${exclude}`,
        { businesses: [{ name: '', address: '', phone: '', website: '' }] }
      );
      const got = (firstArrayOfObjects(r.json) || []).map(normBusiness).filter(b => b.name && !list.some(x => sameBusiness(x.name, b.name)));
      list.push(...got);
      sources.push(...(r.sources || []));
      log(`Round ${round + 1}: found ${got.length} new businesses (${list.length} total)`);
      if (!got.length) break;
    } catch (e) {
      log(`Answers failed (${e.message.slice(0, 100)})`);
      break;
    }
  }

  if (!list.length) {
    log('Falling back to a direct Google Maps search');
    const top = await mapsLookup(`${category} in ${area}`).catch(() => null);
    return { source: 'google-maps-parser', businesses: top ? [top] : [], sources };
  }

  list = list.slice(0, limit);
  log('Pulling exact Google Maps details for each business');
  list = await pool(list, 4, async b => {
    try {
      const m = await mapsLookup(`${b.name} ${b.address || area}`);
      if (m && sameBusiness(m.name, b.name)) {
        return { ...b, ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== '' && v !== null && !(Array.isArray(v) && !v.length))), name: m.name };
      }
    } catch {}
    return b;
  });
  return { source: 'olostep-answers+google-maps', businesses: list.filter(b => !b.closed), sources };
}

function cleanWebsite(w) {
  if (!w) return '';
  let u = w.trim();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const host = new URL(u).hostname;
    // Social profiles and directories are not a real website.
    if (/facebook\.com|instagram\.com|wa\.me|whatsapp\.com|google\.|linktr\.ee|tiktok\.com|yelp\.|foodpanda/i.test(host)) return '';
    return u;
  } catch { return ''; }
}

// Step 2: research one business.
async function research(b, area, log) {
  const site = cleanWebsite(b.website);
  if (site) {
    try {
      log(`Reading website of ${b.name}: ${site}`);
      const r = await scrape(site, { schema: SITE_SCHEMA, wait: 2500 });
      const j = r.json || {};
      const bad = /provided|scrap|content available|email/i;
      j.issues = (j.issues || []).filter(x => x && !bad.test(x)).slice(0, 3);
      if ((r.markdown || '').trim().length < 300) j.issues.unshift('website shows almost nothing when it loads, it may be broken or very slow');
      return { hasWebsite: true, website: site, ...j };
    } catch (e) {
      log(`Could not read ${site} (${e.message.slice(0, 80)}), treating as no working website`);
      return { hasWebsite: false, brokenWebsite: site, ...(await researchNoSite(b, area, log)) };
    }
  }
  return { hasWebsite: false, ...(await researchNoSite(b, area, log)) };
}

async function researchNoSite(b, area, log) {
  log(`${b.name} has no website, researching them on the web`);
  try {
    const r = await answer(
      `Research the local business "${b.name}"${b.address ? ` at ${b.address}` : ''} in ${area}. ` +
        `What services do they offer, how can customers contact them (phone, email, Instagram, Facebook), ` +
        `where else are they listed online, and one specific detail about them that stands out (a signature service, years running, who they serve). ` +
        `Write personal_hook to the owner in second person starting with "you", keeping normal capitalisation for names and places, like "you have been doing bridal makeup in Gulberg since 2015".`,
      NO_SITE_FORMAT
    );
    const j = r.json || {};
    const clean = v => (v === 'NOT_FOUND' ? '' : v);
    return {
      summary: clean(j.summary),
      services: (j.services || []).filter(s => s && s !== 'NOT_FOUND'),
      email: clean(j.email),
      phone: clean(j.phone),
      socials: [clean(j.instagram), clean(j.facebook)].filter(Boolean),
      otherListings: (j.other_listings || []).filter(s => s && s !== 'NOT_FOUND'),
      personal_hook: clean(j.personal_hook),
      issues: ['No website, so customers who search on Google cannot see services, prices or book online'],
      sources: r.sources,
    };
  } catch (e) {
    log(`Research failed for ${b.name}: ${e.message.slice(0, 80)}`);
    return { issues: ['No website found'] };
  }
}

// Step 3: score the lead (0-100) with plain reasons a salesperson can read.
function score(b, info) {
  let s = 30;
  const reasons = [];
  if (!info.hasWebsite) { s += 35; reasons.push(info.brokenWebsite ? 'Website is down or unreachable' : 'No website'); }
  else {
    const n = (info.issues || []).length;
    s += Math.min(n * 7, 25);
    if (n) reasons.push(`${n} website issue${n > 1 ? 's' : ''}`);
    if (info.has_online_booking === false) { s += 5; reasons.push('No online booking/ordering'); }
    if (info.has_whatsapp_button === false) { s += 3; reasons.push('No WhatsApp button'); }
  }
  if (b.rating && b.rating >= 4.3) { s += 8; reasons.push(`Strong rating ${b.rating}`); }
  if (b.reviews && b.reviews >= 20) { s += 7; reasons.push(`${b.reviews} reviews, active customers`); }
  if (b.phone || info.phone || info.whatsapp) { s += 5; reasons.push('Reachable by phone/WhatsApp'); }
  else { s -= 15; reasons.push('No phone found'); }
  return { score: Math.max(0, Math.min(100, Math.round(s))), reasons };
}

// Step 4: personalised outreach built only from facts Olostep found.
function writeMessage(b, info, opts) {
  const sender = opts.senderName || 'Hamza';
  const offer = opts.offer || 'I build websites for local businesses';
  let hook = (info.personal_hook || '').trim().replace(/\.$/, '');
  if (hook && !/^(you|your)\b/i.test(hook)) hook = ''; // only use hooks phrased to the owner
  hook = hook.replace(/^You\b/, 'you').replace(/^Your\b/, 'your');
  const service = (info.services || [])[0];
  const issue = (info.issues || [])[0];
  const where = `${(opts.category || 'businesses').toLowerCase()} in ${opts.area}`;
  const lines = [];
  lines.push(`Hi, is this ${b.name}?`);
  if (hook) lines.push(`Came across you while looking at ${where}, and saw that ${hook}. Really nice.`);
  else if (b.rating && b.reviews) lines.push(`Came across you on Google Maps, ${b.rating} stars from ${b.reviews} reviews is really solid.`);
  else lines.push(`Came across you while looking at ${where}.`);
  if (!info.hasWebsite) {
    lines.push(`I couldn't find a website for you${service ? `, so people searching for ${service.toLowerCase()} can't see what you offer` : ''}.`);
    lines.push(`${offer}. I can make a free sample one for you first, just so you can see how it would look. Interested?`);
  } else {
    lines.push(`I had a look at your website${issue ? ` and noticed one thing: ${issue.charAt(0).toLowerCase() + issue.slice(1).replace(/\.$/, '')}` : ''}.`);
    lines.push(`${offer}, and I could show you a quick improved version for free. Want me to send it over?`);
  }
  lines.push(`- ${sender}`);
  return lines.join(' ');
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

async function runAgent({ category, area, limit = 10, senderName, offer }, log = console.log, onLead = () => {}) {
  const started = Date.now();
  const found = await findBusinesses(category, area, Math.min(Math.max(+limit || 10, 1), 25), log);
  const leads = await pool(found.businesses, 3, async b => {
    const info = await research(b, area, log);
    const { score: sc, reasons } = score(b, info);
    const lead = {
      ...b,
      phone: b.phone || info.phone || info.whatsapp || '',
      email: info.email || '',
      website: info.website || '',
      hasWebsite: !!info.hasWebsite,
      summary: info.summary || '',
      services: info.services || [],
      socials: info.socials || [],
      issues: info.issues || [],
      hook: info.personal_hook || '',
      score: sc,
      reasons,
      message: writeMessage(b, info, { senderName, offer, area, category }),
      sources: info.sources || [],
    };
    onLead(lead);
    log(`Scored ${b.name}: ${sc}/100`);
    return lead;
  });
  leads.sort((a, b) => b.score - a.score);
  log(`Done: ${leads.length} leads in ${Math.round((Date.now() - started) / 1000)}s`);
  return { category, area, source: found.source, createdAt: new Date().toISOString(), leads };
}

module.exports = { runAgent, findBusinesses, research, score, writeMessage, cleanWebsite, normBusiness, firstArrayOfObjects };
