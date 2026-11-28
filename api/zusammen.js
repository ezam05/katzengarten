// /api/zusammen – EINMALIG: zweites Konto von Elyna («Elyna Tests») in @elyna zusammenführen.
// Geschützt mit einem Schlüssel, im Code steht nur seine Prüfsumme. Wird nach dem Einsatz wieder gelöscht.
//   GET  ?schluessel=…&name=elyna            → Vorschau: Freundinnen ohne Benutzernamen mit ihrem Stand
//   GET  ?schluessel=…&suche=elyna           → alle Konten mit diesem Namen
//   POST { schluessel, behalten, loeschen, name } → Konten löschen, «behalten» bekommt den Benutzernamen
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
    // POST { schluessel, behalten, loeschen: [ids], name }: Konten löschen, «behalten» bekommt den Benutzernamen «name»
    const { behalten, loeschen, name } = q;
    if (req.method !== 'POST' || !istId(behalten) || !Array.isArray(loeschen) || !loeschen.every(istId) || loeschen.includes(behalten)) return antwort(res, 400, { fehler: 'falsch' });
    if (!(await befehl('GET', `stand:${behalten}`))) return antwort(res, 404, { fehler: 'behalten unbekannt' });
    for (const weg of loeschen) {
      for (const f of (await befehl('SMEMBERS', `freunde:${weg}`)) || []) await befehl('SREM', `freunde:${f}`, weg);
      for (const a of (await befehl('SMEMBERS', `gesendet:${weg}`)) || []) await befehl('SREM', `anfragen:${a}`, weg);
      for (const a of (await befehl('SMEMBERS', `anfragen:${weg}`)) || []) await befehl('SREM', `gesendet:${a}`, weg);
      const n = await befehl('GET', `namevon:${weg}`);
      if (n && (await befehl('GET', `name:${n}`)) === weg) { await befehl('DEL', `name:${n}`); await befehl('SREM', 'namen', n); }
      for (const k of ['stand', 'geheim', 'push', 'freunde', 'anfragen', 'gesendet', 'namevon', 'trinken', 'erinnert', 'geschenk']) await befehl('DEL', `${k}:${weg}`);
      await befehl('SREM', 'profile', weg);
    }
    if (name) {
      if ((await befehl('SET', `name:${name}`, behalten, 'NX', 'EX', JAHR_S)) !== 'OK' && (await befehl('GET', `name:${name}`)) !== behalten) return antwort(res, 409, { fehler: 'name vergeben' });
      await befehl('SET', `namevon:${behalten}`, name, 'EX', JAHR_S);
      await befehl('SADD', 'namen', name);
    }
    return antwort(res, 200, { ok: true, geloescht: loeschen.length, name: await befehl('GET', `namevon:${behalten}`) });
  } catch (e) {
    return antwort(res, 503, { fehler: e.message });
  }
}
