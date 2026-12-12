// Thin wrapper around the Olostep REST API (https://docs.olostep.com)
const BASE = 'https://api.olostep.com/v1';

function key() {
  const k = process.env.OLOSTEP_API_KEY;
  if (!k) throw new Error('OLOSTEP_API_KEY is missing. Add it to .env');
  return k;
}

async function call(path, body, { retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BASE + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (res.ok) return data;
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < retries) {
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const msg = data?.error?.message || data?.detail || data?.message || text.slice(0, 300);
    throw new Error(`Olostep ${path} ${res.status}: ${msg}`);
  }
}

function parseJson(s) {
  if (!s) return null;
  if (typeof s === 'object') return s;
  try { return JSON.parse(s); } catch { return null; }
}

// Scrape one URL. Optionally ask Olostep's LLM to extract structured data with a JSON schema.
async function scrape(url, { schema, prompt, parser, formats, wait, removeCss } = {}) {
  const body = { url_to_scrape: url, formats: formats || (schema || prompt || parser ? ['json', 'markdown'] : ['markdown']) };
  if (schema) body.llm_extract = { schema };
  else if (prompt) body.llm_extract = { prompt };
  if (parser) body.parser = { id: parser };
  if (wait) body.wait_before_scraping = wait;
  if (removeCss) body.remove_css_selectors = removeCss;
  const data = await call('/scrapes', body);
  const r = data.result || {};
  return {
    json: parseJson(r.json_content) || parseJson(r.llm_extract),
    markdown: r.markdown_content || '',
    title: r.page_metadata?.title,
    credits: data.credits_consumed,
  };
}

// Web research with an AI answer + sources, returned as structured JSON.
async function answer(task, jsonFormat) {
  const body = { task };
  if (jsonFormat) body.json_format = jsonFormat;
  const data = await call('/answers', body);
  const r = data.result || {};
  return { json: parseJson(r.json_content) ?? r, sources: r.sources || [], credits: data.credits_consumed };
}

// Plain web search: returns [{url,title,description}]
async function search(query, limit = 8) {
  const data = await call('/searches', { query, limit });
  return data.result?.links || [];
}

module.exports = { scrape, answer, search, parseJson };
