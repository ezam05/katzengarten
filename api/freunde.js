// /api/freunde – Benutzernamen und Freundinnen.
// Jede Person hat einen eindeutigen Benutzernamen (z. B. «lena»). Freundinnen verbinden sich über den Namen:
// eine schickt eine Anfrage, die andere nimmt sie an. Erst dann sehen sie sich.
//   GET  ?id=<öffentliche Nummer>                       → Freundinnen dieser Person
//   GET  ?frei=<name>                                  → ist der Name frei? (sonst ein Vorschlag)
//   POST { id, geheim, aktion: 'name', name }          → eigenen Benutzernamen setzen oder ändern
//   POST { id, geheim, aktion: 'liste' }               → meine Freundinnen, Anfragen an mich, alle anderen Benutzernamen
//   POST { id, geheim, aktion: 'anfragen', an }        → Anfrage an Benutzernamen «an»
//   POST { id, geheim, aktion: 'annehmen', von }       → Anfrage von Nummer «von» annehmen
//   POST { id, geheim, aktion: 'ablehnen', von }       → Anfrage ablehnen
//   POST { id, geheim, aktion: 'zurueckziehen', an }   → eigene Anfrage an Benutzernamen «an» zurückziehen
//   POST { id, geheim, aktion: 'trennen', mit }        → Freundschaft beenden (beide Seiten)
// Pro Person nur: öffentliche Kennung, Name, Katzenart, Stufe, heute getrunken, zuletzt aktiv, Mitteilungen an/aus.
// Nie die geheime Nummer, nie den ganzen Stand.
import { befehl, istId, pruefeGeheim, antwort, JAHR_S, hash } from './_db.js';
import { aboListe, anAlle } from './push.js';
import { artNachId, milchBisGross } from '../js/arten.js';
import { stufeFuerMilch, tagesSchluessel } from '../js/regeln.js';

const HOECHSTENS = 100;
// Einmalige Übernahme (Wunsch Elyna 2026-11-28): Wer einen dieser Namen als Nächste auf einem neuen Gerät wählt,
// bekommt das bestehende Konto (z. B. Annik auf ihrem neuen Handy). Danach gilt wieder «vergeben».
// shortcut: Liste im Code, für weitere Fälle neu veröffentlichen
const UEBERNAHME = ['annik'];

// Benutzername: 2–20 Buchstaben, Zahlen, _ oder . — klein geschrieben, damit «Lena» und «lena» derselbe Name sind
export function normName(roh) {
  const n = String(roh ?? '').normalize('NFC').trim().replace(/^@/, '').toLowerCase();
  return /^[\p{L}\p{N}_.]{2,20}$/u.test(n) ? n : null;
}

async function vorschlag(name) {
  for (let i = 2; i < 100; i++) {
    const probe = `${name.slice(0, 18)}${i}`;
    if (!(await befehl('GET', `name:${probe}`))) return probe;
  }
  return null;
}

