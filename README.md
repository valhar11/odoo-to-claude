# Odoo vers Claude

Extension pour navigateurs Chromium (Chrome, Edge, Brave, Arc) : depuis une tâche, un ticket, une vente ou n'importe quelle fiche Odoo, un clic ouvre une session **Claude Code** dans le dossier du bon projet, au choix dans le **terminal (CLI)** ou dans **Claude Desktop**, avec le contexte de la fiche.

## Règle de base : l'extension lit l'écran, elle n'appelle jamais Odoo

C'est le point le plus important de ce projet.

- **Aucun appel à Odoo.** Pas de RPC, pas de JSON-RPC, pas de `fetch`, pas d'XHR, pas d'API. L'extension n'envoie aucune requête au serveur Odoo, ni à aucun autre serveur.
- **Rien que ce qui est affiché.** Elle lit le DOM de la page ouverte, comme on lirait l'écran. Elle n'accède pas non plus à l'état JavaScript interne du client web Odoo.
- **Une seule interaction : les onglets.** Si une information demandée est dans un autre onglet de la fiche (Description, Estimation...), l'extension clique un instant sur cet onglet, lit, puis revient à l'onglet d'origine. Changer d'onglet dans Odoo n'enregistre rien et ne charge rien. Ce comportement se désactive dans les réglages.
- **Elle ne tourne que sur demande.** Permissions demandées : `activeTab`, `scripting`, `storage`. Aucune permission sur des sites : la page n'est lue qu'au moment où l'on clique sur le bouton de l'extension (ou son raccourci), et seulement l'onglet affiché.
- **Ce que la fiche n'affiche pas, l'extension ne le connaît pas.** Un champ absent, vide ou masqué est signalé dans le fichier de contexte (« Non trouvé à l'écran »), jamais inventé. Si une base Odoo n'a pas un champ, rien ne casse.

Pour aller plus loin que l'écran (historique, données à jour), c'est Claude qui s'en charge ensuite avec ses propres outils, par exemple un serveur MCP connecté à Odoo. Le prompt du profil peut le lui indiquer.

## Comment ça marche

1. Sur une fiche Odoo, clic sur l'icône de l'extension (ou `Alt+Shift+C`).
2. L'extension lit la fiche à l'écran : code, titre, description, champs utiles, estimations, autres champs visibles.
3. Elle devine le dossier du projet (voir plus bas) ; on peut le changer dans la liste.
4. Bouton **Terminal (CLI)** ou **Claude Desktop** : elle écrit le contexte dans un fichier Markdown du dossier du projet :
   `<dossier du projet>/.claude-handoff/AAAAMMJJ-HHMMSS-<CODE>.md`
5. Elle ouvre Claude Code dans ce dossier avec un prompt court qui pointe vers ce fichier :
   - CLI : `claude-cli://open?cwd=<dossier>&q=<prompt>` (lien documenté de Claude Code)
   - Desktop : `claude://code/new?folder=<dossier>&q=<prompt>`
6. Le prompt est **prérempli, jamais envoyé** : on le relit et on appuie sur Entrée.

En vue liste, on coche plusieurs lignes : une session par ligne (5 au maximum par défaut, réglable). Seules les colonnes affichées sont reprises.

### Le contexte passe par un fichier, pas par la mémoire

- Le contenu de la fiche ne passe ni par l'URL du lien, ni par le presse-papiers : seul le chemin du fichier est dans le prompt.
- Le fichier et le prompt demandent à Claude de **ne rien enregistrer en mémoire** : le fichier est la seule source.
- Le dossier `.claude-handoff/` contient son propre `.gitignore` (`*`) : rien n'est jamais commité, et le dépôt du projet n'est pas modifié.
- Les fichiers de plus de 7 jours (réglable, 0 = jamais) sont supprimés au passage. Seuls les fichiers créés par l'extension (nom `AAAAMMJJ-HHMMSS-*.md`) sont concernés : le reste du dossier n'est jamais touché.

## Installation

1. Télécharger ce dépôt (ou `git clone`).
2. Dans le navigateur : `chrome://extensions`, activer le **mode développeur**, **Charger l'extension non empaquetée**, choisir le dossier `extension/`.
3. Ouvrir les **réglages** de l'extension :
   - **Choisir le dossier** qui contient tes projets (un sous-dossier par client ou projet).
   - Saisir son **chemin complet** (ex. `/Users/moi/Projets`) : le navigateur ne le communique pas, et les liens Claude en ont besoin. L'extension vérifie qu'il se termine bien par le nom du dossier choisi.
   - Choisir le bouton mis en avant (Terminal ou Desktop).
4. Pour le **terminal** : le lien `claude-cli://` est enregistré par Claude Code lui-même après une première session interactive `claude` (voir la [documentation des liens](https://code.claude.com/docs/en/deep-links)). Pour **Desktop** : l'application Claude doit être installée.
5. La première fois, le navigateur demande s'il peut ouvrir l'application : cocher « toujours autoriser » pour ne plus le voir.

Après un redémarrage du navigateur, il peut redemander l'accès au dossier : un bouton « Autoriser l'accès au dossier » apparaît dans la fenêtre de l'extension.

## Trouver le dossier du projet

Dans l'ordre, pour chaque règle du profil :

1. un choix déjà retenu pour ce code (« Retenir pour... » quand on a choisi à la main) ;
2. une table du profil (`folderMaps`) : code ou nom de client vers dossier. Une valeur `null` force le choix manuel (pratique quand deux dossiers sont possibles) ;
3. une correspondance avec les dossiers existants : nom identique (sans tenir compte de la casse ni des accents), puis dossier versionné (`ALFA` trouve `ALFA_19`, la version la plus haute gagne, `ALFA_TEST` n'est pas pris).

Sans réponse, la fenêtre demande de choisir dans la liste des dossiers. On peut aussi choisir « dossier de base ». Un projet n'est jamais créé par l'extension.

Profil standard : le code de la fiche s'il ressemble à `ABC-123`, puis le nom du projet, puis le nom du client.

## Profils

Un profil est un fichier JSON (des données, jamais du code) qui dit quoi lire sur quel modèle, comment trouver le dossier et quel prompt préremplir. Le profil standard ([`extension/profiles/generic.json`](extension/profiles/generic.json)) couvre les champs standard d'Odoo 16 à 19 :

| Modèle | Lu à l'écran |
|---|---|
| `project.task` | titre, projet, client, étape, assignés, étiquettes, échéance, temps alloué, tâche parente, jalon, description |
| `helpdesk.ticket` | titre, référence, client, e-mail, équipe, assigné, étape, type, étiquettes, échéance SLA, description |
| `sale.order` | référence, client, statut, dates, vendeur, conditions, totaux, lignes de commande, conditions générales |
| `crm.lead` | titre, client, contact, e-mail, vendeur, équipe, étape, revenu, probabilité, échéance, notes |
| toute autre fiche | titre et tous les champs visibles qui ont une valeur |

Sur toutes les fiches, les autres champs visibles et remplis sont aussi repris (rubrique « Autres champs visibles »).

Un profil d'entreprise s'importe dans les réglages. Avec `"extends": "generic"`, il complète le profil standard modèle par modèle :

```json
{
  "id": "acme",
  "name": "Acme",
  "version": 1,
  "extends": "generic",
  "models": {
    "project.task": {
      "code": [{ "field": "x_task_number" }, { "id": true, "format": "T{id}" }],
      "fields": [{ "key": "category", "field": "x_category_id", "label": "Catégorie", "optional": true }],
      "estimates": {
        "field": "x_estimate_ids",
        "tabLabels": ["Estimation"],
        "roleColumn": "role_id",
        "hoursColumn": "hours",
        "userColumn": "user_id",
        "roles": {
          "analyst": { "label": "Analyste", "match": ["analyst", "analyste"] },
          "developer": { "label": "Développeur", "match": ["developer", "dev"] }
        }
      }
    }
  },
  "folderRules": [{ "from": "code", "pattern": "^([A-Z]+)-\\d+$", "map": "clients" }],
  "folderMaps": { "clients": { "ALFA": "ALFA_19", "JUNO": null } },
  "promptTemplate": "Lis le fichier {file} : contexte de {modelLabel} {code} « {title} ». N'enregistre rien en mémoire."
}
```

- **Champs** : lus par leur **nom technique** (`name="..."` dans la page), donc indépendants de la langue de l'interface. `optional: true` : absent sans être signalé. `tabLabels` : onglets à ouvrir si le champ n'est pas affiché.
- **Code et titre** : liste de sources essayées dans l'ordre : `field`, `breadcrumb` (fil d'Ariane), `id` avec `format`, `regexFrom` + `pattern`.
- **Estimations** : lignes d'une liste (one2many) avec un rôle, une durée et une personne. Les totaux sont faits **par rôle** et ne sont **jamais additionnés entre rôles** (analyste et développeur restent séparés). Un rôle qui ne correspond à aucun groupe, ou à plusieurs, est compté à part, avec son nom. Une durée illisible est signalée.
- **Reconnaître le modèle** : l'adresse (`model=` jusqu'à Odoo 17, `/odoo/<modèle>/<id>` ensuite), `urlHints`, les classes de la vue (`viewClasses`) et les champs présents (`signature`).
- **Prompt** : variables `{file}`, `{modelLabel}`, `{model}`, `{id}`, `{idText}`, `{code}`, `{title}`, `{folder}`, `{date}`. `{file}` est obligatoire.

Un profil invalide est refusé à l'import avec la liste des erreurs. S'il devient invalide plus tard, le profil standard est utilisé et la fenêtre le signale.

## Cas particuliers gérés

- fiche modifiée et non enregistrée : on lit ce qui est à l'écran, avec un avertissement ;
- nouvelle fiche jamais enregistrée : pas d'identifiant, avertissement ;
- fiche ouverte dans une fenêtre par-dessus une autre : c'est la fenêtre qui est lue ;
- vue liste sans ligne cochée, vue kanban, page sans fiche, site qui n'est pas Odoo, page interne du navigateur : message clair, rien n'est écrit ;
- onglet qui tarde à s'afficher (attendu 2 s), ou qui ne s'affiche jamais : signalé, l'onglet d'origine est rétabli ;
- Odoo encore en train de charger : avertissement ;
- description énorme : coupée au-delà de 200 000 caractères, avec la mention du nombre de caractères non repris ;
- contenu piégé dans une description (scripts, liens `javascript:`) : jamais exécuté, jamais repris ;
- titre avec retours à la ligne, caractères invisibles ou de contrôle : nettoyé dans le prompt (Claude Code refuse ces caractères dans un lien) ;
- dossier supprimé entre l'ouverture de la fenêtre et le clic : erreur, rien n'est écrit ni ouvert ;
- chemin du dossier de base relatif, avec `~`, `..` ou réseau : refusé ;
- double clic : une seule session ;
- le service worker n'ouvre que des liens `claude-cli://open?` et `claude://code/new?`.

## Tests

```bash
npm install
```

```bash
npx playwright install chromium
```

```bash
npm test
```

- `tests/unit` : logique (durées, chemins, liens, dossiers, profils, HTML vers Markdown, adresses Odoo 16 à 19), dans un vrai Chromium.
- `tests/e2e` : l'extension chargée dans Chromium, de la fenêtre au fichier écrit et au lien produit, avec les cas d'erreur. Le dossier de base y est un dossier privé du navigateur (même API qu'un vrai dossier) et les liens sont enregistrés au lieu d'être ouverts.
- `tests/fixtures/odoo17`, `odoo18` : pages réelles capturées sur des bases Odoo neuves avec données de démonstration (lancées par les tests quand elles sont présentes). `tests/fixtures/synthetic` : pages minimales écrites à la main.

Non couvert par les tests automatiques, à vérifier à la main : l'ouverture réelle de l'application (le navigateur de test n'a pas Claude), et la fenêtre du navigateur qui redemande l'accès au dossier.

## Limites connues

- Navigateurs Chromium récents seulement (API d'accès aux fichiers). Pas Firefox ni Safari.
- Vue kanban non prise en charge : ouvrir la fiche, ou passer en liste et cocher des lignes.
- Fiche ouverte dans une fenêtre : son identifiant n'est pas dans l'adresse, le contexte s'en passe.
- En liste, seules les colonnes affichées sont lues.

## Licence

MIT
