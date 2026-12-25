/** What a form says, without the id: photos by name, size and date, so the same ones match after the app was closed. */
export const printOf = (fields: unknown, files: File[] = []) => JSON.stringify([fields, files.map((f) => [f.name, f.size, f.lastModified])]);
