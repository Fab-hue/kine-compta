// Stockage local (IndexedDB). Rien n'est envoyé sur internet.
import { openDB, type DBSchema } from 'idb';
import type { Patient, Seance } from './calcul';
import type { Depense } from './excel';
import type { Mouvement } from './banque';
import type { Creneau, ParamsPatient } from './creneaux';

export interface Ticket extends Depense {
  photo?: Blob;
  texteOcr?: string;
}

/** Numéro de dispatch Kinéquick saisi par la kiné (envoi groupé d'attestations à une mutuelle). */
export interface Dispatch {
  /** `${numero}|${mutuelle normalisée}` : un même numéro peut exister pour plusieurs mutuelles */
  id: string;
  /** 3 chiffres, ex. "370" */
  numero: string;
  /** ex. « Solidaris », « Alliance » ; vide = n'importe quel émetteur */
  mutuelle?: string;
  /** AAAA-MM-JJ de saisie */
  ajoute: string;
  note?: string;
  /** montant attendu (écran eFact Kinéquick) */
  montant?: number;
  /** état affiché par Kinéquick */
  etat?: 'paye' | 'impaye';
  /** AAAA-MM-JJ de l'envoi (écran Kinéquick) */
  date?: string;
}

export interface Reglages {
  annee: number;
  conventionne: boolean;
  loyerMensuel: number;
  retrocession: number[];
  primeInami: { mois: number; montant: number };
  identite: { nomPrenom?: string; adresse?: string; cpCommune?: string; bce?: string };
  /** rappel quotidien à 18h (bandeau + notification si autorisée) */
  rappel?: boolean;
}

export const REGLAGES_DEFAUT: Reglages = {
  annee: 2026,
  conventionne: true,
  loyerMensuel: 350,
  retrocession: Array(12).fill(0),
  primeInami: { mois: 0, montant: 0 },
  identite: {},
  rappel: true,
};

/** Pierre tombale : élément effacé, pour que l'effacement suive au transfert vers l'autre appareil. */
export interface Tombe {
  /** `${store}|${id}` */
  cle: string;
  store: Store;
  id: string;
  /** ms, moment de l'effacement */
  modifie: number;
}

/** Tout enregistrement synchronisable porte `modifie` (ms, absent = 0). */
type M<T> = T & { modifie?: number };

interface Schema extends DBSchema {
  patients: { key: string; value: M<Patient> };
  seances: { key: string; value: M<Seance>; indexes: { patient: string } };
  tickets: { key: string; value: M<Ticket> };
  reglages: { key: string; value: Reglages };
  dispatchs: { key: string; value: M<Dispatch> };
  mouvements: { key: string; value: M<Mouvement> };
  creneaux: { key: string; value: M<Creneau> };
  profils: { key: string; value: M<ParamsPatient> };
  supprimes: { key: string; value: Tombe };
}

export type Store = 'patients' | 'seances' | 'tickets' | 'dispatchs' | 'mouvements' | 'creneaux' | 'profils';

export const idDispatch = (numero: string, mutuelle?: string) =>
  `${numero}|${(mutuelle ?? '').trim().toLowerCase()}`;

/** Appelé si la mise à niveau de la base attend qu'une ancienne version de l'app se ferme. */
const ecouteursBlocage: (() => void)[] = [];
export const surBlocage = (f: () => void) => ecouteursBlocage.push(f);

const db = openDB<Schema>('kine-compta', 6, {
  // une autre fenêtre (ancienne version de l'app) garde la base ouverte : prévenir la kiné
  blocked() {
    for (const f of ecouteursBlocage) f();
  },
  // une version plus récente de l'app veut mettre la base à niveau : la libérer et recharger
  async blocking() {
    (await db).close();
    location.reload();
  },
  upgrade(d, ancienne) {
    if (ancienne < 1) {
      d.createObjectStore('patients', { keyPath: 'id' });
      d.createObjectStore('seances', { keyPath: 'id' }).createIndex('patient', 'patientId');
      d.createObjectStore('tickets', { keyPath: 'id' });
      d.createObjectStore('reglages');
    }
    if (ancienne < 2) d.createObjectStore('mouvements', { keyPath: 'id' });
    // v3 : dispatchs indexés par id (numéro + mutuelle) au lieu du seul numéro
    if (ancienne === 2) d.deleteObjectStore('dispatchs');
    if (ancienne < 3) d.createObjectStore('dispatchs', { keyPath: 'id' });
    // v4 : agenda en créneaux de 30 min (sans nom de patient)
    if (ancienne < 4) d.createObjectStore('creneaux', { keyPath: 'id' });
    if (ancienne < 5) d.createObjectStore('profils', { keyPath: 'nom' });
    // v6 : pierres tombales (éléments effacés) pour la synchronisation entre appareils
    if (ancienne < 6) d.createObjectStore('supprimes', { keyPath: 'cle' });
  },
});

export const tous = async <S extends Store>(s: S) => (await db).getAll(s);

/** Clé d'un enregistrement (les profils sont rangés par nom, le reste par id). */
export const cleStore = (s: Store, x: { id?: string; nom?: string }) => (s === 'profils' ? x.nom : x.id) as string;

