// Ne mémoriser qu'un bulletin réel et complet, séparément par station.
// Une ligne explicitement absente du tableau de Pélevos reste inconnue.
(function (root) {
  function complet(b, ref) {
    if (!b || !/^\d{4}-\d{2}-\d{2}$/.test(b.date_bulletin)) return false;
    const date = new Date(b.date_bulletin);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== b.date_bulletin) return false;
    const { min_cm, max_cm } = b.neige || {};
    if (!Number.isInteger(min_cm) || !Number.isInteger(max_cm) || min_cm < 0 || max_cm < min_cm) return false;
    return ["pistes", "remontees"].every((type) => ref[type].every(({ id }) => {
      const ligne = b[type]?.[id];
      return ["ouverte", "fermee"].includes(ligne?.etat) ||
        (id === "rm-tcd4-pelevos" && ligne?.etat === "inconnu" && ligne.methode === "absent");
    }));
  }

  async function charger({ station, ref, jour, lire, stockage, demo = false }) {
    if (demo) {
      const exemple = await lire("bulletin.exemple.json").catch(() => null);
      return { b: complet(exemple, ref) ? exemple : null, exemple: true };
    }
    const cle = "slopetracker-bulletin-" + station;
    const valide = (b) => complet(b, ref) && !b.exemple && b.date_bulletin <= jour;
    let cache;
    try { cache = JSON.parse(stockage().getItem(cle)); } catch { /* Stockage privé ou illisible. */ }
    if (!valide(cache)) cache = null;
    const b = await lire("bulletin.json").catch(() => null);
    const cachePlusRecent = cache && b && (cache.date_bulletin > b.date_bulletin ||
      (cache.date_bulletin === b.date_bulletin && Date.parse(cache.recupere_le) > Date.parse(b.recupere_le)));
    if (valide(b) && !cachePlusRecent) {
      try { stockage().setItem(cle, JSON.stringify(b)); } catch { /* Facultatif. */ }
      return { b };
    }
    if (cache) return { b: cache, sauvegarde: true };
    return { b: null };
  }

  root.chargerBulletin = charger;
})(typeof module === "object" ? module.exports : window);
