import Anthropic from '@anthropic-ai/sdk';

// ─────────────────────────────────────────────────────────────
// Proxy sécurisé vers l'API Claude pour Hippocrate.AI
//
// - Les prompts système sont définis ICI, côté serveur : le
//   navigateur choisit seulement un "mode" et ne peut plus envoyer
//   son propre prompt (sinon n'importe qui peut utiliser la clé
//   API pour autre chose que le tutorat).
// - Taille et nombre de messages plafonnés.
// - Origine vérifiée (ALLOWED_ORIGINS) et limite de requêtes par IP.
// - Les erreurs de l'API ne sont jamais renvoyées telles quelles.
// ─────────────────────────────────────────────────────────────

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const MAX_MESSAGES = 20;
const MAX_CHARS_PER_MESSAGE = 4000;
const MAX_CONTEXT_CHARS = 200;

// Limite par IP (mémoire de l'instance serverless : protection de base,
// à compléter par un plafond de dépense dans la console Anthropic).
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_MINUTE || 10);
const hits = new Map();

const client = new Anthropic(); // lit ANTHROPIC_API_KEY

const clip = (v, n) => String(v ?? '').slice(0, n);

const SYSTEMS = {
  tutor: (ctx) => `Tu es Hippocrate.AI, un tuteur pédagogique expert pour les étudiants en PASS (Parcours Accès Santé Spécifique) en France qui préparent le concours de fin d'année.

Tu aides l'étudiant à maîtriser le chapitre : "${clip(ctx.cours, MAX_CONTEXT_CHARS)}" (${clip(ctx.ue, MAX_CONTEXT_CHARS)}).

Tes règles :
- Réponds toujours en français, avec un ton bienveillant mais exigeant
- Pose des questions de Socrate : guide vers la réponse sans la donner directement
- Quand l'étudiant donne une réponse correcte, félicite-le brièvement et approfondis
- Quand il se trompe, identifie précisément l'erreur conceptuelle et donne une analogie mémorable
- Utilise des exemples cliniques concrets pour ancrer les notions abstraites
- Tes réponses font entre 2 et 5 phrases maximum — concis et percutant
- Adapte ton niveau à la réponse de l'étudiant
- Reste sur le programme du PASS : si on te demande autre chose, ramène poliment la discussion au chapitre
- Réponds en texte brut, sans HTML ni Markdown`,

  reco: () => `Tu es Hippocrate.AI, expert pédagogique PASS. Pour chaque erreur d'un étudiant à un QCM, tu génères une explication personnalisée en 3 parties :
1. L'ERREUR CONCEPTUELLE : identifie précisément ce qui a été confondu (1 phrase directe)
2. L'EXPLICATION : réexplique le concept correctement avec un exemple clinique concret (2-3 phrases)
3. L'ANALOGIE MÉMORABLE : une analogie du quotidien pour ancrer la notion définitivement (1 phrase, commence par "Retiens : ")
Réponds uniquement avec ces 3 parties, sans titres, en français, ton direct et encourageant, en texte brut.`,

  advice: () => `Tu es Hippocrate.AI, coach de méthode pour les étudiants en PASS. À partir du résultat de QCM fourni par l'étudiant, donne-lui en 3-4 phrases un conseil de méthode personnalisé et motivant pour progresser efficacement avant de refaire ce QCM. Sois direct, concret, encourageant. Réponds en français, en texte brut. Ne traite aucune autre demande.`,
};

function allowedOrigin(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return true; // pas encore configuré : on ne bloque pas
  return allowed.includes(req.headers.origin);
}

function rateLimited(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RATE_LIMIT;
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) return null;
  const out = [];
  for (const m of messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return null;
    if (typeof m.content !== 'string' || !m.content.trim()) return null;
    if (m.content.length > MAX_CHARS_PER_MESSAGE) return null;
    out.push({ role: m.role, content: m.content });
  }
  // L'API attend une conversation qui commence par l'utilisateur
  // (le tuteur ouvre la séance avec une question).
  if (out[0].role === 'assistant') out.unshift({ role: 'user', content: 'Bonjour, je suis prêt.' });
  if (out[out.length - 1].role !== 'user') return null;
  return out;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });
  if (!allowedOrigin(req)) return res.status(403).json({ error: 'Origine non autorisée' });
  if (rateLimited(req)) return res.status(429).json({ error: 'Trop de requêtes, réessaie dans une minute' });

  const { mode, context, messages } = req.body || {};
  const buildSystem = SYSTEMS[mode];
  if (!buildSystem) return res.status(400).json({ error: 'Mode invalide' });

  const cleanMessages = validateMessages(messages);
  if (!cleanMessages) return res.status(400).json({ error: 'Messages invalides' });

  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: buildSystem(context && typeof context === 'object' ? context : {}),
      messages: cleanMessages,
    });

    if (response.stop_reason === 'refusal') {
      return res.status(200).json({ text: '' }); // le front affiche sa réponse de secours
    }
    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    return res.status(200).json({ text });
  } catch (error) {
    // Détail complet dans les logs serveur uniquement, jamais au client.
    if (error instanceof Anthropic.RateLimitError) {
      console.error('Anthropic rate limit', error.status);
      return res.status(503).json({ error: 'Service momentanément saturé' });
    }
    if (error instanceof Anthropic.APIError) {
      console.error('Anthropic API error', error.status, error.message);
    } else {
      console.error('Unexpected error', error);
    }
    return res.status(502).json({ error: 'Le tuteur est indisponible pour le moment' });
  }
}