/** Écrit sans toucher à `modifie` (utilisé par la synchronisation, qui garde l'heure d'origine). */
export async function enregistrerBrut<S extends Store>(s: S, v: Schema[S]['value']) {
  const d = await db;
  await d.put(s, v);
  await d.delete('supprimes', `${s}|${cleStore(s, v as { id?: string; nom?: string })}`);
}
export const supprimerBrut = async (s: Store, id: string) => (await db).delete(s, id);
export const lireTombes = async () => (await db).getAll('supprimes');
export const supprimerTombe = async (cle: string) => (await db).delete('supprimes', cle);
export const ecrireTombe = async (t: Tombe) => (await db).put('supprimes', t);

/** Enregistre et date la modification (pour la fusion entre appareils). */
export const enregistrer = async <S extends Store>(s: S, v: Schema[S]['value']) =>
  enregistrerBrut(s, { ...v, modifie: Date.now() });

/** Supprime et laisse une pierre tombale (l'effacement suivra sur l'autre appareil). */
export async function supprimer(s: Store, id: string) {
  const d = await db;
  await d.delete(s, id);
  await d.put('supprimes', { cle: `${s}|${id}`, store: s, id, modifie: Date.now() });
}

/** Ajoute des mouvements bancaires (même id = même ligne, pas de doublon). */
export async function enregistrerMouvements(mouvements: Mouvement[]) {
  const t = Date.now();
  const tx = (await db).transaction('mouvements', 'readwrite');
  await Promise.all([...mouvements.map((m) => tx.store.put({ ...m, modifie: t })), tx.done]);
}

export async function enregistrerSeances(seances: Seance[]) {
  const t = Date.now();
  const tx = (await db).transaction('seances', 'readwrite');
  await Promise.all([...seances.map((s) => tx.store.put({ ...s, modifie: t })), tx.done]);
}

export const lireReglages = async () => ({ ...REGLAGES_DEFAUT, ...((await (await db).get('reglages', 'r')) ?? {}) });
export const ecrireReglages = async (r: Reglages) => (await db).put('reglages', r, 'r');

/** Sauvegarde complète en JSON (sans les photos) pour changer d'appareil. */
export async function exporterSauvegarde() {
  const tickets = (await tous('tickets')).map(({ photo: _p, ...t }) => t);
  return JSON.stringify({
    patients: await tous('patients'),
    seances: await tous('seances'),
    tickets,
    dispatchs: await tous('dispatchs'),
    mouvements: await tous('mouvements'),
    creneaux: await tous('creneaux'),
    profils: await tous('profils'),
    reglages: await lireReglages(),
  });
}

export async function importerSauvegarde(json: string) {
  const d = JSON.parse(json);
  for (const p of d.patients ?? []) await enregistrer('patients', p);
  await enregistrerSeances(d.seances ?? []);
  for (const t of d.tickets ?? []) await enregistrer('tickets', t);
  for (const x of d.dispatchs ?? []) await enregistrer('dispatchs', { ...x, id: x.id ?? idDispatch(x.numero, x.mutuelle) });
  await enregistrerMouvements(d.mouvements ?? []);
  for (const c of d.creneaux ?? []) await enregistrer('creneaux', c);
  for (const p of d.profils ?? []) await enregistrer('profils', p);
  if (d.reglages) await ecrireReglages(d.reglages);
}

// --- synchronisation manuelle entre appareils (voir sync.ts) ---
const STORES_SYNC = ['creneaux', 'profils', 'patients', 'seances', 'tickets', 'dispatchs', 'mouvements'] as const;

export async function lireLocalSync() {
  const donnees = {} as Record<(typeof STORES_SYNC)[number], Record<string, unknown>[]>;
  for (const s of STORES_SYNC) donnees[s] = (await tous(s)) as unknown as Record<string, unknown>[];
  const tombes = (await lireTombes()).map(({ store, id, modifie }) => ({ store, id, modifie }));
  return { donnees, tombes };
}

type PlanApplique = {
  ajouts: { store: Store; x: Record<string, unknown> }[];
  maj: { store: Store; x: Record<string, unknown>; avant?: Record<string, unknown> }[];
  effacements: { store: Store; id: string }[];
  tombes: { store: Store; id: string; modifie: number }[];
};

/** Applique un plan de fusion : conserve l'heure de modification d'origine des éléments reçus. */
export async function appliquerSync(plan: PlanApplique) {
  for (const e of plan.effacements) await supprimerBrut(e.store, e.id);
  for (const t of plan.tombes) await ecrireTombe({ cle: `${t.store}|${t.id}`, ...t });
  for (const c of [...plan.ajouts, ...plan.maj]) {
    let x = c.x;
    const avant = (c as { avant?: Record<string, unknown> }).avant;
    if (c.store === 'tickets' && avant?.photo) x = { ...x, photo: avant.photo };
    if (c.store === 'creneaux') {
      // un ancien créneau vide caché sous le nouveau bloc n'a plus lieu d'être
      const n = x as unknown as Creneau;
      for (const o of await tous('creneaux')) if (o.id !== n.id && o.date === n.date && o.debut < n.fin && n.debut < o.fin) await supprimerBrut('creneaux', o.id);
    }
    await enregistrerBrut(c.store, x as never);
  }
}
