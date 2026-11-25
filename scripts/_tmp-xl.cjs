const XLSX = require('xlsx');
const wb = XLSX.readFile(process.argv[2]);
const rows = XLSX.utils.sheet_to_json(wb.Sheets['AVANCEMENT GLOBAL'], { header: 1, defval: '' });
const [codes, names, units] = rows;
const data = rows.slice(3).filter(r => r.some(v => v !== ''));
console.log('lignes de données', data.length);
const cnt = (i) => { const m = {}; for (const r of data) { const v = String(r[i]).trim(); m[v] = (m[v] || 0) + 1; } return m; };
console.log('TYPE', JSON.stringify(cnt(0)));
console.log('SECTEUR', JSON.stringify(cnt(4)));
console.log('CHEF', JSON.stringify(cnt(1)));
// section headers = columns with a name but blank unit
let section = '';
for (let i = 5; i < codes.length; i++) {
  const name = String(names[i] || '').replace(/\s+/g, ' ').trim();
  const unit = String(units[i] || '').trim();
  if (!unit && i > 18) { section = name; }
  const vals = data.map(r => r[i]).filter(v => v !== '' && v != null);
  if (!vals.length) continue;
  const nums = vals.filter(v => typeof v === 'number');
  const sum = nums.reduce((a, b) => a + b, 0);
  const types = data.filter(r => r[i] !== '' && r[i] != null).map(r => String(r[0]).trim());
  const tm = {}; types.forEach(t => tm[t] = (tm[t] || 0) + 1);
  console.log(`${i}\t${String(codes[i]).trim()}\t[${section.slice(0,40)}]\t${name.slice(0, 90)}\t${unit}\tn=${vals.length}\tsum=${Math.round(sum*100)/100}\t${JSON.stringify(tm)}\tex=${JSON.stringify(vals.slice(0,3))}`);
}
const tot = rows.filter(r => /TOTAL|Prix/i.test(String(r[1])));
for (const r of tot) console.log('\n', r[1], JSON.stringify([5,6,7,8,121,128,140,159,168,169,170,171,173,184,186,187,188,200].map(i => [String(codes[i]).trim(), r[i]])));
console.log('codes sample', data.slice(0, 40).map(r => `${r[3]}|${r[5]}|${r[17]}|${r[18]}`).join('  '));
const unused = []; for (let i = 19; i < 77; i++) if (data.some(r => r[i] !== '' && r[i] != null)) unused.push(i); console.log('GC utilisés', unused);
