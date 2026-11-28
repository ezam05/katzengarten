// /api/zusammen – EINMALIG: zweites Konto von Elyna («Elyna Tests») in @elyna zusammenführen.
// Geschützt mit einem Schlüssel, im Code steht nur seine Prüfsumme. Wird nach dem Einsatz wieder gelöscht.
//   GET  ?schluessel=…&name=elyna            → Vorschau: Freundinnen ohne Benutzernamen mit ihrem Stand
//   POST { schluessel, name: 'elyna', weg }  → Katzen von «weg» als Geschenk an «name», «weg» löschen
import { createHash } from 'node:crypto';
import { befehl, istId, antwort, JAHR_S } from './_db.js';

const PRUEF = '71c3e7afe91f3edc1e3b9506f3304b872530f20a72fb63ecb51d3165e0377b9e';
const ok = (s) => typeof s === 'string' && createHash('sha256').update(s).digest('hex') === PRUEF;

export default async function handler(req, res) {
  try {
    const q = req.method === 'GET' ? req.query || {} : req.body || {};
    if (!ok(q.schluessel)) return antwort(res, 403, { fehler: 'nein' });
    if (req.method === 'GET' && q.suche) {
      // alle Konten, deren Name oder Benutzername «suche» enthält
      const ids = (await befehl('SMEMBERS', 'profile')) || [];
      const treffer = [];
      for (const id of ids) {
        const s = JSON.parse((await befehl('GET', `stand:${id}`)) || '{}');
        const b = await befehl('GET', `namevon:${id}`);
        if (!`${s.n} ${b}`.toLowerCase().includes(String(q.suche).toLowerCase())) continue;
        const fr = (await befehl('SMEMBERS', `freunde:${id}`)) || [];
        treffer.push({ id, benutzername: b, n: s.n, katze: s.k, garten: s.g?.length ?? 0, streak: s.st, aktiv: s.aktiv && new Date(s.aktiv).toISOString(), freunde: fr, push: !!(await befehl('GET', `push:${id}`)) });
      }
      return antwort(res, 200, { anzahlProfile: ids.length, treffer });
    }
    const ich = await befehl('GET', `name:${q.name}`);
    if (!ich) return antwort(res, 404, { fehler: 'name unbekannt' });
    if (req.method === 'GET') {
      const ids = (await befehl('SMEMBERS', `freunde:${ich}`)) || [];
      const liste = [];
      for (const id of ids) {
        const s = JSON.parse((await befehl('GET', `stand:${id}`)) || '{}');
        liste.push({ id, benutzername: await befehl('GET', `namevon:${id}`), n: s.n, katze: s.k, garten: s.g, streak: s.st });
      }
      const meins = JSON.parse((await befehl('GET', `stand:${ich}`)) || '{}');
      return antwort(res, 200, { ich, meinGarten: meins.g?.length ?? 0, meineKatze: meins.k, freunde: liste });
    }
    const weg = q.weg;
    if (!istId(weg) || weg === ich || !Number(await befehl('SISMEMBER', `freunde:${ich}`, weg))) return antwort(res, 400, { fehler: 'weg ist keine Freundin' });
    const s = JSON.parse((await befehl('GET', `stand:${weg}`)) || '{}');
    const katzen = (Array.isArray(s.g) ? s.g : []).slice(0, 100);
    if (s.k?.s === 'fertig' && s.k.a) katzen.push([s.k.a, s.k.n, new Date().toISOString().slice(0, 10)]); // grosse Katze, die auf den Garten wartet
    const alt = JSON.parse((await befehl('GET', `geschenk:${ich}`)) || '{"garten":[]}');
    alt.garten.push(...katzen);
    alt.von = s.n || 'deinem zweiten Konto';
    alt.nr = Date.now();
    await befehl('SET', `geschenk:${ich}`, JSON.stringify(alt), 'EX', JAHR_S);
    // zweites Konto löschen
    for (const f of (await befehl('SMEMBERS', `freunde:${weg}`)) || []) await befehl('SREM', `freunde:${f}`, weg);
    for (const a of (await befehl('SMEMBERS', `gesendet:${weg}`)) || []) await befehl('SREM', `anfragen:${a}`, weg);
    for (const a of (await befehl('SMEMBERS', `anfragen:${weg}`)) || []) await befehl('SREM', `gesendet:${a}`, weg);
    const n = await befehl('GET', `namevon:${weg}`);
    if (n) { await befehl('DEL', `name:${n}`); await befehl('SREM', 'namen', n); }
    for (const k of ['stand', 'geheim', 'push', 'freunde', 'anfragen', 'gesendet', 'namevon', 'trinken', 'erinnert']) await befehl('DEL', `${k}:${weg}`);
    await befehl('SREM', 'profile', weg);
    return antwort(res, 200, { ok: true, katzen: katzen.length, von: alt.von });
  } catch (e) {
    return antwort(res, 503, { fehler: e.message });
  }
}
