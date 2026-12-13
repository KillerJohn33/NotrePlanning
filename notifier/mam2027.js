/* Notre Planning — remplissage du planning Happy MAM janvier → juillet 2027 de Rebecca.
   Lancé à la main par .github/workflows/mam2027.yml :
   - MODE=analyse : lit ses types d'horaires et ses habitudes, n'écrit rien ;
   - MODE=remplir : crée ses journées (créneaux pro « type d'horaire », comme quand elle les
     place elle-même dans l'app). Relançable sans doublon (identifiants fixes).
   Codes de la MAM : O = ouverture, B1 / B2 = milieu (bébés 1 / bébés 2), F = fermeture.
   Rien de personnel n'est écrit dans le journal (dépôt public) : seulement des nombres et
   les noms / horaires des types. */
'use strict';

const admin = require('firebase-admin');

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const MODE = process.env.MODE === 'remplir' ? 'remplir' : 'analyse';

// Colonne « Rebecca » du planning (semaines du lundi au vendredi), lue sur la photo.
const WEEKS = [
  ['2027-01-04', 'F'], ['2027-01-11', 'B1'], ['2027-01-18', 'B2'], ['2027-01-25', 'O'],
  ['2027-02-01', 'F'], ['2027-02-08', 'B1'], ['2027-02-15', 'B2'], ['2027-02-22', 'O'],
  ['2027-03-01', 'F'], ['2027-03-08', 'B1'], ['2027-03-15', 'B2'], ['2027-03-22', 'O'],
  ['2027-03-29', 'F'], ['2027-04-05', 'B1'], ['2027-04-12', 'B2'], ['2027-04-19', 'O'],
  ['2027-04-26', 'F'], ['2027-05-03', 'B1'], ['2027-05-10', 'B2'], ['2027-05-17', 'O'],
  ['2027-05-24', 'F'], ['2027-05-31', 'B1'], ['2027-06-07', 'B2'], ['2027-06-14', 'O'],
  ['2027-06-21', 'F'], ['2027-06-28', 'B1'], ['2027-07-05', 'B2'], ['2027-07-12', 'O'],
  ['2027-07-19', 'F'], ['2027-07-26', 'B1'],
];
// Horaires indiqués sur le planning de la MAM.
const SHEET = { O: ['08:00', '16:45'], B1: ['08:30', '17:00'], B2: ['08:45', '17:30'], F: ['09:15', '17:45'] };
// Jours fériés tombant un jour de semaine sur la période (lundi de Pâques, Ascension,
// lundi de Pentecôte, 14 juillet) : pas de journée posée.
const HOLIDAYS = new Set(['2027-03-29', '2027-05-06', '2027-05-17', '2027-07-14']);
// Mêmes types par défaut que l'application (app.js › DEFAULT_SHIFTS).
const DEFAULT_SHIFTS = [
  { id: 'ouv', name: 'Ouverture', start: '08:00', end: '16:00' },
  { id: 'mil', name: 'Milieu', start: '10:00', end: '18:00' },
  { id: 'fer', name: 'Fermeture', start: '12:00', end: '20:00' },
];

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (key, hm) => { const [y, m, d] = key.split('-').map(Number); const [h, mi] = hm.split(':').map(Number); return new Date(y, m - 1, d, h, mi); };
const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Type de Rebecca correspondant à un code de la MAM.
function typeFor(code, types) {
  const by = re => types.find(t => re.test(norm(t.name)));
  const exact = by(new RegExp(`^${code.toLowerCase()}\\b|\\b${code.toLowerCase()}$`))
    || (code === 'B1' && by(/beb\w*\s*1/)) || (code === 'B2' && by(/beb\w*\s*2/));
  if (exact) return exact;
  if (code === 'O') return by(/^ouv/);
  if (code === 'F') return by(/^ferm/);
  return by(/^mil/) || by(/^jour|^journee|^inter/);
}

