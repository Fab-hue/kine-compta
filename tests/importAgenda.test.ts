import { describe, expect, it } from 'vitest';
import type { Creneau } from '../src/lib/creneaux';
import { lireImportAgenda, planifierImport } from '../src/lib/importAgenda';

const c = (date: string, debut: number, fin: number, ch: Partial<Creneau> = {}): Creneau => ({
  id: `${date}|${String(Math.floor(debut / 60)).padStart(2, '0')}:${String(debut % 60).padStart(2, '0')}`, date, debut, fin, ...ch,
});
const fichier = (creneaux: unknown[], extra = {}) => JSON.stringify({ format: 'kine-compta-agenda', version: 1, creneaux, ...extra });
const rdv = (date: string, debut: number, fin: number, patient = 'TEST Alice') => ({ date, debut, fin, patient });

describe('lireImportAgenda', () => {
  it('accepte un fichier valide et recalcule l\'id', () => {
    const l = lireImportAgenda(fichier([rdv('2026-08-17', 510, 540), { ...rdv('2026-08-19', 600, 660), statut: 'paye', mode: 'tiers', inconnu: 1 }]));
    expect(l).toHaveLength(2);
    expect(l[0].id).toBe('2026-08-17|08:30');
    expect(l[1]).toMatchObject({ statut: 'paye', mode: 'tiers', fin: 660 });
    expect(l[1]).not.toHaveProperty('inconnu');
  });
  it('refuse ce qui n\'est pas un fichier d\'agenda', () => {
    expect(() => lireImportAgenda('pas du json')).toThrow(/JSON/);
    expect(() => lireImportAgenda(JSON.stringify({ patients: [], creneaux: [] }))).toThrow(/agenda/);
    expect(() => lireImportAgenda(fichier([], { version: 2 }))).toThrow(/version/);
  });
  it('refuse les rendez-vous hors grille, sans nom ou en double', () => {
    expect(() => lireImportAgenda(fichier([rdv('2026-08-17', 500, 530)]))).toThrow(/grille/);
    expect(() => lireImportAgenda(fichier([rdv('2026-08-17', 1080, 1110)]))).toThrow(/17h30/);
    expect(() => lireImportAgenda(fichier([rdv('2026-08-17', 540, 570, ' ')]))).toThrow(/nom/);
    expect(() => lireImportAgenda(fichier([rdv('2026-08-17', 540, 570), rdv('2026-08-17', 540, 570, 'AUTRE Bob')]))).toThrow(/même moment/);
    expect(() => lireImportAgenda(fichier([rdv('2026-13-40', 540, 570)]))).toThrow(/date/);
  });
});

describe('planifierImport', () => {
  const importes = lireImportAgenda(fichier([rdv('2026-08-17', 540, 570), rdv('2026-08-17', 570, 630, 'TEST Bob'), rdv('2026-08-18', 540, 570)]));

  it('agenda vide : tout est ajouté', () => {
    const p = planifierImport(importes, []);
    expect(p.aAjouter).toHaveLength(3);
    expect(p.conflits).toHaveLength(0);
  });
  it('un créneau déjà rempli est gardé et signalé, jamais écrasé', () => {
    const existant = c('2026-08-17', 540, 570, { patient: 'AUTRE Zoé', statut: 'paye' });
    const caché = c('2026-08-17', 600, 630, { statut: 'arecevoir' }); // recouvert par le bloc de 60 min
    const p = planifierImport(importes, [existant, caché]);
    expect(p.aAjouter.map((x) => x.id)).toEqual(['2026-08-18|09:00']);
    expect(p.conflits.map((x) => x.rdv.id)).toEqual(['2026-08-17|09:00', '2026-08-17|09:30']);
  });
  it('même heure et même patient : ignoré sans bruit (réimport)', () => {
    const p = planifierImport(importes, [c('2026-08-17', 540, 570, { patient: 'test alice', statut: 'paye' })]);
    expect(p.identiques).toHaveLength(1);
    expect(p.aAjouter).toHaveLength(2);
    expect(p.conflits).toHaveLength(0);
  });
  it('un créneau vide enregistré n\'est pas un conflit', () => {
    const p = planifierImport(importes, [c('2026-08-17', 540, 570)]);
    expect(p.aAjouter).toHaveLength(3);
  });
});
