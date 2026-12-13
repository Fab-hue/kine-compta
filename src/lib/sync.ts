// Transfert manuel d'un appareil à l'autre (fichier JSON « kine-compta-sync »).
// Fusion : on n'écrase jamais tout. Ajout de ce qui manque, la modification la plus récente gagne,
// les éléments effacés suivent grâce aux « pierres tombales ». Fonctions pures, testées sans navigateur.
import { creneauxSous, estVide, hhmm, type Creneau } from './creneaux';
import { lireImportAgenda, planifierImport, FORMAT_IMPORT } from './importAgenda';

export const FORMAT_SYNC = 'kine-compta-sync';

export const STORES_SYNC = ['creneaux', 'profils', 'patients', 'seances', 'tickets', 'dispatchs', 'mouvements'] as const;
export type StoreSync = (typeof STORES_SYNC)[number];

export const NOM_STORE: Record<StoreSync, string> = {
  creneaux: 'créneaux de l\'agenda',
  profils: 'profils patients',
  patients: 'fiches patients (séances)',
  seances: 'séances',
  tickets: 'tickets',
  dispatchs: 'dispatchs',
  mouvements: 'mouvements bancaires',
};

export type Rec = Record<string, unknown> & { modifie?: number };
export interface TombeSync { store: StoreSync; id: string; modifie: number }

export interface FichierSync {
  format: typeof FORMAT_SYNC;
  version: 1;
  appareil: string;
  /** ms */
  cree: number;
  donnees: Record<StoreSync, Rec[]>;
  supprimes: TombeSync[];
}

export const cleDe = (s: StoreSync, x: Rec): string => String(s === 'profils' ? x.nom : x.id);
const ts = (x: { modifie?: number } | undefined) => (typeof x?.modifie === 'number' ? x.modifie : 0);

