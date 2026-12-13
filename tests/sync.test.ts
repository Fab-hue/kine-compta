import { describe, expect, it } from 'vitest';
import { totauxCreneauxParMois, type Creneau } from '../src/lib/creneaux';
import { construireFichier, estAncienFormat, ilYA, lireFichierSync, nomAppareil, nomFichier, planifierAncienFormat, planifierSync, type Local, type Rec } from '../src/lib/sync';

const vide = (): Local => ({ donnees: { creneaux: [], profils: [], patients: [], seances: [], tickets: [], dispatchs: [], mouvements: [] }, tombes: [] });
const cr = (date: string, debut: number, fin: number, ch: Rec = {}): Rec => ({ id: `${date}|${String(Math.floor(debut / 60)).padStart(2, '0')}:${String(debut % 60).padStart(2, '0')}`, date, debut, fin, patient: 'TEST Alice', ...ch });
const envoi = (l: Local) => lireFichierSync(JSON.stringify(construireFichier(l, 'pc', 1)));

describe('fusion entre appareils', () => {
  it('ajoute ce qui manque, ignore les identiques', () => {
    const a = vide(); a.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 5 }), cr('2026-08-18', 540, 570, { modifie: 5 })];
    const b = vide(); b.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 9 })];
    const p = planifierSync(envoi(a), b);
    expect(p.ajouts).toHaveLength(1);
    expect(p.identiques).toBe(1);
    expect(p.conflits).toHaveLength(0);
  });
  it('la modification la plus récente gagne', () => {
    const a = vide(); a.donnees.creneaux = [cr('2026-08-17', 540, 570, { statut: 'paye', modifie: 20 })];
    const b = vide(); b.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 10 })];
    expect(planifierSync(envoi(a), b).maj).toHaveLength(1);
    expect(planifierSync(envoi(b), a).plusAnciens).toBe(1);
  });
  it('sans date des deux côtés et contenu différent : version locale gardée, listée', () => {
    const a = vide(); a.donnees.creneaux = [cr('2026-08-17', 540, 570, { statut: 'paye' })];
    const b = vide(); b.donnees.creneaux = [cr('2026-08-17', 540, 570, { statut: 'arecevoir' })];
    const p = planifierSync(envoi(a), b);
    expect(p.conflits).toHaveLength(1);
    expect(p.maj).toHaveLength(0);
  });
  it('un effacement suit, sauf si modifié après ici', () => {
    const c = cr('2026-08-17', 540, 570, { modifie: 10 });
    const a = vide(); a.tombes = [{ store: 'creneaux', id: c.id as string, modifie: 30 }];
    const b = vide(); b.donnees.creneaux = [c];
    const p = planifierSync(envoi(a), b);
    expect(p.effacements).toHaveLength(1);
    // modifié ici après l'effacement : on garde
    b.donnees.creneaux = [{ ...c, modifie: 50 }];
    expect(planifierSync(envoi(a), b).effacements).toHaveLength(0);
    // élément ancien reçu alors qu'il a été effacé ici : pas ressuscité
    expect(planifierSync(envoi(b), a).ajouts).toHaveLength(1); // modifie 50 > tombe 30 : recréé plus tard, il revient
    b.donnees.creneaux = [c];
    const q = planifierSync(envoi(b), a);
    expect(q.ajouts).toHaveLength(0);
    expect(q.plusAnciens).toBe(1);
  });
  it('un chevauchement de créneaux est un conflit, pas un ajout', () => {
    const a = vide(); a.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 5 })];
    const b = vide(); b.donnees.creneaux = [cr('2026-08-17', 510, 570, { modifie: 5, patient: 'TEST Bob' })];
    const p = planifierSync(envoi(a), b);
    expect(p.ajouts).toHaveLength(0);
    expect(p.conflits).toHaveLength(1);
  });
  it('un créneau local sans statut est complété par le fichier, jamais un créneau déjà noté', () => {
    const ici = vide(); ici.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 900 })];
    const recu = vide(); recu.donnees.creneaux = [cr('2026-08-17', 540, 570, { statut: 'paye', mode: 'tiers', modifie: 1 })];
    expect(planifierSync(envoi(recu), ici).maj).toHaveLength(1);
    // déjà noté ici (même plus ancien côté fichier) : gardé
    ici.donnees.creneaux = [cr('2026-08-17', 540, 570, { statut: 'arecevoir', modifie: 900 })];
    const p = planifierSync(envoi(recu), ici);
    expect(p.maj).toHaveLength(0);
    expect(p.plusAnciens).toBe(1);
    // autre patient ou commentaire ici : pas de complément
    ici.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 900, patient: 'TEST Bob' })];
    expect(planifierSync(envoi(recu), ici).maj).toHaveLength(0);
    ici.donnees.creneaux = [cr('2026-08-17', 540, 570, { modifie: 900, commentaire: 'note' })];
    expect(planifierSync(envoi(recu), ici).maj).toHaveLength(0);
  });
  it('totaux : séance courante 31,64, domicile 36, bilan +7,38', () => {
    const base = { statut: 'paye' as const, mode: 'tiers' as const, pathologie: 'courant' as const };
    const mk = (id: string, x: Partial<Creneau> = {}): Creneau => ({ id: `2026-03-${id}`, date: `2026-03-${id.slice(0, 2)}`, debut: 480, fin: 510, ...base, ...x });
    const cs = [mk('02|08:00'), mk('03|08:00', { domicile: true }), mk('04|08:00', { supplements: ['bilan'] })];
    const m = totauxCreneauxParMois(cs, 2026)[2];
    expect(m.nbSeances).toBe(3);
    expect(m.virements).toBeCloseTo(31.64 + 36 + 31.64 + 7.38, 2);
  });
  it('profils par nom, photos de tickets exclues', () => {
    const a = vide(); a.donnees.profils = [{ nom: 'TEST Alice', bim: true, modifie: 3 }]; a.donnees.tickets = [{ id: 't', photo: new Blob(['x']), montant: 3, modifie: 1 }];
    const f = envoi(a);
    expect(f.donnees.tickets[0]).not.toHaveProperty('photo');
    expect(planifierSync(f, vide()).ajouts).toHaveLength(2);
  });
  it('refuse un mauvais fichier', () => {
    expect(() => lireFichierSync('nope')).toThrow();
    expect(() => lireFichierSync('{"format":"autre"}')).toThrow(/Envoyer/);
  });
  it('accepte l\'ancien format d\'agenda', () => {
    const j = JSON.stringify({ format: 'kine-compta-agenda', version: 1, creneaux: [{ date: '2026-08-17', debut: 540, fin: 570, patient: 'TEST Alice' }] });
    expect(estAncienFormat(j)).toBe(true);
    expect(planifierAncienFormat(j, vide()).ajouts).toHaveLength(1);
  });
  it('utilitaires', () => {
    expect(ilYA(0)).toBe('jamais');
    expect(ilYA(1000, 1000 + 3 * 3600000)).toBe('il y a 3 h');
    expect(nomFichier('gsm', new Date(2026, 11, 13, 9, 5))).toBe('kine-compta-gsm-2026-12-13-0905.json');
    expect(nomAppareil('Mozilla/5.0 (Linux; Android 14)')).toBe('gsm');
    expect(nomAppareil('Windows NT 10')).toBe('pc');
  });
});