async function main() {
  const users = (await db.collection('users').get()).docs.map(d => ({ id: d.id, ...d.data() }));
  const matches = users.filter(u => /rebecca/.test(norm(u.display_name)) || /rebecca/.test(norm(u.work_name)));
  if (matches.length !== 1) throw new Error(`profil de Rebecca introuvable ou ambigu (${matches.length} trouvé(s))`);
  const me = matches[0];
  const types = me.shift_types?.length ? me.shift_types : DEFAULT_SHIFTS;
  console.log(`Types d'horaires ${me.shift_types?.length ? 'personnalisés' : 'par défaut (jamais modifiés)'} :`);
  for (const t of types) console.log(`  - ${t.name} : ${t.start} → ${t.end} (id ${t.id})`);

  const evs = (await db.collection('events').where('owner_id', '==', me.id).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  // Habitudes : jours placés par type, et horaires réellement saisis.
  const usage = new Map();
  for (const e of evs) {
    if (!e.import_key?.startsWith('shift:')) continue;
    const id = e.import_key.slice(6);
    const u = usage.get(id) || { n: 0, first: '9999', last: '0000', hours: new Map(), dows: new Map() };
    const s = new Date(e.start_at), en = new Date(e.end_at);
    u.n++; u.first = dayKey(s) < u.first ? dayKey(s) : u.first; u.last = dayKey(s) > u.last ? dayKey(s) : u.last;
    const h = `${hm(s)}→${hm(en)}`; u.hours.set(h, (u.hours.get(h) || 0) + 1);
    const w = s.toLocaleDateString('fr-FR', { weekday: 'short' }); u.dows.set(w, (u.dows.get(w) || 0) + 1);
    usage.set(id, u);
  }
  console.log(`Habitudes (${evs.length} événement(s) au total) :`);
  for (const [id, u] of usage) {
    const t = types.find(x => x.id === id);
    console.log(`  - ${t ? t.name : `type supprimé ${id}`} : ${u.n} jour(s) du ${u.first} au ${u.last} ; horaires ${[...u.hours].map(([h, n]) => `${h}×${n}`).join(', ')} ; jours ${[...u.dows].map(([w, n]) => `${w}×${n}`).join(' ')}`);
  }
  // Jours de la semaine habituellement travaillés (au moins 3 fois) : Rebecca ne travaille pas
  // le mercredi, par exemple ; à défaut d'habitudes, du lundi au vendredi.
  const dowCount = new Map();
  for (const e of evs) if (e.import_key?.startsWith('shift:')) { const g = new Date(e.start_at).getDay(); dowCount.set(g, (dowCount.get(g) || 0) + 1); }
  const workDays = new Set([...dowCount].filter(([, n]) => n >= 3).map(([g]) => g));
  if (!workDays.size) [1, 2, 3, 4, 5].forEach(g => workDays.add(g));
  const DOW = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  console.log(`Jours travaillés retenus : ${[...workDays].sort().map(g => DOW[g]).join(' ')}`);
  const off = evs.filter(e => e.all_day && /^(cong|vacances)/.test(norm(e.title)));

  // Correspondance des codes de la MAM.
  const map = {};
  for (const code of Object.keys(SHEET)) {
    map[code] = typeFor(code, types);
    console.log(`Code ${code} (${SHEET[code].join('–')}) → ${map[code] ? `${map[code].name} (${map[code].start}–${map[code].end})` : 'AUCUN TYPE'}`);
  }
  if (Object.values(map).some(t => !t)) throw new Error('un code de la MAM n’a pas de type correspondant');

  // Journées à créer.
  const days = [];
  let skipHol = 0, skipOff = 0, skipHas = 0;
  for (const [monday, code] of WEEKS) {
    for (let i = 0; i < 5; i++) {
      const d = at(monday, '12:00'); d.setDate(d.getDate() + i);
      const key = dayKey(d);
      if (!workDays.has(d.getDay())) continue;
      if (HOLIDAYS.has(key)) { skipHol++; continue; }
      const from = at(key, '00:00'), to = at(key, '23:59');
      const overlaps = e => new Date(e.start_at) < to && new Date(e.end_at) > from && (!e.recurrence || e.recurrence === 'none');
      if (off.some(overlaps)) { skipOff++; continue; }
      if (evs.some(e => overlaps(e) && e.import_key?.startsWith('shift:') && !e.id.startsWith('mam27_'))) { skipHas++; continue; }
      days.push({ key, code, type: map[code] });
    }
  }
  const per = days.reduce((m, x) => ((m[x.code] = (m[x.code] || 0) + 1), m), {});
  console.log(`Journées à poser : ${days.length} (${Object.entries(per).map(([c, n]) => `${c}×${n}`).join(', ')}) ; ignorées : ${skipHol} férié(s), ${skipOff} jour(s) de congé, ${skipHas} jour(s) déjà placé(s).`);
  if (MODE !== 'remplir') { console.log('Mode analyse : rien n’a été écrit.'); return; }

  let batch = db.batch(), n = 0;
  for (const { key, type } of days) {
    const start = at(key, type.start);
    let end = at(key, type.end);
    if (end <= start) end.setDate(end.getDate() + 1);
    batch.set(db.collection('events').doc(`mam27_${me.id.slice(0, 8)}_${key}`), {
      owner_id: me.id, title: type.name, notes: null, location: null,
      start_at: start.toISOString(), end_at: end.toISOString(), all_day: false, category: 'pro',
      is_private: false, recurrence: 'none', recurrence_until: null, import_key: `shift:${type.id}`,
      exdates: null, color: null, reminder: null,
      updated_at: admin.firestore.FieldValue.serverTimestamp(), updated_by: me.id,
    });
    if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); }
  }
  await batch.commit();
  console.log(`${n} journée(s) écrite(s).`);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