/** Contenu comparable : sans `modifie`, sans photo de ticket, clés triées. */
function canon(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
  if (x && typeof x === 'object' && !(x instanceof Blob)) {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => k !== 'modifie' && k !== 'photo' && o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(x) ?? 'null';
}

export function libelle(s: StoreSync, x: Rec): string {
  const g = (k: string) => (typeof x[k] === 'string' ? (x[k] as string) : '');
  const jour = (d: string) => d.split('-').reverse().join('/');
  switch (s) {
    case 'creneaux': return `${jour(g('date'))} ${hhmm(Number(x.debut))}${g('patient') ? ` ${g('patient')}` : ''}`;
    case 'profils': return g('nom');
    case 'seances': return `séance du ${jour(g('date'))}`;
    case 'tickets': return `ticket${g('date') ? ` du ${jour(g('date'))}` : ''}${g('fournisseur') ? ` ${g('fournisseur')}` : ''}`;
    case 'mouvements': return `${jour(g('date'))} ${g('nom')}`.trim();
    case 'dispatchs': return `dispatch ${g('numero')}`;
    default: return `fiche ${g('id')}`;
  }
}

export interface Local {
  donnees: Record<StoreSync, Rec[]>;
  tombes: TombeSync[];
}

export function construireFichier(local: Local, appareil: string, cree = Date.now()): FichierSync {
  const donnees = {} as Record<StoreSync, Rec[]>;
  for (const s of STORES_SYNC) {
    donnees[s] = local.donnees[s].map((x) => {
      const { photo: _p, ...r } = x; // les photos de tickets ne voyagent pas
      return r;
    });
  }
  // une tombe n'a plus lieu d'être si l'élément a été recréé depuis
  const supprimes = local.tombes.filter((t) => {
    const v = donnees[t.store].find((x) => cleDe(t.store, x) === t.id);
    return !v || ts(v) <= t.modifie;
  });
  return { format: FORMAT_SYNC, version: 1, appareil, cree, donnees, supprimes };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Lit le fichier reçu. Lève une Error au message lisible. */
export function lireFichierSync(json: string): FichierSync {
  let o: Partial<FichierSync> & { creneaux?: unknown };
  try { o = JSON.parse(json); } catch { throw new Error('ce fichier n\'est pas lisible'); }
  if (!o || typeof o !== 'object') throw new Error('ce fichier n\'est pas lisible');
  if (o.format !== FORMAT_SYNC) throw new Error('ce n\'est pas un fichier « Envoyer vers mon autre appareil »');
  if (o.version !== 1) throw new Error('version du fichier non reconnue (mets l\'application à jour sur les deux appareils)');
  const donnees = {} as Record<StoreSync, Rec[]>;
  for (const s of STORES_SYNC) {
    const l = o.donnees?.[s] ?? [];
    if (!Array.isArray(l)) throw new Error(`liste « ${NOM_STORE[s]} » invalide`);
    for (const x of l) {
      if (!x || typeof x !== 'object') throw new Error(`élément invalide dans « ${NOM_STORE[s]} »`);
      const k = s === 'profils' ? (x as Rec).nom : (x as Rec).id;
      if (typeof k !== 'string' || !k) throw new Error(`élément sans identifiant dans « ${NOM_STORE[s]} »`);
      if (s === 'creneaux') {
        const c = x as Rec;
        if (typeof c.date !== 'string' || !DATE.test(c.date) || !Number.isInteger(c.debut) || !Number.isInteger(c.fin) || (c.fin as number) <= (c.debut as number)) throw new Error('créneau invalide dans le fichier');
      }
    }
    donnees[s] = l as Rec[];
  }
  const supprimes = (Array.isArray(o.supprimes) ? o.supprimes : []).filter(
    (t): t is TombeSync => !!t && (STORES_SYNC as readonly string[]).includes(t.store) && typeof t.id === 'string' && typeof t.modifie === 'number',
  );
  return { format: FORMAT_SYNC, version: 1, appareil: typeof o.appareil === 'string' ? o.appareil : '', cree: typeof o.cree === 'number' ? o.cree : 0, donnees, supprimes };
}

/** Ancien format « kine-compta-agenda » : converti en fichier de transfert avec les règles de l'ancien import. */
export const estAncienFormat = (json: string) => {
  try { return (JSON.parse(json) as { format?: unknown })?.format === FORMAT_IMPORT; } catch { return false; }
};

export interface Changement { store: StoreSync; x: Rec; avant?: Rec }
export interface ConflitSync { store: StoreSync; x: Rec; raison: string }
export interface Effacement { store: StoreSync; id: string; texte: string }

export interface PlanSync {
  ajouts: Changement[];
  maj: Changement[];
  effacements: Effacement[];
  /** pierres tombales à mémoriser (effacements déjà faits ici, ou à relayer) */
  tombes: TombeSync[];
  identiques: number;
  /** reçu mais plus ancien que ce que tu as : ignoré */
  plusAnciens: number;
  conflits: ConflitSync[];
}

const vide = (): PlanSync => ({ ajouts: [], maj: [], effacements: [], tombes: [], identiques: 0, plusAnciens: 0, conflits: [] });

/** Compare le fichier à ce qui est stocké ici. Ne modifie rien. */
export function planifierSync(f: FichierSync, local: Local): PlanSync {
  const plan = vide();
  const tombesLoc = new Map(local.tombes.map((t) => [`${t.store}|${t.id}`, t]));
  const courant = {} as Record<StoreSync, Map<string, Rec>>;
  for (const s of STORES_SYNC) courant[s] = new Map(local.donnees[s].map((x) => [cleDe(s, x), x]));
  // créneaux présents après application, pour détecter les chevauchements
  const apres = new Map<string, Creneau>(local.donnees.creneaux.map((x) => [cleDe('creneaux', x), x as unknown as Creneau]));

  // 1. effacements reçus
  for (const t of f.supprimes) {
    const k = `${t.store}|${t.id}`;
    const l = courant[t.store].get(t.id);
    const tl = tombesLoc.get(k);
    if (l) {
      if (ts(l) > t.modifie) { plan.plusAnciens++; continue; } // modifié ici après l'effacement : on garde
      plan.effacements.push({ store: t.store, id: t.id, texte: libelle(t.store, l) });
      plan.tombes.push(t);
      if (t.store === 'creneaux') apres.delete(t.id);
    } else if (!tl || tl.modifie < t.modifie) plan.tombes.push(t);
  }
  const effaces = new Set(plan.effacements.map((e) => `${e.store}|${e.id}`));

  // 2. éléments reçus
  for (const s of STORES_SYNC) {
    const tries = [...f.donnees[s]].sort((a, b) => (cleDe(s, a) < cleDe(s, b) ? -1 : 1));
    for (const x of tries) {
      const k = cleDe(s, x);
      const kk = `${s}|${k}`;
      const tl = tombesLoc.get(kk);
      const l = courant[s].get(k);
      if (l && !effaces.has(kk)) {
        if (canon(l) === canon(x)) { plan.identiques++; continue; }
        // créneau d'ici sans statut (ex. rendez-vous importé d'un agenda) et même plage, même patient : le fichier le complète
        if (s === 'creneaux' && complete(l, x)) {
          plan.maj.push({ store: s, x, avant: l });
          apres.set(k, x as unknown as Creneau);
          continue;
        }
        const mi = ts(x), ml = ts(l);
        if (mi === 0 && ml === 0) { plan.conflits.push({ store: s, x, raison: 'différent des deux côtés, sans date de modification : version de cet appareil gardée' }); continue; }
        if (mi === ml) { plan.conflits.push({ store: s, x, raison: 'modifié en même temps des deux côtés : version de cet appareil gardée' }); continue; }
        if (mi < ml) { plan.plusAnciens++; continue; }
        if (s === 'creneaux' && chevauche(apres, x, k)) { plan.conflits.push({ store: s, x, raison: 'chevauche un autre rendez-vous de cet appareil' }); continue; }
        plan.maj.push({ store: s, x, avant: l });
        if (s === 'creneaux') apres.set(k, x as unknown as Creneau);
        continue;
      }
      // absent ici : effacé ici ?
      if (tl && !effaces.has(kk) && tl.modifie >= ts(x)) { plan.plusAnciens++; continue; }
      if (s === 'creneaux' && chevauche(apres, x, k)) { plan.conflits.push({ store: s, x, raison: 'chevauche un autre rendez-vous de cet appareil' }); continue; }
      plan.ajouts.push({ store: s, x });
      if (s === 'creneaux') apres.set(k, x as unknown as Creneau);
    }
  }
  return plan;
}

/** Le créneau reçu `x` ajoute le statut à un créneau `l` d'ici encore vierge (même plage, même patient, rien noté). */
function complete(l: Rec, x: Rec): boolean {
  const c = l as unknown as Creneau;
  const r = x as unknown as Creneau;
  const nom = (p?: string) => (p ?? '').trim().toLowerCase();
  return !c.statut && !!r.statut && !c.commentaire?.trim() && c.debut === r.debut && c.fin === r.fin && nom(c.patient) === nom(r.patient) && !!nom(c.patient);
}

function chevauche(apres: Map<string, Creneau>, x: Rec, id: string): boolean {
  const c = x as unknown as Creneau;
  return creneauxSous([...apres.values()], c.date, c.debut, c.fin, id).some((o) => !estVide(o));
}

/** Ancien fichier d'agenda → même aperçu (règles de l'ancien import : jamais d'écrasement). */
export function planifierAncienFormat(json: string, local: Local): PlanSync {
  const p = planifierImport(lireImportAgenda(json), local.donnees.creneaux as unknown as Creneau[]);
  const plan = vide();
  plan.ajouts = p.aAjouter.map((c) => ({ store: 'creneaux' as const, x: c as unknown as Rec }));
  plan.identiques = p.identiques.length;
  plan.conflits = p.conflits.map((c) => ({ store: 'creneaux' as const, x: c.rdv as unknown as Rec, raison: 'créneau déjà rempli : le tien est gardé' }));
  return plan;
}

export const nbChangements = (p: PlanSync) => p.ajouts.length + p.maj.length + p.effacements.length;

// --- rappel « dernier envoi » (stocké sur l'appareil seulement) ---
const CLE_ENVOI = 'kc-dernier-envoi';
export const dernierEnvoi = (): number => {
  try { return Number(localStorage.getItem(CLE_ENVOI)) || 0; } catch { return 0; }
};
export const noterEnvoi = (t = Date.now()) => { try { localStorage.setItem(CLE_ENVOI, String(t)); } catch { /* ignoré */ } };

export function ilYA(t: number, now = Date.now()): string {
  if (!t) return 'jamais';
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return 'à l\'instant';
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const j = Math.round(h / 24);
  return `il y a ${j} jour${j > 1 ? 's' : ''}`;
}

export const nomFichier = (appareil: string, d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `kine-compta-${appareil}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
};

export const nomAppareil = (ua = typeof navigator === 'undefined' ? '' : navigator.userAgent) => (/Android|iPhone|iPad|Mobile/i.test(ua) ? 'gsm' : 'pc');
