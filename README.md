# Hippocrate.AI

Prototype de tuteur IA pour les étudiants en PASS (Parcours Accès Santé Spécifique).

## Contenu

| Fichier | Rôle |
|---|---|
| `index.html` | Application étudiant : UE, chapitres, tuteur IA (méthode socratique), QCM avec recommandations, diagnostic, concours blanc |
| `dashboard-directeur-v2.html` | Espace directeur : vue d'ensemble de la promo et des élèves |
| `api/chat.js` | Fonction serverless (Vercel) qui relaie les requêtes vers l'API Claude |

Les pages HTML sont autonomes (HTML, CSS et JS dans un seul fichier, aucune étape de build).

## Fonctionnement de l'API

Le navigateur appelle `POST /api/chat` avec :

```json
{ "mode": "tutor | reco | advice", "context": { "ue": "...", "cours": "..." }, "messages": [{ "role": "user", "content": "..." }] }
```

Les prompts système sont définis **côté serveur** dans `api/chat.js`. Le client ne peut pas en envoyer un autre, ce qui empêche d'utiliser la clé API pour autre chose que le tutorat. Le serveur plafonne aussi le nombre et la taille des messages, vérifie l'origine, limite les requêtes par IP et ne renvoie jamais les erreurs brutes de l'API.

Si l'API ne répond pas, l'interface affiche des réponses génériques de secours.

## Déploiement (Vercel)

Variables d'environnement :

| Variable | Obligatoire | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | oui | Clé API Anthropic |
| `ALLOWED_ORIGINS` | recommandé | Domaines autorisés, séparés par des virgules (ex. `https://hippocrate.vercel.app`). Vide = aucun filtrage |
| `CLAUDE_MODEL` | non | Modèle utilisé (par défaut `claude-opus-5-5`) |
| `RATE_LIMIT_PER_MINUTE` | non | Requêtes max par IP et par minute (défaut 10) |

Pense aussi à fixer une **limite de dépense mensuelle** sur la clé dans la console Anthropic : la limite par IP n'est qu'une protection de base.

## Développement local

```bash
npm install
npx vercel dev
```

Ne commite jamais de clé API : `.env` est ignoré par Git.
