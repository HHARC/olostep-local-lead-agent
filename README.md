# Leadsmith: Local Lead Agent

An AI agent that finds local businesses, researches each one, decides how much they need help online, and writes an outreach message about that specific business. Built for the **Agents at Work** hackathon with **[Olostep](https://www.olostep.com)** at the core.

> Type `dental clinics` + `DHA Lahore`. Get a ranked list of clinics with their contacts, services, what is weak or missing on their website, and a ready-to-send WhatsApp message for each one.

It covers three of the hackathon problems in one flow: **#4 Business Finder**, **#8 Lead Finder** and **#3 Personalized Outreach**.

## Why

I build websites for local businesses. Finding them used to mean scrolling Google Maps, opening every listing, checking if they have a website, reading it, and then writing a message by hand. That is 10 to 15 minutes per business. This agent does the whole loop in about a minute for six businesses, and every message is based on facts it actually found.

## How it works

```
category + area
      │
      ▼
1. FIND      Olostep Answers (web research, JSON + sources), repeated until it has enough
      │      business names and addresses
      ▼
2. VERIFY    Olostep Scrape + Google Maps parser, one call per business
      │      exact phone, rating, review count, website, opening hours, Maps link
      ▼
3. RESEARCH  has a website?  ── yes ──▶ Olostep Scrape + llm_extract (JSON schema)
      │                      ── no  ──▶ Olostep Answers (web research + sources)
      │      services, email, socials, booking/WhatsApp, issues, personal hook
      ▼
4. SCORE     no website, website issues, rating, reviews, reachable  ──▶ 0-100 + reasons
      ▼
5. WRITE     message built only from what Olostep found
      ▼
   searchable table · copy · open in WhatsApp · CSV export
```

## How Olostep is used

Every step that touches the web is an Olostep call. There is no other AI provider, so one key runs the whole agent.

| Step | Olostep endpoint | What it does here |
|------|------------------|-------------------|
| Find businesses | `POST /v1/answers` with `json_format` | Researches Google Maps, directories, "best of" lists and socials, and returns a JSON list of real businesses with sources. Asked again (excluding ones already found) until the requested number is reached |
| Verify each business | `POST /v1/scrapes` with `parser: { id: "@olostep/google-maps" }` on a Maps search for that business | Exact phone, rating, review count, website, opening hours and place ID. Closed businesses are dropped |
| Read a business website | `POST /v1/scrapes` with `formats: ["json"]` and `llm_extract.schema` | Extracts services, email, phone, WhatsApp, socials, whether online booking exists, concrete issues, and a personal detail about the business |
| Research a business with no website | `POST /v1/answers` with `json_format` | Finds their services, contacts, Instagram/Facebook and other listings, with source links shown in the UI |

The code that talks to Olostep is in [`olostep.js`](olostep.js) (about 60 lines, plain `fetch`, retries on 429/5xx). The agent logic is in [`agent.js`](agent.js).

The website-extraction schema asks Olostep's LLM for things a salesperson actually needs:

```js
issues:        'Concrete things that are weak or missing on this website for getting customers ...'
personal_hook: 'One specific, genuine detail about this business, written to the owner in second person ...'
has_online_booking, has_whatsapp_button, services, email, phone, whatsapp, socials
```

Unverified fields come back from Olostep Answers as `NOT_FOUND`. The agent drops them, so messages never invent facts.

## Run it

Requires Node.js 22 or newer. No npm dependencies.

```bash
git clone <this repo>
cd olostep-local-lead-agent
cp .env.example .env        # paste your Olostep API key
npm start                   # http://localhost:3000
```

Command line:

```bash
npm run cli -- "dental clinics" "DHA Lahore" 5
```

Tests (offline, Olostep is mocked):

```bash
npm test
```

## Example output

A real run for `dental clinics` in `DHA, Lahore` (6 leads in 65 seconds) flagged one clinic whose opening hours contradict each other on two pages of their site, and another whose before/after section still has placeholder text. Each became the opening line of that clinic's message.

## Lead score

| Signal | Points |
|--------|--------|
| No website, or website down | +35 |
| Each website issue found (max 25) | +7 |
| No online booking / no WhatsApp button | +5 / +3 |
| Rating 4.3 or higher | +8 |
| 20+ reviews (active customers) | +7 |
| Phone or WhatsApp found | +5 (−15 if none) |

High score means a real, busy business that is losing customers online, which is the best lead for a web developer.

## Files

```
olostep.js       Olostep API client (scrape, answer, search)
agent.js         find → research → score → write
server.js        zero-dependency web server + jobs API + CSV export
public/          single-page UI
cli.js           command-line runner
test/            offline tests with a mocked Olostep API
```

## Ideas for next steps

- Run daily with Olostep Schedules and alert on new businesses in an area
- Use Olostep Batches to research 100+ businesses at once
- Send the messages from a WhatsApp Business number with one click

Built by [Hamza Abdul Rauf](https://hamzaabdulrauf.dev).
