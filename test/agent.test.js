// Offline tests: the Olostep API is mocked so the full pipeline runs without a key.
const test = require('node:test');
const assert = require('node:assert');
process.env.OLOSTEP_API_KEY = 'test';

const ok = d => ({ ok: true, status: 200, text: async () => JSON.stringify(d) });
const MAPS = {
  'Smile Dental Care': { title: 'Smile Dental Care', categoryName: 'Dental clinic', address: 'DHA Phase 5, Lahore', phone: '+92 300 1234567', website: '', totalScore: 4.8, reviewsCount: 132, placeId: 'abc' },
  'City Dentists': { title: 'City Dentists', categoryName: 'Dental clinic', address: 'DHA Phase 3, Lahore', phone: '+92 321 7654321', website: 'https://citydentists.example.com', totalScore: 4.1, reviewsCount: 12 },
  'Insta Only Dental': { title: 'Insta Only Dental', categoryName: 'Dental clinic', address: 'DHA Phase 6', website: 'https://instagram.com/instadental', totalScore: 4.5, reviewsCount: 40 },
};

function mockOlostep({ mapsFails = false } = {}) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.endsWith('/answers') && body.json_format?.businesses) {
      return ok({ result: { json_content: JSON.stringify({ businesses: Object.keys(MAPS).map(name => ({ name, address: 'DHA Lahore' })) }), sources: ['https://example.com/list'] } });
    }
    if (url.endsWith('/scrapes') && body.parser?.id === '@olostep/google-maps') {
      if (mapsFails) return { ok: false, status: 400, text: async () => '{"error":{"message":"parser error"}}' };
      const q = decodeURIComponent(body.url_to_scrape.split('/search/')[1]).replace(/\+/g, ' ');
      const hit = Object.values(MAPS).find(m => q.startsWith(m.title));
      return ok({ result: { json_content: JSON.stringify(hit || {}) } });
    }
    if (url.endsWith('/scrapes') && body.llm_extract) {
      return ok({ result: { markdown_content: 'x'.repeat(500), json_content: JSON.stringify({ summary: 'Family dental clinic in DHA', services: ['Teeth whitening', 'Braces'], has_online_booking: false, has_whatsapp_button: false, issues: ['No email address listed', 'Prices are not shown in the provided content', 'menu has no prices'], personal_hook: 'you offer evening appointments for working families' }) } });
    }
    if (url.endsWith('/answers')) {
      return ok({ result: { json_content: JSON.stringify({ summary: 'Dental clinic', services: ['Root canal'], phone: 'NOT_FOUND', email: 'NOT_FOUND', instagram: 'https://instagram.com/smiledental', facebook: 'NOT_FOUND', other_listings: [], personal_hook: 'you have been running in DHA since 2012' }), sources: ['https://example.com/a'] } });
    }
    return { ok: false, status: 500, text: async () => '{"error":{"message":"unexpected"}}' };
  };
}

const { runAgent, cleanWebsite } = require('../agent');

test('cleanWebsite drops social links', () => {
  assert.equal(cleanWebsite('instagram.com/x'), '');
  assert.equal(cleanWebsite('citydentists.example.com'), 'https://citydentists.example.com');
});

test('full pipeline: Answers list + Maps details + research + score + message', async () => {
  global.fetch = mockOlostep();
  const r = await runAgent({ category: 'dental clinics', area: 'DHA Lahore', limit: 3, senderName: 'Hamza' }, () => {});
  assert.equal(r.leads.length, 3);
  const top = r.leads[0];
  assert.equal(top.name, 'Smile Dental Care');
  assert.ok(!top.hasWebsite);
  assert.equal(top.reviews, 132, 'Maps details merged in');
  assert.ok(top.mapsUrl.includes('place_id:abc'));
  assert.ok(top.message.includes('you have been running in DHA since 2012'));
  assert.ok(top.message.includes('free sample'));
  const city = r.leads.find(l => l.name === 'City Dentists');
  assert.ok(city.hasWebsite);
  assert.deepEqual(city.issues, ['menu has no prices'], 'robotic and email issues are filtered out');
  assert.ok(!r.leads.find(l => l.name === 'Insta Only Dental').hasWebsite, 'instagram is not a website');
  for (const l of r.leads) { assert.ok(l.score >= 0 && l.score <= 100); assert.ok(l.message.endsWith('- Hamza')); }
});

test('still works when the Maps parser fails', async () => {
  global.fetch = mockOlostep({ mapsFails: true });
  const r = await runAgent({ category: 'dental clinics', area: 'DHA Lahore', limit: 3 }, () => {});
  assert.equal(r.leads.length, 3);
});
