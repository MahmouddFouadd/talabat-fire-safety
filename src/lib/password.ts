/** GoTrue counts bytes, so 72 "letters" of Arabic would already be too long. */
export const PW_MAX = 72;
export const tooLong = (p: string) => new TextEncoder().encode(p).length > PW_MAX;
export const strong = (p: string) => p.length >= 10 && !tooLong(p) && /[A-Za-z]/.test(p) && /\d/.test(p);
