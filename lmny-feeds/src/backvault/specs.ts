import { explicitDiamondWeight, sourceConflicts, sourceLines, statedStoneWeights } from './facts.js';
import type { ExtractedSpecs } from './types.js';

/**
 * Best-effort spec extraction from The Back Vault's product copy.
 *
 * Prefer the labeled `<strong>Metal Type:</strong> …` block most of their
 * PDPs append (Center Diamond Weight, Metal Type, Metal Weight, Measurements,
 * Condition). Fall back to regex over title + stripped HTML when a label is
 * missing. Unmatched fields stay undefined rather than guessed.
 */

const METAL_PATTERN = /\b(1[0-9]|2[0-4])\s?k(?:t)?\.?\s*(yellow|white|rose|pink|two[\s-]?tone)?\s*gold\b|\bplatinum\b|\bsterling\s+silver\b|\bpalladium\b/i;

const METAL_WEIGHT_PATTERN = /\b(\d+(?:\.\d+)?)\s*(grams?|gr\.?|g|dwt)\b/i;

const MEASUREMENTS_PATTERN = /\b(\d+(?:\.\d+)?\s?(?:x|×)\s?\d+(?:\.\d+)?(?:\s?(?:x|×)\s?\d+(?:\.\d+)?)?\s?mm)\b|\b(\d+(?:\.\d+)?\s?(?:inches|in\.|"))\b|\bsize\s+(\d+(?:\.\d+)?)\b/i;

// Supplier prose sometimes misspells "wrist". Keep the fit qualifier so a
// bracelet circumference is not displayed as an unlabeled dimension.
const WRIST_SIZE_PATTERN = /\b(?:wrist|writs)\s+size\s*:?\s*(\d+(?:\.\d+)?\s*(?:inches|inch|in\.|"))/i;

// "Length 7 inches", "Length: 16.5 in." in the supplier's prose paragraph.
const LENGTH_PATTERN = /\blength\s*:?\s*(\d+(?:\.\d+)?)\s*(?:inches|inch|in\.|")/i;

/** Longest supplier note printed on a product page. */
const NOTE_MAX = 300;

const ERA_PATTERN =
  /\b(art\s*deco|art\s*nouveau|victorian|edwardian|georgian|retro|mid[\s-]?century|belle\s*epoque|vintage|antique|contemporary|modern)\b|\bc(?:irca)?\.?\s*(19\d{2}|20\d{2})s?\b/i;

const CONDITION_PATTERN = /\b(pre[\s-]?owned|(?:excellent|very\s+good|good|mint|estate)\s+condition)\b/i;

const GEMSTONES: string[] = [
  'emerald',
  'sapphire',
  'ruby',
  'aquamarine',
  'amethyst',
  'topaz',
  'opal',
  'garnet',
  'peridot',
  'citrine',
  'tanzanite',
  'tourmaline',
  'turquoise',
  'coral',
  'jade',
  'onyx',
  'lapis',
  'pearl',
  'moonstone',
  'spinel',
  'morganite',
  'alexandrite',
  'chrysoprase',
];
const GEMSTONE_PATTERN = new RegExp(`\\b(${GEMSTONES.join('|')})s?\\b`, 'gi');

/** Strip HTML tags to plain text before running the patterns over it. */
function toPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSpecs(title: string, bodyHtml: string | undefined): ExtractedSpecs {
  const labeled = parseLabeledSpecs(bodyHtml ?? '');
  const text = `${title} ${toPlainText(bodyHtml ?? '')}`;
  const specs: ExtractedSpecs = { ...labeled };
  for (const line of sourceLines(bodyHtml ?? '')) {
    const m = line.match(/^(?:measurements|dimensions)\s*:\s*(.+)$/i);
    if (m && !specs.measurements) specs.measurements = m[1];
    const size = line.match(/\b(?:fits? (?:a |an )?)?(\d+(?:\.\d+)?)\s*[- ]inch(?:es)?\s+wrist\b/i);
    if (size && !specs.measurements) specs.measurements = 'Wrist size '+size[1]+' inches';
  }

  if (!specs.metalType) {
    const metal = text.match(METAL_PATTERN);
    if (metal) specs.metalType = metal[0].replace(/\s+/g, ' ').trim();
  }

  if (!specs.metalWeight) {
    const metalWeight = text.match(METAL_WEIGHT_PATTERN);
    if (metalWeight) specs.metalWeight = metalWeight[1] + (metalWeight[2]!.toLowerCase() === 'dwt' ? ' dwt' : 'g');
  }

  if (!specs.diamondWeight) {
    const diamondWeight = explicitDiamondWeight(bodyHtml ?? '');
    if (diamondWeight) specs.diamondWeight = diamondWeight;
  }

  if (sourceConflicts(title, bodyHtml ?? '').includes('Diamond weight claims disagree')) delete specs.diamondWeight;

  if (!specs.measurements) {
    const wristSize = text.match(WRIST_SIZE_PATTERN);
    if (wristSize) {
      specs.measurements = `Wrist size ${wristSize[1]!.trim()}`;
    } else {
      const measurements = text.match(MEASUREMENTS_PATTERN);
      if (measurements) specs.measurements = measurements[3] ? 'Size: '+measurements[3] : (measurements[1] ?? measurements[2])?.trim();
    }
  }

  if (!specs.length) {
    const length = toPlainText(bodyHtml ?? '').match(LENGTH_PATTERN);
    if (length) specs.length = `${length[1]} inches`;
  }

  if (!specs.era) {
    const era = text.match(ERA_PATTERN);
    if (era) specs.era = titleCaseEra(era[0].trim());
  } else {
    specs.era = titleCaseEra(specs.era);
  }

  if (!specs.condition) {
    const condition = text.match(CONDITION_PATTERN);
    if (condition) specs.condition = condition[0].trim();
  }

  if (!specs.gemstones) {
    const gemstoneHits = [...text.replace(/\brubies\b/gi, 'ruby').matchAll(GEMSTONE_PATTERN)].map((m) => m[1]!.toLowerCase());
    if (gemstoneHits.length > 0) {
      const weights=statedStoneWeights(bodyHtml ?? '');
      const unique = [...new Set(gemstoneHits)].map((g) => {
        const amounts=[...new Set(weights.filter(w=>w.stone===g&&!w.bound&&!w.perStone).map(w=>w.amount))];
        return g[0]!.toUpperCase() + g.slice(1) + (amounts.length===1 ? ' (approx. '+amounts[0]+' ct)' : '');
      });
      specs.gemstones = unique.join(', ');
    }
  }

  return specs;
}

/** Pull the `<strong>Label:</strong> value` block The Back Vault appends to most PDPs. */
function parseLabeledSpecs(html: string): ExtractedSpecs {
  const specs: ExtractedSpecs = {};
  const re = /<strong>\s*([^:<]+):?\s*<\/strong>\s*([^<]*)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const label = match[1]!.trim().toLowerCase();
    const value = decodeEntities(match[2]!.replace(/\s+/g, ' ').trim());
    if (!value) continue;
    if (label.includes('metal type') || label === 'metal') {
      specs.metalType = value;
    } else if (label.includes('metal weight') || label === 'gram weight') {
      specs.metalWeight = normalizeWeight(value);
    } else if (label.includes('diamond weight') || label.includes('center diamond')) {
      const amount = parseFloat(value);
      if (Number.isFinite(amount) && amount > 0) {
        specs.diamondWeight = /ct|carat/i.test(value) ? value : `${trimTrailingZeros(amount)}ct`;
      }
    } else if (label.includes('measurement')) {
      specs.measurements = value;
    } else if (label === 'condition' || label.startsWith('condition')) {
      specs.condition = value.split(/[.;]/)[0]!.trim();
      // More than a bare grade: keep the whole line so a disclosed flaw
      // reaches the shopper. Over-long notes are left out rather than cut
      // mid-sentence.
      const note = value.replace(/\s*\.$/, '').trim();
      if (note.split(/\s+/).length > 3 && note.length <= NOTE_MAX) specs.conditionNote = note;
    } else if (label === 'signed' || label === 'signature' || label === 'hallmarks') {
      if (value.length <= NOTE_MAX) specs.signed = value;
    }
  }
  return specs;
}

function normalizeWeight(value: string): string {
  const m = value.match(/(\d+(?:\.\d+)?)/);
  return m ? m[1] + (/\bdwt\b/i.test(value) ? ' dwt' : 'g') : value;
}

function trimTrailingZeros(n: number): string {
  return String(n);
}

function titleCaseEra(era: string): string {
  return era
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.toLowerCase() === 'deco' || w.toLowerCase() === 'nouveau' || w.toLowerCase() === 'epoque'
      ? w[0]!.toUpperCase() + w.slice(1).toLowerCase()
      : w[0]!.toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
