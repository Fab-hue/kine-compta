// Transfert manuel entre le GSM et le PC : « Envoyer » crée un fichier, « Recevoir » le fusionne.
import { useState } from 'react';
import { appliquerSync, lireLocalSync } from '../lib/db';
import {
  construireFichier, dernierEnvoi, estAncienFormat, ilYA, libelle, lireFichierSync, nbChangements, noterEnvoi, nomAppareil,
  nomFichier, NOM_STORE, planifierAncienFormat, planifierSync, STORES_SYNC, type FichierSync, type Local, type PlanSync, type StoreSync,
} from '../lib/sync';
import type { Donnees } from './common';

const pl = (n: number) => (n > 1 ? 's' : '');

export default function Synchro({ d }: { d: Donnees }) {
  const [msg, setMsg] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(dernierEnvoi());
  const [recu, setRecu] = useState<{ plan: PlanSync; fichier: FichierSync | null } | null>(null);
  const [occupe, setOccupe] = useState(false);

  const envoyer = async () => {
    setMsg(''); setErreur(''); setRecu(null);
    try {
      const local = (await lireLocalSync()) as Local;
      const appareil = nomAppareil();
      const fichier = construireFichier(local, appareil);
      const nom = nomFichier(appareil);
      const file = new File([JSON.stringify(fichier)], nom, { type: 'application/json' });
      const nav = navigator as Navigator & { canShare?: (x: unknown) => boolean };
      if (appareil === 'gsm' && nav.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Kiné Compta' });
          noterEnvoi(); setEnvoi(dernierEnvoi());
          setMsg('Fichier envoyé. Sur l\'autre appareil : « Recevoir de mon autre appareil ».');
          return;
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return; // partage annulé
          // autre erreur : on télécharge à la place
        }
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url; a.download = nom;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      noterEnvoi(); setEnvoi(dernierEnvoi());
      setMsg(`Fichier téléchargé (${nom}). Envoie-le à l'autre appareil (mail, Messenger, Drive…), puis « Recevoir » là-bas.`);
    } catch (e) {
      setErreur(`Impossible de créer le fichier : ${e instanceof Error ? e.message : 'erreur'}.`);
    }
  };

  const lire = async (f: File | undefined) => {
    if (!f) return;
    setMsg(''); setErreur(''); setRecu(null);
    try {
      const texte = await f.text();
      const local = (await lireLocalSync()) as Local;
      if (estAncienFormat(texte)) setRecu({ plan: planifierAncienFormat(texte, local), fichier: null });
      else {
        const fichier = lireFichierSync(texte);
        setRecu({ plan: planifierSync(fichier, local), fichier });
      }
    } catch (e) {
      setErreur(`Fichier refusé : ${e instanceof Error ? e.message : 'erreur'}.`);
    }
  };

  const valider = async () => {
    if (!recu) return;
    setOccupe(true);
    try {
      // le plan est recalculé juste avant d'écrire : l'agenda a pu changer depuis la lecture
      const local = (await lireLocalSync()) as Local;
      const plan = recu.fichier ? planifierSync(recu.fichier, local) : recu.plan;
      await appliquerSync(plan);
      await d.recharger();
      setMsg(`Terminé : ${plan.ajouts.length} ajouté${pl(plan.ajouts.length)}, ${plan.maj.length} mis à jour, ${plan.effacements.length} effacé${pl(plan.effacements.length)}.`);
      setRecu(null);
    } catch (e) {
      setErreur(`Échec : ${e instanceof Error ? e.message : 'erreur'}. Rien de plus n'a été modifié.`);
    } finally {
      setOccupe(false);
    }
  };

  const plan = recu?.plan;
  const parStore = (l: { store: StoreSync }[]) =>
    STORES_SYNC.map((s) => [s, l.filter((x) => x.store === s).length] as const).filter(([, n]) => n > 0).map(([s, n]) => `${NOM_STORE[s]} : ${n}`).join(', ');

  return (
    <div className="synchro">
      <h3>Entre mon GSM et mon PC</h3>
      <p className="aide">Les données restent sur chaque appareil : rien ne passe par internet. Pour les mettre au même niveau, envoie un fichier d'un appareil à l'autre.</p>
      <div className="synchro-boutons">
        <button className="primaire" onClick={() => void envoyer()}>Envoyer vers mon autre appareil</button>
        <label className="bouton primaire">
          Recevoir de mon autre appareil
          <input type="file" accept="application/json,.json" hidden onChange={(e) => { void lire(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
      <p className="aide" data-testid="dernier-envoi">Dernier envoi vers l'autre appareil : {ilYA(envoi)}</p>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      {msg && <p className="ok" role="status">{msg}</p>}
      {plan && (
        <div className="avertissement">
          <strong>Aperçu : rien n'est encore modifié.</strong> Rien n'est jamais remplacé en bloc.
          <ul>
            <li>{plan.ajouts.length} à ajouter{plan.ajouts.length ? ` (${parStore(plan.ajouts)})` : ''}</li>
            <li>{plan.maj.length} à mettre à jour (le fichier est plus récent){plan.maj.length ? ` : ${parStore(plan.maj)}` : ''}</li>
            <li>{plan.effacements.length} à effacer (effacé{pl(plan.effacements.length)} sur l'autre appareil){plan.effacements.length ? ` : ${parStore(plan.effacements)}` : ''}</li>
            <li>{plan.identiques} déjà identique{pl(plan.identiques)}{plan.plusAnciens ? `, ${plan.plusAnciens} plus ancien${pl(plan.plusAnciens)} que chez toi (ignoré${pl(plan.plusAnciens)})` : ''}</li>
            <li>{plan.conflits.length} à vérifier : ta version est gardée</li>
          </ul>
          {plan.conflits.length > 0 && (
            <details open>
              <summary>À vérifier</summary>
              <ul>{plan.conflits.map((c, i) => <li key={i}>{libelle(c.store, c.x)} : {c.raison}</li>)}</ul>
            </details>
          )}
          {plan.effacements.length > 0 && (
            <details>
              <summary>Éléments qui seront effacés</summary>
              <ul>{plan.effacements.map((e) => <li key={`${e.store}|${e.id}`}>{e.texte}</li>)}</ul>
            </details>
          )}
          <p>
            <button className="primaire" disabled={occupe || (!nbChangements(plan) && !plan.tombes.length)} onClick={() => void valider()}>
              {nbChangements(plan) ? `Fusionner (${nbChangements(plan)} changement${pl(nbChangements(plan))})` : 'Rien à changer'}
            </button>{' '}
            <button onClick={() => setRecu(null)}>Annuler</button>
          </p>
        </div>
      )}
    </div>
  );
}
