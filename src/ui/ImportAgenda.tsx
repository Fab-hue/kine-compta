// Importation d'un fichier d'agenda (JSON) : aperçu, puis ajout des seuls créneaux absents.
// Ce qui est déjà dans l'agenda n'est jamais modifié ni supprimé.
import { useState } from 'react';
import { hhmm, type Creneau } from '../lib/creneaux';
import { enregistrer } from '../lib/db';
import { lireImportAgenda, planifierImport, type PlanImport } from '../lib/importAgenda';
import { formatDate, type Donnees } from './common';

const pl = (n: number) => (n > 1 ? 's' : '');
const ligne = (c: Creneau) => `${formatDate(c.date)} ${hhmm(c.debut)}${c.patient ? ` ${c.patient}` : ''}`;

export default function ImportAgenda({ d, onDate }: { d: Donnees; onDate: (date: string) => void }) {
  const [importes, setImportes] = useState<Creneau[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [ajoute, setAjoute] = useState('');

  const lire = async (f: File | undefined) => {
    if (!f) return;
    setErreur('');
    setAjoute('');
    setImportes(null);
    try {
      setImportes(lireImportAgenda(await f.text()));
    } catch (e) {
      setErreur(`Fichier refusé : ${e instanceof Error ? e.message : 'erreur'}.`);
    }
  };

  // recalculé à chaque rendu : l'agenda peut avoir changé depuis la lecture du fichier
  const plan: PlanImport | null = importes ? planifierImport(importes, d.creneaux) : null;

  const ajouter = async () => {
    if (!plan) return;
    for (const c of plan.aAjouter) await enregistrer('creneaux', c);
    await d.recharger();
    const n = plan.aAjouter.length;
    setAjoute(`${n} rendez-vous ajouté${pl(n)}.`
      + (plan.conflits.length ? ` ${plan.conflits.length} non ajouté${pl(plan.conflits.length)} (créneau déjà rempli, gardé tel quel).` : '')
      + ' Clique sur chacun pour noter le paiement, la pathologie, etc.');
    setImportes(null);
    if (n) onDate(plan.aAjouter[0].date);
  };

  return (
    <div className="import-capture">
      <label className="bouton">
        Importer un fichier d'agenda (JSON)
        <input type="file" accept="application/json,.json" hidden onChange={(e) => { void lire(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      {ajoute && <p className="ok" role="status">{ajoute}</p>}
      {plan && (
        <div className="avertissement">
          <strong>Aperçu : rien n'est encore ajouté.</strong> Ton agenda actuel n'est jamais modifié.
          <ul>
            <li>{plan.aAjouter.length} rendez-vous à ajouter{plan.aAjouter.length ? ` (du ${formatDate(plan.aAjouter[0].date)} au ${formatDate(plan.aAjouter[plan.aAjouter.length - 1].date)})` : ''}</li>
            <li>{plan.identiques.length} déjà dans ton agenda (même heure, même patient) : ignoré{pl(plan.identiques.length)}</li>
            <li>{plan.conflits.length} sur un créneau déjà rempli : ton créneau est gardé, celui du fichier n'est pas ajouté</li>
          </ul>
          {plan.conflits.length > 0 && (
            <details open>
              <summary>Créneaux déjà remplis</summary>
              <ul>
                {plan.conflits.map((c) => (
                  <li key={c.rdv.id}>
                    {ligne(c.rdv)} : déjà {c.occupe.map((o) => `${hhmm(o.debut)}${o.patient ? ` ${o.patient}` : ''}`).join(', ')}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p>
            <button className="primaire" disabled={!plan.aAjouter.length} onClick={() => void ajouter()}>
              Ajouter {plan.aAjouter.length} rendez-vous
            </button>{' '}
            <button onClick={() => setImportes(null)}>Annuler</button>
          </p>
        </div>
      )}
    </div>
  );
}
