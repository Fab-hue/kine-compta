// Importation d'un fichier d'agenda (JSON « kine-compta-agenda ») : FUSIONNE avec l'agenda existant.
// Un créneau déjà rempli n'est jamais écrasé : il est gardé et signalé.
import { creneauxSous, DERNIER, estVide, idCreneau, PAS, PREMIER, type Creneau, type Mode, type Statut } from './creneaux';

export const FORMAT_IMPORT = 'kine-compta-agenda';

export interface Conflit {
  /** rendez-vous du fichier non ajouté */
  rdv: Creneau;
  /** ce qui occupe déjà la plage (agenda existant ou autre rendez-vous du fichier) */
  occupe: Creneau[];
}

export interface PlanImport {
  aAjouter: Creneau[];
  /** déjà dans l'agenda (même heure, même patient) : rien à faire */
  identiques: Creneau[];
  conflits: Conflit[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const nom = (s?: string) => (s ?? '').trim().toLowerCase();

/** Lit et vérifie le fichier. Lève une Error au message lisible si le format n'est pas bon. */
export function lireImportAgenda(json: string): Creneau[] {
  let d: unknown;
  try {
    d = JSON.parse(json);
  } catch {
    throw new Error('ce fichier n\'est pas un JSON lisible');
  }
  const o = d as { format?: unknown; version?: unknown; creneaux?: unknown };
  if (!o || o.format !== FORMAT_IMPORT) throw new Error('ce n\'est pas un fichier d\'agenda à importer (une sauvegarde complète se restaure dans Réglages)');
  if (o.version !== 1) throw new Error('version du fichier non reconnue');
  if (!Array.isArray(o.creneaux)) throw new Error('liste de rendez-vous absente');
  const vus = new Set<string>();
  return o.creneaux.map((x: Partial<Creneau>, i: number) => {
    const ligne = `rendez-vous n° ${i + 1}`;
    if (typeof x.date !== 'string' || !DATE.test(x.date) || Number.isNaN(Date.parse(x.date))) throw new Error(`${ligne} : date invalide`);
    const { debut, fin } = x;
    if (typeof debut !== 'number' || typeof fin !== 'number' || !Number.isInteger(debut) || !Number.isInteger(fin)) throw new Error(`${ligne} : heures invalides`);
    if (debut % PAS || fin % PAS || fin <= debut) throw new Error(`${ligne} : heures hors de la grille de 30 min`);
    if (debut < PREMIER || fin > DERNIER + PAS) throw new Error(`${ligne} : hors de 8h00 – 17h30`);
    if (typeof x.patient !== 'string' || !x.patient.trim()) throw new Error(`${ligne} : nom du patient manquant`);
    const id = idCreneau(x.date, debut);
    if (vus.has(id)) throw new Error(`${ligne} : deux rendez-vous au même moment`);
    vus.add(id);
    const c: Creneau = { id, date: x.date, debut, fin, patient: x.patient.trim() };
    if (x.statut === 'paye' || x.statut === 'arecevoir') c.statut = x.statut as Statut;
    if (x.mode === 'totalite' || x.mode === 'tiers') c.mode = x.mode as Mode;
    return c;
  });
}

/** Compare le fichier à l'agenda existant. Ne modifie rien. */
export function planifierImport(importes: Creneau[], existants: Creneau[]): PlanImport {
  const plan: PlanImport = { aAjouter: [], identiques: [], conflits: [] };
  const tries = [...importes].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.debut - b.debut));
  for (const c of tries) {
    const occ = creneauxSous(existants, c.date, c.debut, c.fin).filter((e) => !estVide(e));
    const pris = plan.aAjouter.filter((a) => a.date === c.date && a.debut < c.fin && c.debut < a.fin);
    if (occ.length === 1 && occ[0].debut === c.debut && occ[0].fin === c.fin && nom(occ[0].patient) === nom(c.patient)) plan.identiques.push(c);
    else if (occ.length || pris.length) plan.conflits.push({ rdv: c, occupe: [...occ, ...pris] });
    else plan.aAjouter.push(c);
  }
  return plan;
}