// Namen mehrerer Personen: der registrierte Benutzername, sonst (alte Konten) der Name aus ihrem Stand
async function namen(ids) {
  if (!ids.length) return [];
  const [reg, staende] = await Promise.all([
    befehl('MGET', ...ids.map((i) => `namevon:${i}`)),
    befehl('MGET', ...ids.map((i) => `stand:${i}`)),
  ]);
  return ids.map((_, n) => {
    if (reg[n]) return reg[n];
    try { return String(JSON.parse(staende[n]).n ?? '').replace(/[<>&"'`]/g, '').trim().slice(0, 20); } catch { return ''; }
  });
}

async function liste(id) {
  const ids = ((await befehl('SMEMBERS', `freunde:${id}`)) || []).slice(0, HOECHSTENS);
  if (!ids.length) return [];
  const [staende, abos, nam] = await Promise.all([
    befehl('MGET', ...ids.map((i) => `stand:${i}`)),
    befehl('MGET', ...ids.map((i) => `push:${i}`)),
    namen(ids),
  ]);
  const heute = tagesSchluessel(Date.now());
  const freunde = [];
  staende.forEach((text, n) => {
    if (!text || !nam[n]) return; // ohne Stand oder Namen nicht zeigen
    let s;
    try { s = JSON.parse(text); } catch { return; }
    const art = artNachId(s.k?.a);
    const t = Number(s.t) || 0;
    freunde.push({
      id: ids[n],
      name: nam[n],
      art: art.id,
      stufe: stufeFuerMilch(Number(s.k?.m) || 0, milchBisGross(art)),
      heuteMl: t && tagesSchluessel(t) === heute ? Math.min(20000, Math.max(0, Number(s.h) || 0)) : 0,
      aktiv: Number(s.aktiv) || t,
      mitteilungen: !!abos[n],
    });
  });
  freunde.sort((a, b) => b.aktiv - a.aktiv);
  return freunde;
}

async function befreunden(a, b) {
  await befehl('SADD', `freunde:${a}`, b);
  await befehl('SADD', `freunde:${b}`, a);
  await befehl('EXPIRE', `freunde:${a}`, JAHR_S);
  await befehl('EXPIRE', `freunde:${b}`, JAHR_S);
  await befehl('SREM', `anfragen:${a}`, b);
  await befehl('SREM', `anfragen:${b}`, a);
  await befehl('SREM', `gesendet:${a}`, b);
  await befehl('SREM', `gesendet:${b}`, a);
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      if (req.query?.frei !== undefined) {
        const n = normName(req.query.frei);
        if (!n) return antwort(res, 200, { frei: false, ungueltig: true });
        const besitzer = await befehl('GET', `name:${n}`);
        return antwort(res, 200, besitzer ? { frei: false, name: n, vorschlag: await vorschlag(n) } : { frei: true, name: n });
      }
      const id = req.query?.id;
      if (!istId(id)) return antwort(res, 200, { freunde: [] });
      return antwort(res, 200, { freunde: await liste(id) });
    }
    if (req.method !== 'POST') return antwort(res, 405, { fehler: 'nur GET oder POST' });
    const { id, geheim, aktion } = req.body || {};
    // Name setzen darf auch, wer noch nie gespeichert hat (erster Start): legt die geheime Nummer an
    if (!(await pruefeGeheim(id, geheim, aktion === 'name'))) return antwort(res, 403, { fehler: 'falsche Nummer' });

    if (aktion === 'name') {
      const n = normName(req.body.name);
      if (!n) return antwort(res, 400, { fehler: 'ungültig' });
      const alt = await befehl('GET', `namevon:${id}`);
      if (alt === n) return antwort(res, 200, { ok: true, name: n });
      if ((await befehl('SET', `name:${n}`, id, 'NX', 'EX', JAHR_S)) !== 'OK') {
        // nur ein ganz neues Konto (noch ohne Namen) darf übernehmen, und nur einmal
        if (!alt && UEBERNAHME.includes(n) && (await befehl('SET', `uebernommen:${n}`, id, 'NX', 'EX', JAHR_S)) === 'OK') {
          const besitzer = await befehl('GET', `name:${n}`);
          await befehl('SET', `geheim:${besitzer}`, hash(geheim), 'EX', JAHR_S); // ab jetzt gilt die geheime Nummer des neuen Geräts
          for (const k of ['geheim', 'stand']) await befehl('DEL', `${k}:${id}`); // das leere neue Konto wieder weg
          await befehl('SREM', 'profile', id);
          const stand = await befehl('GET', `stand:${besitzer}`);
          return antwort(res, 200, { ok: true, name: n, uebernommen: { id: besitzer, stand: stand ? JSON.parse(stand) : null } });
        }
        return antwort(res, 409, { fehler: 'vergeben', vorschlag: await vorschlag(n) });
      }
      if (alt && (await befehl('GET', `name:${alt}`)) === id) await befehl('DEL', `name:${alt}`); // alten Namen freigeben
      await befehl('SET', `namevon:${id}`, n, 'EX', JAHR_S);
      await befehl('SADD', 'namen', n);
      if (alt) await befehl('SREM', 'namen', alt);
      return antwort(res, 200, { ok: true, name: n });
    }

    if (aktion === 'liste') {
      const vonIds = ((await befehl('SMEMBERS', `anfragen:${id}`)) || []).slice(0, HOECHSTENS);
      const anIds = ((await befehl('SMEMBERS', `gesendet:${id}`)) || []).slice(0, HOECHSTENS);
      const [nam, freunde, ich, alle, anNamen] = await Promise.all([
        namen(vonIds), liste(id), befehl('GET', `namevon:${id}`), befehl('SMEMBERS', 'namen'), namen(anIds),
      ]);
      if (ich) await befehl('SADD', 'namen', ich); // Namen von vor dieser Liste nachtragen
      // Alle Benutzernamen zum Finden, ohne mich und ohne bestehende Freundinnen
      const weg = new Set([ich, ...freunde.map((f) => f.name)]);
      // shortcut: ganze Liste bis 1000 Namen, bei mehr Nutzerinnen serverseitig nach Anfangsbuchstaben suchen
      const andere = (alle || []).filter((x) => !weg.has(x)).sort().slice(0, 1000);
      return antwort(res, 200, {
        freunde,
        anfragen: vonIds.map((v, n) => ({ id: v, name: nam[n] })).filter((a) => a.name),
        namen: andere,
        gesendet: anNamen.filter(Boolean),
        ich, // mein Benutzername laut Server (z. B. nach dem Zusammenführen von Konten)
      });
    }

    if (aktion === 'anfragen') {
      const n = normName(req.body.an);
      const an = n && (await befehl('GET', `name:${n}`));
      if (!an) return antwort(res, 404, { fehler: 'unbekannt' });
      if (an === id) return antwort(res, 400, { fehler: 'selbst' });
      if (Number(await befehl('SISMEMBER', `freunde:${id}`, an))) return antwort(res, 200, { ok: true, schon: true, name: n });
      // hat sie mich schon angefragt? Dann gleich befreundet
      if (Number(await befehl('SISMEMBER', `anfragen:${id}`, an))) {
        await befreunden(id, an);
        return antwort(res, 200, { ok: true, befreundet: true, name: n });
      }
      await befehl('SADD', `anfragen:${an}`, id);
      await befehl('EXPIRE', `anfragen:${an}`, JAHR_S);
      await befehl('SADD', `gesendet:${id}`, an);
      await befehl('EXPIRE', `gesendet:${id}`, JAHR_S);
      // Mitteilung an sie (falls eingeschaltet); ohne Mitteilung sieht sie die Anfrage beim nächsten Öffnen
      const [ich] = await namen([id]);
      const liste = aboListe(await befehl('GET', `push:${an}`));
      if (liste.length && ich) {
        await anAlle(an, liste, JSON.stringify({ titel: 'Neue Freundin? 🐾', text: `@${ich} möchte deine Freundin sein.`, tag: 'anfrage' }), 24 * 60 * 60).catch(() => {});
      }
      return antwort(res, 200, { ok: true, angefragt: true, name: n });
    }

    if (aktion === 'annehmen' || aktion === 'ablehnen') {
      const von = req.body.von;
      if (!istId(von) || !Number(await befehl('SISMEMBER', `anfragen:${id}`, von))) return antwort(res, 404, { fehler: 'keine Anfrage' });
      if (aktion === 'annehmen') await befreunden(id, von);
      else { await befehl('SREM', `anfragen:${id}`, von); await befehl('SREM', `gesendet:${von}`, id); }
      return antwort(res, 200, { ok: true });
    }

    if (aktion === 'zurueckziehen') {
      const n = normName(req.body.an);
      const an = n && (await befehl('GET', `name:${n}`));
      if (!an) return antwort(res, 404, { fehler: 'unbekannt' });
      await befehl('SREM', `anfragen:${an}`, id);
      await befehl('SREM', `gesendet:${id}`, an);
      return antwort(res, 200, { ok: true, name: n });
    }

    if (aktion === 'trennen') {
      const mit = req.body.mit;
      if (!istId(mit) || mit === id) return antwort(res, 400, { fehler: 'mit fehlt' });
      await befehl('SREM', `freunde:${id}`, mit);
      await befehl('SREM', `freunde:${mit}`, id);
      return antwort(res, 200, { ok: true });
    }
    return antwort(res, 400, { fehler: 'unbekannte aktion' });
  } catch (e) {
    return antwort(res, 503, { fehler: e.message });
  }
}
