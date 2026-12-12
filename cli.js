// Usage: npm run cli -- "dental clinics" "DHA Lahore" 5
const fs = require('fs');
const { runAgent } = require('./agent');
const [category, area, limit = 5] = process.argv.slice(2);
if (!category || !area) { console.log('Usage: npm run cli -- "<category>" "<area>" [limit]'); process.exit(1); }
runAgent({ category, area, limit: +limit }).then(r => {
  fs.mkdirSync('data', { recursive: true });
  const file = `data/cli-${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify(r, null, 2));
  for (const l of r.leads) console.log(`\n[${l.score}] ${l.name} ${l.hasWebsite ? '' : '(no website)'}\n  ${l.reasons.join(', ')}\n  > ${l.message}`);
  console.log(`\nSaved ${file}`);
}).catch(e => { console.error(e.message); process.exit(1); });
