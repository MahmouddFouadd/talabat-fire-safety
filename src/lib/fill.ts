/** Puts values in the {places} of a dictionary text, so a whole sentence (with its own "؟" or "?") stays in the dictionary. */
export const fill = (text: string, v: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
/** the question mark of the language, for a question that ends with a name typed by a person */
export const qm = (lang: string) => (lang === "ar" ? "؟" : "?");
