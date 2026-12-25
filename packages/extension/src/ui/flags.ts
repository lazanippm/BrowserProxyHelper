/**
 * Use a flag from the name or the region inferred by the background (MemberView.region).
 * Use the bundled Twemoji Country Flags font on Windows, where system fonts lack flag glyphs (base.css).
 */

const REGIONAL_A = 0x1f1e6;

/** Convert a two-letter region code to a flag emoji. Return an empty string for invalid input. */
export function flagEmoji(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '';
  return String.fromCodePoint(...[...upper].map((c) => REGIONAL_A + c.charCodeAt(0) - 65));
}

// A flag consists of two regional indicators or a black flag plus tags (England, Scotland, Wales).
const FLAG = String.raw`[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}`;
const LEADING = new RegExp(String.raw`^\s*(${FLAG})\s*`, 'u');
const ANY = new RegExp(FLAG, 'u');

export interface FlagParts {
  /** Flag emoji preceding the label, or null if absent. */
  flag: string | null;
  /** Name without a leading flag. */
  label: string;
}

/**
 * Separate a leading flag to align names in lists. Add a flag for a known region only
 * when the name contains no flag, leaving flags inside names untouched.
 */
export function splitFlag(name: string, region?: string): FlagParts {
  const leading = LEADING.exec(name);
  if (leading && leading[0].length < name.length) {
    return { flag: leading[1]!, label: name.slice(leading[0].length) };
  }
  if (region && !ANY.test(name)) {
    const flag = flagEmoji(region);
    if (flag) return { flag, label: name };
  }
  return { flag: null, label: name };
}
