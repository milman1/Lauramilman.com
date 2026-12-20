/** Shared by API drafts, CSV preflight and the saved-product activation check.
 * The supplier's aggregate weight and "Avg Center Weight" are different facts.
 * Never manufacture a center weight by subtraction or by counting stones. */
export function finishedRingIssues(title: string, fields: Record<string, string>, skus: string[], supplier = false): string[] {
  if (!/\brings?\b/i.test(title) || /\bsettings?\b|semi[- ]?mount/i.test(title)) return [];
  const issues: string[] = [];
  const fromLot = supplier || skus.some(s => /^RG\d/i.test(s));
  const total = title.match(/(\d+(?:\.\d+)?)\s*(?:ctw|ct\.?\s*t\.?w\.?|tcw)\b/i);
  const multi = /(?:\b(?:three|five|[235])[- ]stones?\b|toi et moi)/i.test(title + ' ' + (fields.setting_style ?? ''));
  const basis = fields.carat_weight_basis?.trim().toLowerCase();
  const weight = fields.carat_weight || fields.diamond_weight;
  const center = fields.center_diamond_weight;
  const sides = fields.side_diamond_weight;
  const ct = (v: string) => /^\d+(?:\.\d{1,3})?$/.test(v.trim()) ? Math.round(Number(v) * 1000) : NaN;
  if (fromLot && total && !weight) issues.push('A supplier CTW title needs a verified numeric total');
  if (fields.carat_weight && fields.diamond_weight && ct(fields.carat_weight) !== ct(fields.diamond_weight)) issues.push('Conflicting ring weight fields');
  if (weight && (fromLot || multi || total) && !['center','total'].includes(basis ?? '')) issues.push('State the verified carat_weight_basis (total or center)');
  if (total && weight && (basis !== 'total' || ct(weight) !== ct(total[1]!))) issues.push('CTW must match verified total weight, never center weight');
  if (weight && !(ct(weight) > 0)) issues.push('Invalid ring weight');
  if (fromLot && multi && total && !center && !/toi et moi/i.test(title + ' ' + fields.setting_style)) issues.push('Verify the principal diamond separately for multi-stone supplier rings');
  if (multi && basis === 'center' && weight) issues.push('Use a separate center_diamond_weight on multi-stone rings');
  if (center || sides) {
    if (!weight || basis !== 'total' || !center || !(ct(center) > 0) || ct(center) > ct(weight)
      || ((multi || sides) && ct(center) >= ct(weight))
      || (sides && (!(ct(sides) > 0) || ct(center) + ct(sides) !== ct(weight)))) issues.push('Reconcile the center, side and total diamond weights');
    if (/toi et moi/i.test(title + ' ' + fields.setting_style)) issues.push('Show each paired diamond separately');
  }
  if (fromLot && /diamond/i.test(title) && fields.color && !/^[D-Z](?:\s*[-–]\s*[D-Z])?$/i.test(fields.color.trim())) issues.push('Review gemstone identity or fancy color before using a diamond grade');
  if (fromLot && /diamond/i.test(title) && /sapphire|ruby|gemstone|colored stone/i.test(title + ' ' + (fields.stone_type || ''))) issues.push('Mixed stones require a separate verified gemstone breakdown');
  return issues;
}
